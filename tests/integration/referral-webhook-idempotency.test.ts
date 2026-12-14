import { it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import pool from "@/lib/database/db";
import { describeIntegration, unique } from "./_db";
import {
  REFERRAL_WEBHOOK_SECRET,
  deliver,
  forgetEvent,
  moves,
  paidInvoice,
  readReferral,
  referralPair,
  referralStripe,
  resetStripeState,
  stripeState,
} from "./_referrals";

/**
 * A referral moves once per payment and once per refund, however often Stripe
 * delivers the event. Two guards stand in the way of a second move: the
 * webhook's processed_stripe_events claim, and the ledger's UNIQUE
 * (stripe_event_id, referral_id). Each case below also forgets the first
 * claim, so the second guard is proven on its own, against the real boot
 * schema with Stripe faked.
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

/** Deliver the same event three times: twice as Stripe would, once past the first guard. */
async function deliverThrice(
  id: string,
  type: string,
  object: Record<string, unknown>,
) {
  expect((await deliver(id, type, object)).status).toBe(200);
  expect(await (await deliver(id, type, object)).json()).toEqual({
    received: true,
    replay: true,
  });
  await forgetEvent(id);
  expect((await deliver(id, type, object)).status).toBe(200);
}

describeIntegration(
  "referrals: a replayed Stripe event moves the ledger once",
  () => {
    beforeAll(() => {
      process.env.STRIPE_WEBHOOK_SECRET = REFERRAL_WEBHOOK_SECRET;
    });
    afterAll(() => {
      if (originalSecret === undefined)
        delete process.env.STRIPE_WEBHOOK_SECRET;
      else process.env.STRIPE_WEBHOOK_SECRET = originalSecret;
    });
    beforeEach(() => resetStripeState());

    it("converts once on the same invoice.payment_succeeded delivered again", async () => {
      const pair = await referralPair();
      const { invoice, chargeId } = paidInvoice(pair.customerId);

      await deliverThrice(unique("evt"), "invoice.payment_succeeded", invoice);

      expect(await moves(pair.referralId)).toEqual([
        "signed_up>converted",
        "converted>pending_payout",
      ]);
      expect(await readReferral(pair.referralId)).toMatchObject({
        state: "pending_payout",
        reward_cents: 250,
        first_invoice_id: invoice.id,
        first_charge_id: chargeId,
      });
    });

    it("lets a trial charge after the window, but not a subscription left unpaid", async () => {
      const day = 24 * 60 * 60;
      const now = Math.floor(Date.now() / 1000);
      const paidOn = now + 120 * day; // past the 90 day window
      const outcome = async (subscription: Record<string, unknown>) => {
        const pair = await referralPair();
        const { invoice } = paidInvoice(pair.customerId);
        invoice.status_transitions.paid_at = paidOn;
        stripeState.subscription = { start_date: now, ...subscription };
        await deliver(unique("evt"), "invoice.payment_succeeded", invoice);
        return (await moves(pair.referralId)).at(-1);
      };

      expect(await outcome({ trial_end: paidOn - day })).toBe(
        "converted>pending_payout",
      );
      expect(await outcome({})).toBe("signed_up>rejected");
      expect(await outcome({ trial_end: now + 30 * day })).toBe(
        "signed_up>rejected",
      );
    });

    it("rejects a payment that was refunded before it converted", async () => {
      // The refund's webhook came first and found no converted row to reverse.
      const pair = await referralPair();
      const { invoice } = paidInvoice(pair.customerId);
      stripeState.charge = { amount_refunded: 100 };

      await deliver(unique("evt"), "invoice.payment_succeeded", invoice);

      expect(await moves(pair.referralId)).toEqual([
        "signed_up>converted",
        "converted>rejected",
      ]);
      const { rows } = await pool.query<{ reason: string }>(
        "SELECT reason FROM referral_events WHERE referral_id = $1 AND to_state = 'rejected'",
        [pair.referralId],
      );
      expect(rows).toEqual([{ reason: "refunded" }]);
    });

    it("reverses once on the same charge.refunded delivered again", async () => {
      const pair = await referralPair();
      const { invoice, chargeId } = paidInvoice(pair.customerId);
      await deliver(unique("evt"), "invoice.payment_succeeded", invoice);

      await deliverThrice(unique("evt"), "charge.refunded", {
        id: chargeId,
        refunded: false,
        amount_refunded: 100,
        currency: "usd",
      });

      expect(await moves(pair.referralId)).toEqual([
        "signed_up>converted",
        "converted>pending_payout",
        "pending_payout>reversed",
      ]);
      expect(stripeState.txns).toEqual([]);
    });

    it("claws back once when a refund after payout is replayed, and a second refund adds nothing", async () => {
      const pair = await referralPair();
      const { invoice, chargeId } = paidInvoice(pair.customerId);
      await deliver(unique("evt"), "invoice.payment_succeeded", invoice);
      await pool.query(
        "UPDATE referrals SET payout_due_at = now() - interval '1 minute' WHERE id = $1",
        [pair.referralId],
      );
      await runPayoutPass(referralStripe as never);
      const paid = await readReferral(pair.referralId);
      expect(paid.state).toBe("paid");
      const customer = paid.stripe_customer_id!;
      expect(stripeState.balances.get(customer)).toBe(-250);

      const refund = {
        id: chargeId,
        refunded: false,
        amount_refunded: 100,
        currency: "usd",
      };
      await deliverThrice(unique("evt"), "charge.refunded", refund);
      await deliver(unique("evt"), "charge.refunded", {
        ...refund,
        refunded: true,
        amount_refunded: 250,
      });

      const clawbacks = stripeState.txns.filter(
        (t) => t.metadata.referral_action === "clawback",
      );
      expect(clawbacks).toHaveLength(1);
      expect(clawbacks[0]).toMatchObject({
        customer,
        amount: 250,
        metadata: { referral_id: String(pair.referralId) },
      });
      expect(stripeState.balances.get(customer)).toBe(0);
      expect(await readReferral(pair.referralId)).toMatchObject({
        state: "reversed",
        clawback_cents: 250,
      });
    });
  },
);
