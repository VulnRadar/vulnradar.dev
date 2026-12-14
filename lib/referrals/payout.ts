/**
 * Referral credit on the referrer's Stripe customer balance (RF4 to RF7): the
 * delayed payout, the claw-back after a refund or dispute, and the expiry of
 * credit nobody spent.
 *
 * Every movement of one referrer's balance holds the same advisory lock, so a
 * payout, an expiry and a claw-back never read the balance at the same time,
 * and the caps are counted after the previous payout committed. Before any
 * credit is created the customer's balance transactions are searched for one
 * already carrying this referral's id: a crash between Stripe and the commit
 * can then never pay twice, even after Stripe's 24-hour idempotency window.
 * A claw-back or an expiry takes at most what is still on the balance, so it
 * never leaves the referrer owing money.
 */
import type Stripe from "stripe";
import type { PoolClient } from "pg";
import pool from "@/lib/database/db";
import { APP_NAME } from "@/lib/config/constants";
import { emitAuditEvent } from "@/lib/audit/record";
import { logError } from "@/lib/logging/log";
import { invoiceSubscriptionId } from "@/lib/billing/invoice-subscription";
import { isMissingStripeResource } from "@/lib/billing/stripe-errors";
import {
  setHold,
  transition,
  type ReferralActor,
} from "@/lib/referrals/ledger";
import type { ReferralReason, ReferralState } from "@/lib/referrals/states";
import { readReferralSettings } from "@/lib/referrals/program";
import { inTransaction, mustMove } from "@/lib/referrals/conversion";

export const PAYOUT_BATCH = 20;
const SYSTEM = { kind: "system" } as const;
const STRIPE = { kind: "stripe" } as const;

type BalanceAction = "payout" | "clawback" | "expire";

// The customer can see these on their balance history.
const DESCRIPTIONS: Record<BalanceAction, string> = {
  payout: `${APP_NAME} referral credit`,
  clawback: `${APP_NAME} referral credit reversed`,
  expire: `${APP_NAME} referral credit expired`,
};

async function lockReferrer(client: PoolClient, referrerId: number) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
    `referral-balance:${referrerId}`,
  ]);
}

/** The balance transaction this referral already made for `action`, if any. */
export async function findReferralBalanceTransaction(
  stripe: Stripe,
  customerId: string,
  referralId: number,
  action: BalanceAction,
): Promise<Stripe.CustomerBalanceTransaction | null> {
  for await (const txn of stripe.customers.listBalanceTransactions(customerId, {
    limit: 100,
  })) {
    if (
      txn.metadata?.referral_id === String(referralId) &&
      txn.metadata?.referral_action === action
    ) {
      return txn;
    }
  }
  return null;
}

/**
 * Write one balance movement for a referral unless it already exists. Negative
 * is credit to the customer, positive takes credit back.
 */
async function moveBalance(
  stripe: Stripe,
  customerId: string,
  referralId: number,
  action: BalanceAction,
  amountCents: number,
): Promise<Stripe.CustomerBalanceTransaction> {
  const existing = await findReferralBalanceTransaction(
    stripe,
    customerId,
    referralId,
    action,
  );
  if (existing) return existing;
  return stripe.customers.createBalanceTransaction(
    customerId,
    {
      amount: amountCents,
      currency: "usd",
      description: DESCRIPTIONS[action],
      metadata: {
        referral_id: String(referralId),
        referral_action: action,
      },
    },
    { idempotencyKey: `referral-${action}-${referralId}` },
  );
}

/** Credit still on the customer's balance, in cents. Zero when they owe. */
async function creditAvailable(
  stripe: Stripe,
  customerId: string,
): Promise<number> {
  try {
    const customer = await stripe.customers.retrieve(customerId);
    if (customer.deleted) return 0;
    return Math.max(0, -(customer.balance ?? 0));
  } catch (err) {
    if (isMissingStripeResource(err)) return 0;
    throw err;
  }
}

interface Referrer {
  email: string;
  name: string | null;
  stripe_customer_id: string | null;
  disabled_at: Date | null;
}

/**
 * The referrer's Stripe customer, created for a free or gifted account the
 * way createSubscription creates one, so their first subscription reuses it
 * and the credit comes off that first invoice (RF6).
 */
