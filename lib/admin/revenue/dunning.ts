import pool from "@/lib/database/db";
import {
  DUNNING_POLICY_ATTEMPTS,
  type CancelledAccount,
  type DunningAccount,
} from "@/lib/admin/revenue/types";

/**
 * Who is in dunning now, and who it cancelled.
 *
 * The list starts from users, not from the ledger: every past-due account is
 * shown even when its failed-payment row was never written (ledger writes are
 * best effort), and the ledger only adds the facts it has. Only renewal
 * failures count (detail.renewal false marks a first invoice, which the
 * two-strike rule does not apply to), and a failure followed by a successful
 * payment belongs to an episode that already ended.
 */

export interface DunningRow {
  user_id: number;
  email: string;
  name: string | null;
  plan: string;
  stripe_customer_id: string | null;
  stripe_invoice_id: string | null;
  attempt_count: number | null;
  next_attempt_at: Date | null;
  amount_cents: number | null;
  currency: string | null;
  first_failed_at: Date | null;
  last_failed_at: Date | null;
}

export const iso = (value: Date | string | null | undefined): string | null =>
  value == null ? null : new Date(value).toISOString();

export function toDunningAccount(row: DunningRow): DunningAccount {
  const attempts = row.attempt_count;
  return {
    userId: row.user_id,
    email: row.email,
    name: row.name,
    plan: row.plan,
    stripeCustomerId: row.stripe_customer_id,
    stripeInvoiceId: row.stripe_invoice_id,
    attemptCount: attempts,
    nextAttemptAt: iso(row.next_attempt_at),
    amountDueCents: row.amount_cents,
    currency: row.currency,
    firstFailedAt: iso(row.first_failed_at),
    lastFailedAt: iso(row.last_failed_at),
    cancelsOnNextFailure:
      attempts != null && attempts === DUNNING_POLICY_ATTEMPTS - 1,
    pastLimit: attempts != null && attempts >= DUNNING_POLICY_ATTEMPTS,
  };
}

export const DUNNING_LIST_LIMIT = 50;

export async function readDunningAccounts(): Promise<DunningAccount[]> {
  const { rows } = await pool.query<DunningRow>(
    `SELECT u.id AS user_id, u.email, u.name, COALESCE(u.plan, 'free') AS plan,
            u.stripe_customer_id, f.stripe_invoice_id, f.attempt_count,
            f.next_attempt_at, f.amount_cents, f.currency, f.first_failed_at,
            f.occurred_at AS last_failed_at
       FROM users u
       LEFT JOIN LATERAL (
         SELECT e.stripe_invoice_id, e.attempt_count, e.next_attempt_at,
                e.amount_cents, e.currency, e.occurred_at,
                (SELECT MIN(e2.occurred_at)
                   FROM billing_events e2
                  WHERE e2.user_id = u.id
                    AND e2.kind = 'payment_failed'
                    AND e2.stripe_invoice_id = e.stripe_invoice_id) AS first_failed_at
           FROM billing_events e
          WHERE e.user_id = u.id
            AND e.kind = 'payment_failed'
            AND COALESCE(e.detail->>'renewal', 'true') <> 'false'
            AND NOT EXISTS (
              SELECT 1 FROM billing_events s
               WHERE s.user_id = u.id
                 AND s.kind = 'payment_succeeded'
                 AND s.occurred_at > e.occurred_at)
          ORDER BY e.occurred_at DESC, e.id DESC
          LIMIT 1
       ) f ON TRUE
      WHERE u.subscription_status = 'past_due'
      ORDER BY f.occurred_at DESC NULLS LAST, u.id DESC
      LIMIT ${DUNNING_LIST_LIMIT}`,
  );
  return rows.map(toDunningAccount);
}

/** Subscriptions the two-strike rule (or Stripe) cancelled in the 30 days before `now`. */
export async function readCancelledForNonPayment(
  now: Date,
): Promise<CancelledAccount[]> {
  const { rows } = await pool.query<{
    occurred_at: Date;
    user_id: number | null;
    email: string | null;
    plan: string | null;
    mrr_delta_cents: number | null;
    attempts: number | null;
  }>(
    `SELECT e.occurred_at, e.user_id, u.email, e.plan, e.mrr_delta_cents,
            (SELECT MAX(f.attempt_count)
               FROM billing_events f
              WHERE f.kind = 'payment_failed'
                AND f.stripe_subscription_id = e.stripe_subscription_id) AS attempts
       FROM billing_events e
       LEFT JOIN users u ON u.id = e.user_id
      WHERE e.kind = 'subscription_canceled'
        AND e.reason = 'non_payment'
        AND e.occurred_at > $1::timestamptz - INTERVAL '30 days'
        AND e.occurred_at <= $1::timestamptz
      ORDER BY e.occurred_at DESC
      LIMIT 20`,
    [now],
  );
  return rows.map((row) => ({
    userId: row.user_id,
    email: row.email,
    plan: row.plan,
    at: new Date(row.occurred_at).toISOString(),
    mrrLostCents: Math.max(0, -(row.mrr_delta_cents ?? 0)),
    attempts: row.attempts,
  }));
}
