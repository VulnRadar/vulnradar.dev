import { it, expect, vi } from "vitest";
import { createHash } from "node:crypto";
import type Stripe from "stripe";
import pool from "@/lib/database/db";
import { applyReferralAction } from "@/lib/admin/referrals";
import { describeIntegration, createUser, unique } from "./_db";

// The claw-back's module graph reaches lib/billing/stripe-catalog, which is
// server-only; Next resolves that import to an empty module, plain Node does not.
vi.mock("server-only", () => ({}));

/**
 * Admin > Referrals against a real PostgreSQL, with Stripe faked.
 *
 * What a faked pool cannot show: two staff members pressing Reverse on the
 * same paid referral at the same moment. The row lock in the claw-back and
 * the ledger's state check have to make one of them win and the other find
 * the row already reversed, so the referrer's balance is debited once.
 */

/** A Stripe customer balance: retrieve, list and create transactions. */
function fakeStripe(balanceCents: number) {
  const created: Stripe.CustomerBalanceTransaction[] = [];
  const stripe = {
    customers: {
      retrieve: async (id: string) => ({
        id,
        deleted: false,
        balance: balanceCents + created.reduce((n, t) => n + t.amount, 0),
      }),
      listBalanceTransactions: (_id: string) => ({
        async *[Symbol.asyncIterator]() {
          yield* created;
        },
      }),
      createBalanceTransaction: async (
        _id: string,
        params: {
          amount: number;
          metadata?: Record<string, string>;
        },
      ) => {
        const txn = {
          id: unique("cbtxn"),
          amount: params.amount,
          metadata: params.metadata ?? {},
        } as unknown as Stripe.CustomerBalanceTransaction;
        created.push(txn);
        return txn;
      },
    },
  } as unknown as Stripe;
  return { stripe, created };
}

async function paidReferral(customerId: string) {
  const referrer = await createUser();
  const referee = await createUser();
  const code = unique("C")
    .replace(/[^A-Z0-9]/gi, "")
    .slice(-8)
    .toUpperCase();
  await pool.query(
    `INSERT INTO referral_codes (user_id, code, terms_version) VALUES ($1, $2, '1.0')`,
    [referrer.id, code],
  );
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO referrals
       (referrer_user_id, referee_user_id, referee_email_hash, code, state,
        source, plan, billing_interval, first_paid_cents, reward_cents,
        stripe_customer_id, stripe_balance_txn_id, converted_at, paid_at,
        credit_expires_at)
     VALUES ($1, $2, $3, $4, 'paid', 'link', 'pro', 'month', 1000, 500, $5, $6,
             now() - interval '40 days', now() - interval '5 days',
             now() + interval '360 days')
     RETURNING id::int AS id`,
    [
      referrer.id,
      referee.id,
      createHash("sha256").update(unique("referee")).digest("hex"),
      code,
      customerId,
      unique("cbtxn"),
    ],
  );
  return { id: rows[0].id, referrer };
}

describeIntegration("admin referral actions", () => {
  it("claws back once when two staff reverse the same paid referral at once", async () => {
    const customerId = unique("cus");
    const { id, referrer } = await paidReferral(customerId);
    const staffA = await createUser({ role: "billing" });
    const staffB = await createUser({ role: "billing" });
    // The referrer still has the whole $5.00 reward unspent.
    const { stripe, created } = fakeStripe(-500);

    const outcomes = await Promise.all(
      [staffA, staffB].map((staff) =>
        applyReferralAction({
          action: "reverse",
          referralId: id,
          staffId: staff.id,
          getStripe: () => stripe,
        }),
      ),
    );

    expect(outcomes.filter((o) => o.ok)).toHaveLength(1);
    expect(outcomes.filter((o) => !o.ok)).toEqual([
      expect.objectContaining({ ok: false, status: 409 }),
    ]);
    expect(created).toHaveLength(1);
    expect(created[0].amount).toBe(500);

    const { rows } = await pool.query<{
      state: string;
      clawback_cents: number;
    }>(`SELECT state, clawback_cents FROM referrals WHERE id = $1`, [id]);
    expect(rows[0]).toEqual({ state: "reversed", clawback_cents: 500 });

    const events = await pool.query<{
      to_state: string;
      actor_kind: string;
    }>(
      `SELECT to_state, actor_kind FROM referral_events
        WHERE referral_id = $1 AND to_state = 'reversed'`,
      [id],
    );
    expect(events.rows).toEqual([
      { to_state: "reversed", actor_kind: "staff" },
    ]);
    expect(referrer.id).toBeGreaterThan(0);
  });

  it("takes back no more than the referrer still has", async () => {
    const customerId = unique("cus");
    const { id } = await paidReferral(customerId);
    const staff = await createUser({ role: "billing" });
    // Only $2.00 of the $5.00 reward is left unspent on the balance.
    const { stripe, created } = fakeStripe(-200);

    const outcome = await applyReferralAction({
      action: "reverse",
      referralId: id,
      staffId: staff.id,
      getStripe: () => stripe,
    });

    expect(outcome.ok).toBe(true);
    expect(created.map((t) => t.amount)).toEqual([200]);
    const { rows } = await pool.query<{ clawback_cents: number }>(
      `SELECT clawback_cents FROM referrals WHERE id = $1`,
      [id],
    );
    expect(rows[0].clawback_cents).toBe(200);
  });

  it("disables a code once, recording who did it", async () => {
    const { id, referrer } = await paidReferral(unique("cus"));
    const staff = await createUser({ role: "billing" });
    const first = await applyReferralAction({
      action: "disable_code",
      referralId: id,
      staffId: staff.id,
      getStripe: () => null,
    });
    const second = await applyReferralAction({
      action: "disable_code",
      referralId: id,
      staffId: staff.id,
      getStripe: () => null,
    });
    expect(first).toMatchObject({ ok: true, targetUserId: referrer.id });
    expect(second).toMatchObject({ ok: false, status: 409 });
    const { rows } = await pool.query<{
      disabled_by: number;
      disabled_reason: string;
    }>(
      `SELECT disabled_by, disabled_reason FROM referral_codes WHERE user_id = $1`,
      [referrer.id],
    );
    expect(rows[0]).toEqual({
      disabled_by: staff.id,
      disabled_reason: "staff",
    });
  });
});
