import { createHash, randomBytes } from "node:crypto";
import Stripe from "stripe";
import { NextRequest } from "next/server";
import pool from "@/lib/database/db";
import type { ReferralState } from "@/lib/referrals/states";
import { createUser, unique } from "./_db";

/** A 64-character digest no other row has, standing in for referralHash. */
export function freshHash(): string {
  return createHash("sha256").update(unique("referee")).digest("hex");
}

/** An 8-character code no other row has. */
export function freshCode(): string {
  return createHash("sha256")
    .update(unique("code"))
    .digest("hex")
    .slice(0, 8)
    .toUpperCase();
}

export async function insertReferral(opts: {
  referrerId: number | null;
  refereeId?: number | null;
  state: ReferralState;
  code?: string;
  emailHash?: string;
}): Promise<number> {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO referrals
       (referrer_user_id, referee_user_id, referee_email_hash, code, state, source)
     VALUES ($1, $2, $3, $4, $5, 'link')
     RETURNING id`,
    [
      opts.referrerId,
      opts.refereeId ?? null,
      opts.emailHash ?? freshHash(),
      opts.code ?? freshCode(),
      opts.state,
    ],
  );
  return Number(rows[0].id);
}

/**
 * Shared fixtures for the referral suites: a Stripe stand-in that keeps
 * customer balances and balance transactions the way Stripe does (an
 * idempotency key returns the first answer), and the rows a referral starts
 * from. A suite installs the stand-in with
 * vi.mock("@/lib/billing/stripe", async () => ({ getStripe: () => (await import("./_referrals")).referralStripe })).
 */

export const REFERRAL_WEBHOOK_SECRET = "whsec_integration_referrals";

const realWebhooks = new Stripe("sk_test_fake_key_for_signature_tests_only")
  .webhooks;

interface BalanceTxn {
  id: string;
  customer: string;
  amount: number;
  metadata: Record<string, string>;
  key?: string;
}

export const stripeState = {
  balances: new Map<string, number>(),
  txns: [] as BalanceTxn[],
  /** Card fingerprints saved on a customer. */
  cards: new Map<string, string[]>(),
  /** Extra fields on every payment's charge, e.g. amount_refunded. */
  charge: {} as Record<string, unknown>,
  /** Extra fields on every retrieved subscription, e.g. start_date. */
  subscription: {} as Record<string, unknown>,
};

function asyncList<T>(items: T[]) {
  return {
    async *[Symbol.asyncIterator]() {
      yield* items;
    },
  };
}

export const referralStripe = {
  webhooks: realWebhooks,
  subscriptions: {
    retrieve: async (id: string) => ({
      id,
      status: "active",
      metadata: { productId: "core_supporter_monthly" },
      items: { data: [{ price: { recurring: { interval: "month" } } }] },
      ...stripeState.subscription,
    }),
    cancel: async (id: string) => ({ id, status: "canceled" }),
  },
  products: { retrieve: async () => ({ metadata: {} }) },
  paymentIntents: {
    retrieve: async (id: string) => ({
      id,
      metadata: {},
      latest_charge: {
        id: `ch_for_${id}`,
        payment_method_details: { card: { fingerprint: "fp_referee" } },
        ...stripeState.charge,
      },
    }),
  },
  charges: { retrieve: async (id: string) => ({ id }) },
  disputes: { update: async (id: string) => ({ id }) },
  invoices: { list: () => asyncList([]) },
  customers: {
    retrieve: async (id: string) => ({
      id,
      email: null,
      balance: stripeState.balances.get(id) ?? 0,
    }),
    create: async () => ({ id: unique("cus") }),
    listPaymentMethods: (id: string) =>
      asyncList(
        (stripeState.cards.get(id) ?? []).map((fingerprint) => ({
          card: { fingerprint },
        })),
      ),
    listBalanceTransactions: (id: string) =>
      asyncList(stripeState.txns.filter((t) => t.customer === id)),
    createBalanceTransaction: async (
      customer: string,
      params: { amount: number; metadata: Record<string, string> },
      options?: { idempotencyKey?: string },
    ) => {
      const key = options?.idempotencyKey;
      const seen = key && stripeState.txns.find((t) => t.key === key);
      if (seen) return seen;
      const txn: BalanceTxn = {
        id: unique("cbtxn"),
        customer,
        amount: params.amount,
        metadata: params.metadata,
        key,
      };
      stripeState.txns.push(txn);
      stripeState.balances.set(
        customer,
        (stripeState.balances.get(customer) ?? 0) + params.amount,
      );
      return txn;
    },
  },
};

export function resetStripeState(): void {
  stripeState.balances.clear();
  stripeState.txns.length = 0;
  stripeState.cards.clear();
  stripeState.charge = {};
  stripeState.subscription = {};
}

/** Deliver a signed event to the real webhook route. */
export async function deliver(
  id: string,
  type: string,
  object: Record<string, unknown>,
) {
  const { POST } = await import("@/app/api/v3/webhooks/stripe/route");
  const payload = JSON.stringify({
    id,
    type,
    created: Math.floor(Date.now() / 1000),
    data: { object },
  });
  return POST(
    new NextRequest("http://localhost/api/v3/webhooks/stripe", {
      method: "POST",
      headers: {
        "stripe-signature": realWebhooks.generateTestHeaderString({
          payload,
          secret: REFERRAL_WEBHOOK_SECRET,
        }),
      },
      body: payload,
    }),
  );
}

/** Forget that an event was processed, as a replay past the first guard would. */
export async function forgetEvent(id: string): Promise<void> {
  await pool.query("DELETE FROM processed_stripe_events WHERE event_id = $1", [
    id,
  ]);
}

export async function insertReferralRow(
  referrerId: number | null,
  refereeId: number | null,
  over: Record<string, unknown> = {},
): Promise<number> {
  const columns = {
    referrer_user_id: referrerId,
    referee_user_id: refereeId,
    referee_email_hash: randomBytes(32).toString("hex"),
    code: "ABCD2345",
    state: "signed_up",
    source: "link",
    ...over,
  };
  const names = Object.keys(columns);
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO referrals (${names.join(", ")})
     VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")})
     RETURNING id::int AS id`,
    Object.values(columns),
  );
  return rows[0].id;
}