async function ensureCustomer(
  stripe: Stripe,
  client: PoolClient,
  userId: number,
  user: Referrer,
): Promise<string> {
  if (user.stripe_customer_id) {
    try {
      const existing = await stripe.customers.retrieve(user.stripe_customer_id);
      if (!existing.deleted) return user.stripe_customer_id;
    } catch (err) {
      if (!isMissingStripeResource(err)) throw err;
    }
  }
  const customer = await stripe.customers.create(
    {
      email: user.email,
      name: user.name ?? undefined,
      metadata: { userId: String(userId) },
    },
    {
      idempotencyKey: `referral-customer-${userId}-${user.stripe_customer_id ?? "none"}`,
    },
  );
  await client.query(`UPDATE users SET stripe_customer_id = $1 WHERE id = $2`, [
    customer.id,
    userId,
  ]);
  return customer.id;
}

export interface PayoutStats {
  paid: number;
  held: number;
  rejected: number;
  failed: number;
}

type PayoutOutcome =
  | { kind: "none" }
  | {
      kind: "held" | "rejected";
      referrerId: number | null;
      reason: ReferralReason;
    }
  | {
      kind: "paid";
      referrerId: number;
      amountCents: number;
      balanceTransactionId: string;
    };

async function payOne(
  stripe: Stripe,
  client: PoolClient,
  tried: number[],
): Promise<{ id: number; outcome: PayoutOutcome } | null> {
  const { rows } = await client.query<{
    id: number;
    referrer_user_id: number | null;
    reward_cents: number;
  }>(
    `SELECT id::int AS id, referrer_user_id, reward_cents
       FROM referrals
      WHERE state = 'pending_payout' AND NOT on_hold
        AND payout_due_at <= now()
        AND NOT (id = ANY($1::bigint[]))
      ORDER BY payout_due_at
      LIMIT 1
      FOR UPDATE SKIP LOCKED`,
    [tried],
  );
  const row = rows[0];
  if (!row) return null;
  tried.push(row.id);

  const referrerId = row.referrer_user_id;
  if (referrerId === null) {
    await mustMove(client, row.id, {
      from: "pending_payout",
      to: "rejected",
      actor: SYSTEM,
      reason: "referrer_deleted",
    });
    return {
      id: row.id,
      outcome: { kind: "rejected", referrerId, reason: "referrer_deleted" },
    };
  }

  await lockReferrer(client, referrerId);
  const user = (
    await client.query<Referrer>(
      `SELECT email, name, stripe_customer_id, disabled_at
         FROM users WHERE id = $1`,
      [referrerId],
    )
  ).rows[0];
  if (!user) {
    await mustMove(client, row.id, {
      from: "pending_payout",
      to: "rejected",
      actor: SYSTEM,
      reason: "referrer_deleted",
    });
    return {
      id: row.id,
      outcome: { kind: "rejected", referrerId, reason: "referrer_deleted" },
    };
  }
  if (user.disabled_at) {
    await setHold(client, row.id, true, "referrer_disabled", SYSTEM);
    return {
      id: row.id,
      outcome: { kind: "held", referrerId, reason: "referrer_disabled" },
    };
  }

  const settings = await readReferralSettings();
  const { rows: totals } = await client.query<{
    year_count: number;
    lifetime_cents: number;
  }>(
    // Every reward ever paid out, reversed ones included, at what the referrer
    // kept: a reversal after the credit was spent claws back less than it paid.
    `SELECT count(*) FILTER (WHERE paid_at > now() - interval '365 days'
                               AND reward_cents > clawback_cents)::int AS year_count,
            COALESCE(sum(reward_cents - clawback_cents), 0)::int AS lifetime_cents
       FROM referrals
      WHERE referrer_user_id = $1 AND paid_at IS NOT NULL`,
    [referrerId],
  );
  const { year_count, lifetime_cents } = totals[0] ?? {
    year_count: 0,
    lifetime_cents: 0,
  };
  if (
    year_count >= settings.maxRewardsPerYear ||
    lifetime_cents + row.reward_cents > settings.lifetimeCapCents
  ) {
    await mustMove(client, row.id, {
      from: "pending_payout",
      to: "rejected",
      actor: SYSTEM,
      reason: "cap_reached",
    });
    return {
      id: row.id,
      outcome: { kind: "rejected", referrerId, reason: "cap_reached" },
    };
  }

  const customerId = await ensureCustomer(stripe, client, referrerId, user);
  const txn = await moveBalance(
    stripe,
    customerId,
    row.id,
    "payout",
    -row.reward_cents,
  );
  await client.query(
    `UPDATE referrals
        SET stripe_customer_id = $2, stripe_balance_txn_id = $3,
            paid_at = now(),
            credit_expires_at = now() + make_interval(days => $4::int),
            updated_at = now()
      WHERE id = $1`,
    [row.id, customerId, txn.id, settings.creditExpiryDays],
  );
  await mustMove(client, row.id, {
    from: "pending_payout",
    to: "paid",
    actor: SYSTEM,
    amountCents: row.reward_cents,
  });
  return {
    id: row.id,
    outcome: {
      kind: "paid",
      referrerId,
      amountCents: row.reward_cents,
      balanceTransactionId: txn.id,
    },
  };
}

