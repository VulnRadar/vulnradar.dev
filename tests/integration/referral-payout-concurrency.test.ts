import { it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import pool from "@/lib/database/db";
import { createUser, describeIntegration, unique } from "./_db";
import {
  REFERRAL_WEBHOOK_SECRET,
  deliver,
  insertReferralRow,
  moves,
  paidInvoice,
  referralPair,
  referralStripe,
  resetStripeState,
  stripeState,
} from "./_referrals";

/**
 * Two workers, or two deliveries, racing over the same referral money. The
 * payout pass serialises one referrer's payouts on an advisory lock and counts
 * the caps after the lock, and the conversion locks the row before it moves
 * it; a faked pool cannot show either holds, so both run here on two real
 * connections at once.
 */

vi.mock("server-only", () => ({}));
vi.mock("@/lib/billing/stripe", async () => {
  const { referralStripe: fake } = await import("./_referrals");
  return { getStripe: () => fake };
});
vi.mock("@/lib/referrals/program", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/referrals/program")>()),
  isReferralProgramOn: async () => true,
  referralLedgerRuns: async () => true,
}));
vi.mock("@/lib/email/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email/email")>()),
  sendEmail: async () => undefined,
}));
vi.mock("@/lib/admin/alert-webhook", () => ({
  sendAdminAlert: async () => ({ delivered: false, reason: "test" }),
}));

const { runPayoutPass } = await import("@/lib/referrals/payout");
const originalSecret = process.env.STRIPE_WEBHOOK_SECRET;

describeIntegration("referrals: concurrent payouts and conversions", () => {
  beforeAll(() => {
    process.env.STRIPE_WEBHOOK_SECRET = REFERRAL_WEBHOOK_SECRET;
  });
  afterAll(() => {
    if (originalSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = originalSecret;
  });
  beforeEach(() => resetStripeState());

  it("pays exactly one of two due rewards for a referrer one short of the yearly cap", async () => {
    const referrer = await createUser();
    const customer = unique("cus");
    await pool.query("UPDATE users SET stripe_customer_id = $1 WHERE id = $2", [
      customer,
      referrer.id,
    ]);
    // Eleven paid this year, against the shipped cap of twelve.
    for (let i = 0; i < 11; i++) {
      await insertReferralRow(referrer.id, null, {
        state: "paid",
        reward_cents: 250,
        paid_at: new Date(),
        stripe_customer_id: customer,
      });
    }
    const due: number[] = [];
    for (let i = 0; i < 2; i++) {
      due.push(
        await insertReferralRow(referrer.id, null, {
          state: "pending_payout",
          reward_cents: 250,
          payout_due_at: new Date(Date.now() - 60_000),
        }),
      );
    }

    await Promise.all([
      runPayoutPass(referralStripe as never),
      runPayoutPass(referralStripe as never),
    ]);

    const { rows } = await pool.query<{ state: string }>(
      "SELECT state FROM referrals WHERE id = ANY($1::bigint[]) ORDER BY state",
      [due],
    );
    expect(rows.map((r) => r.state)).toEqual(["paid", "rejected"]);
    const credits = stripeState.txns.filter((t) =>
      due.map(String).includes(t.metadata.referral_id),
    );
    expect(credits).toHaveLength(1);
    expect(stripeState.balances.get(customer)).toBe(-250);
    const { rows: reasons } = await pool.query<{ reason: string }>(
      `SELECT reason FROM referral_events
        WHERE referral_id = ANY($1::bigint[]) AND to_state = 'rejected'`,
      [due],
    );
    expect(reasons).toEqual([{ reason: "cap_reached" }]);
  });

  it("counts a reward reversed after it was spent toward the yearly cap", async () => {
    const referrer = await createUser();
    const customer = unique("cus");
    await pool.query("UPDATE users SET stripe_customer_id = $1 WHERE id = $2", [
      customer,
      referrer.id,
    ]);
    for (let i = 0; i < 11; i++) {
      await insertReferralRow(referrer.id, null, {
        state: "paid",
        reward_cents: 250,
        paid_at: new Date(),
        stripe_customer_id: customer,
      });
    }
    // Refunded after the referrer spent part of it: 100 came back, 150 kept.
    await insertReferralRow(referrer.id, null, {
      state: "reversed",
      reward_cents: 250,
      clawback_cents: 100,
      paid_at: new Date(),
      stripe_customer_id: customer,
    });
    // Fully clawed back: the referrer kept nothing, so it does not count.
    await insertReferralRow(referrer.id, null, {
      state: "reversed",
      reward_cents: 250,
      clawback_cents: 250,
      paid_at: new Date(),
      stripe_customer_id: customer,
    });
    const due = await insertReferralRow(referrer.id, null, {
      state: "pending_payout",
      reward_cents: 250,
      payout_due_at: new Date(Date.now() - 60_000),
    });

    await runPayoutPass(referralStripe as never);

    const { rows } = await pool.query<{ reason: string }>(
      "SELECT reason FROM referral_events WHERE referral_id = $1 AND to_state = 'rejected'",
      [due],
    );
    expect(rows).toEqual([{ reason: "cap_reached" }]);
    expect(stripeState.txns).toEqual([]);
  });

  it("converts once when two payments for one referee arrive at the same moment", async () => {
    const pair = await referralPair();
    const first = paidInvoice(pair.customerId);
    const second = paidInvoice(pair.customerId);

    const results = await Promise.all([
      deliver(unique("evt"), "invoice.payment_succeeded", first.invoice),
      deliver(unique("evt"), "invoice.payment_succeeded", second.invoice),
    ]);

    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(await moves(pair.referralId)).toEqual([
      "signed_up>converted",
      "converted>pending_payout",
    ]);
    const { rows } = await pool.query<{ first_invoice_id: string }>(
      "SELECT first_invoice_id FROM referrals WHERE id = $1",
      [pair.referralId],
    );
    expect([first.invoice.id, second.invoice.id]).toContain(
      rows[0].first_invoice_id,
    );
  });
});