/** A referrer and a verified, paying referee whose row is in signed_up. */
export async function referralPair() {
  const referrer = await createUser();
  const referee = await createUser();
  const customerId = unique("cus");
  await pool.query(
    "UPDATE users SET stripe_customer_id = $1, email_verified_at = now() WHERE id = $2",
    [customerId, referee.id],
  );
  const referralId = await insertReferralRow(referrer.id, referee.id);
  return { referrer, referee, customerId, referralId };
}

/** A paid first invoice of a Core subscription, $2.50 after the discount. */
export function paidInvoice(customerId: string) {
  const pi = unique("pi");
  return {
    invoice: {
      id: unique("in"),
      customer: customerId,
      amount_paid: 250,
      total_excluding_tax: 250,
      currency: "usd",
      total_discount_amounts: [{ amount: 250, discount: "di_ref" }],
      status_transitions: { paid_at: Math.floor(Date.now() / 1000) },
      parent: { subscription_details: { subscription: unique("sub") } },
      payments: {
        data: [{ payment: { type: "payment_intent", payment_intent: pi } }],
      },
      lines: { data: [] },
    },
    chargeId: `ch_for_${pi}`,
  };
}

export async function readReferral(id: number) {
  const { rows } = await pool.query<{
    state: string;
    reward_cents: number | null;
    clawback_cents: number;
    first_invoice_id: string | null;
    first_charge_id: string | null;
    stripe_customer_id: string | null;
  }>(
    `SELECT state, reward_cents, clawback_cents, first_invoice_id,
            first_charge_id, stripe_customer_id
       FROM referrals WHERE id = $1`,
    [id],
  );
  return rows[0];
}

/** The moves the ledger recorded, as "from>to". */
export async function moves(id: number): Promise<string[]> {
  const { rows } = await pool.query<{ from_state: string; to_state: string }>(
    `SELECT from_state, to_state FROM referral_events
      WHERE referral_id = $1 AND from_state IS DISTINCT FROM to_state
      ORDER BY id`,
    [id],
  );
  return rows.map((r) => `${r.from_state}>${r.to_state}`);
}