/**
 * Pay up to PAYOUT_BATCH due rewards. Each row is claimed and settled in its
 * own transaction, so one failure rolls back only that row, which is then left
 * for the next pass.
 */
export async function runPayoutPass(stripe: Stripe): Promise<PayoutStats> {
  const stats: PayoutStats = { paid: 0, held: 0, rejected: 0, failed: 0 };
  const tried: number[] = [];
  for (let i = 0; i < PAYOUT_BATCH; i++) {
    let result: { id: number; outcome: PayoutOutcome } | null;
    const before = tried.length;
    try {
      result = await inTransaction((client) => payOne(stripe, client, tried));
    } catch (err) {
      stats.failed++;
      logError("referrals", "a referral payout failed", err, {
        referralId: tried.length > before ? tried[tried.length - 1] : null,
      });
      // The claim rolled back with the rest, so nothing marks the row as
      // tried unless it was pushed before the throw.
      if (tried.length === before) break;
      continue;
    }
    if (!result) break;
    const { id, outcome } = result;
    if (outcome.kind === "paid") {
      stats.paid++;
      emitAuditEvent({
        event: "referral.payout_paid",
        actorLabel: "referrals",
        targetUserId: outcome.referrerId,
        metadata: {
          referralId: id,
          amountCents: outcome.amountCents,
          balanceTransactionId: outcome.balanceTransactionId,
        },
      });
    } else if (outcome.kind === "rejected") {
      stats.rejected++;
      emitAuditEvent({
        event: "referral.rejected",
        actor: "system",
        actorLabel: "referrals",
        targetUserId: outcome.referrerId,
        metadata: { referralId: id, reason: outcome.reason },
      });
    } else if (outcome.kind === "held") {
      stats.held++;
    }
  }
  return stats;
}

/** True when the customer was billed for a subscription after `since`. */
async function hadSubscriptionInvoiceSince(
  stripe: Stripe,
  customerId: string,
  since: Date,
): Promise<boolean> {
  for await (const invoice of stripe.invoices.list({
    customer: customerId,
    created: { gte: Math.floor(since.getTime() / 1000) },
    limit: 100,
  })) {
    if (
      invoice.status !== "draft" &&
      invoice.status !== "void" &&
      invoiceSubscriptionId(invoice)
    ) {
      return true;
    }
  }
  return false;
}

type ExpiryOutcome =
  | { kind: "kept" }
  | { kind: "expired"; referrerId: number | null; amountCents: number };

async function expireOne(
  stripe: Stripe,
  client: PoolClient,
  tried: number[],
): Promise<{ id: number; outcome: ExpiryOutcome } | null> {
  const { rows } = await client.query<{
    id: number;
    referrer_user_id: number | null;
    remaining: number;
    stripe_customer_id: string | null;
    paid_at: Date;
  }>(
    `SELECT r.id::int AS id, r.referrer_user_id,
            (r.reward_cents - r.clawback_cents - r.expired_cents) AS remaining,
            r.stripe_customer_id, r.paid_at
       FROM referrals r
      WHERE r.state = 'paid' AND r.credit_expires_at <= now()
        AND NOT EXISTS (SELECT 1 FROM referral_events e
                         WHERE e.referral_id = r.id AND e.reason = 'credit_expired')
        AND NOT (r.id = ANY($1::bigint[]))
      ORDER BY r.credit_expires_at
      LIMIT 1
      FOR UPDATE OF r SKIP LOCKED`,
    [tried],
  );
  const row = rows[0];
  if (!row) return null;
  tried.push(row.id);
  if (row.referrer_user_id !== null) {
    await lockReferrer(client, row.referrer_user_id);
  }
  // Read again after the locks: a pass that expired this row and committed
  // while this one waited is visible only to a new statement.
  const { rows: done } = await client.query(
    `SELECT 1 FROM referral_events WHERE referral_id = $1 AND reason = 'credit_expired'`,
    [row.id],
  );
  if (done.length > 0) return { id: row.id, outcome: { kind: "kept" } };

  if (
    row.stripe_customer_id &&
    (await hadSubscriptionInvoiceSince(
      stripe,
      row.stripe_customer_id,
      new Date(row.paid_at),
    ))
  ) {
    // A subscription invoice took the credit, or will: it no longer expires.
    await client.query(
      `UPDATE referrals SET credit_expires_at = NULL, updated_at = now() WHERE id = $1`,
      [row.id],
    );
    return { id: row.id, outcome: { kind: "kept" } };
  }

  let amount = 0;
  if (row.stripe_customer_id && row.remaining > 0) {
    amount = Math.min(
      row.remaining,
      await creditAvailable(stripe, row.stripe_customer_id),
    );
    if (amount > 0) {
      // A retry after a lost commit finds the earlier movement; record that.
      amount = (
        await moveBalance(
          stripe,
          row.stripe_customer_id,
          row.id,
          "expire",
          amount,
        )
      ).amount;
    }
  }
  await client.query(
    `UPDATE referrals SET expired_cents = expired_cents + $2, updated_at = now() WHERE id = $1`,
    [row.id, amount],
  );
  // paid to paid is no state change, so the ledger's transition() has no move
  // for it; the event row is what marks the credit as handled.
  await client.query(
    `INSERT INTO referral_events (referral_id, from_state, to_state, actor_kind, reason, amount_cents)
     VALUES ($1, 'paid', 'paid', 'system', 'credit_expired', $2)`,
    [row.id, amount],
  );
  return {
    id: row.id,
    outcome: {
      kind: "expired",
      referrerId: row.referrer_user_id,
      amountCents: amount,
    },
  };
}

/** Remove referral credit still unspent past its expiry (RF6). */
export async function runExpiryPass(
  stripe: Stripe,
): Promise<{ expired: number; failed: number }> {
  const stats = { expired: 0, failed: 0 };
  const tried: number[] = [];
  for (let i = 0; i < PAYOUT_BATCH; i++) {
    let result: { id: number; outcome: ExpiryOutcome } | null;
    const before = tried.length;
    try {
      result = await inTransaction((client) =>
        expireOne(stripe, client, tried),
      );
    } catch (err) {
      stats.failed++;
      logError("referrals", "a referral credit expiry failed", err, {
        referralId: tried.length > before ? tried[tried.length - 1] : null,
      });
      if (tried.length === before) break;
      continue;
    }
    if (!result) break;
    if (result.outcome.kind === "expired") {
      stats.expired++;
      emitAuditEvent({
        event: "referral.credit_expired",
        actorLabel: "referrals",
        targetUserId: result.outcome.referrerId,
        metadata: {
          referralId: result.id,
          amountCents: result.outcome.amountCents,
        },
      });
    }
  }
  return stats;
}

interface ReversalRow {
  state: ReferralState;
  remaining: number;
  stripe_customer_id: string | null;
  referrer_user_id: number | null;
}

/**
 * Lock a referral for a reversal: the row first, then the referrer, the order
 * payout and expiry take them in, so a reversal racing an expiry of the same
 * row cannot deadlock.
 */
async function lockForReversal(
  client: PoolClient,
  referralId: number,
): Promise<ReversalRow | null> {
  const { rows } = await client.query<ReversalRow>(
    `SELECT state,
            (COALESCE(reward_cents, 0) - clawback_cents - expired_cents) AS remaining,
            stripe_customer_id, referrer_user_id
       FROM referrals WHERE id = $1 FOR UPDATE`,
    [referralId],
  );
  const row = rows[0];
  if (!row) return null;
  if (row.referrer_user_id !== null) {
    await lockReferrer(client, row.referrer_user_id);
  }
  return row;
}

/**
 * Reverse a paid referral and take back what is still unspent of its reward:
 * at most the reward less what already came back or expired, and at most the
 * credit still on the balance, so it never leaves the referrer owing. The
 * caller holds both locks (lockForReversal). Returns the cents taken back, or
 * null when the ledger did not move the row (a replayed Stripe event).
 */
async function clawBackLocked(
  stripe: Stripe,
  client: PoolClient,
  referralId: number,
  row: ReversalRow,
  move: {
    actor: ReferralActor;
    stripeEventId?: string;
    reason?: ReferralReason;
  },
): Promise<number | null> {
  let amount =
    row.stripe_customer_id && row.remaining > 0
      ? Math.min(
          row.remaining,
          await creditAvailable(stripe, row.stripe_customer_id),
        )
      : 0;
  const moved = await transition(client, referralId, {
    from: "paid",
    to: "reversed",
    ...move,
    amountCents: amount,
  });
  if (moved !== "moved") return null;
  if (amount > 0 && row.stripe_customer_id) {
    // A retry after a lost commit finds the earlier claw-back; record that.
    amount = (
      await moveBalance(
        stripe,
        row.stripe_customer_id,
        referralId,
        "clawback",
        amount,
      )
    ).amount;
  }
  await client.query(
    `UPDATE referrals
        SET clawback_cents = clawback_cents + $2, updated_at = now()
      WHERE id = $1`,
    [referralId, amount],
  );
  return amount;
}

/**
 * Staff reversing a paid referral from Admin > Referrals: the same claw-back
 * a refund runs, under the same locks, so two staff pressing Reverse at once
 * (or staff racing a refund) take the credit back once. Returns the cents
 * taken back, or null when the row is no longer paid.
 */
export async function clawBackReferral(
  stripe: Stripe,
  referralId: number,
  move: { actor: ReferralActor; reason?: ReferralReason },
): Promise<number | null> {
  return inTransaction(async (client) => {
    const row = await lockForReversal(client, referralId);
    if (!row || row.state !== "paid") return null;
    return clawBackLocked(stripe, client, referralId, row, move);
  });
}

/**
 * RF5: the first payment was refunded (in part or in full) or disputed. Before
 * payout the reward is reversed; after it, what is still unspent of it comes
 * back off the referrer's balance. A dispute that is later won does not reopen
 * the row.
 */
export async function reverseReferralForCharge(
  stripe: Stripe,
  event: Stripe.Event,
  charge: {
    chargeId: string | null;
    invoiceId: string | null;
    reason: "refunded" | "disputed";
  },
): Promise<void> {
  if (!charge.chargeId && !charge.invoiceId) return;
  const { rows } = await pool.query<{
    id: number;
    referrer_user_id: number | null;
  }>(
    `SELECT id::int AS id, referrer_user_id FROM referrals
      WHERE ($1::text IS NOT NULL AND first_charge_id = $1)
         OR ($2::text IS NOT NULL AND first_invoice_id = $2)
      LIMIT 1`,
    [charge.chargeId, charge.invoiceId],
  );
  const found = rows[0];
  if (!found) return;

  const clawback = await inTransaction(async (client) => {
    const row = await lockForReversal(client, found.id);
    if (!row) return null;

    if (row.state === "converted" || row.state === "pending_payout") {
      const moved = await transition(client, found.id, {
        from: row.state,
        to: "reversed",
        actor: STRIPE,
        stripeEventId: event.id,
        reason: charge.reason,
      });
      return moved === "moved" ? 0 : null;
    }
    if (row.state !== "paid") return null;
    return clawBackLocked(stripe, client, found.id, row, {
      actor: STRIPE,
      stripeEventId: event.id,
      reason: charge.reason,
    });
  });
  if (clawback === null) return;

  emitAuditEvent({
    event: "referral.reversed",
    actorLabel: "stripe",
    targetUserId: found.referrer_user_id,
    metadata: {
      referralId: found.id,
      reason: charge.reason,
      clawbackCents: clawback,
      stripeEventId: event.id,
    },
  });
}
