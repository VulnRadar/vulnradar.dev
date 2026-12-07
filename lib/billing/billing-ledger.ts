import pool from "@/lib/database/db";
import { BILLING_EVENT_KINDS } from "@/lib/database/schema/05-billing-ledger.mjs";
import { logError } from "@/lib/logging/log";

/**
 * Writes to billing_events, the append-only money ledger
 * (lib/database/schema/05-billing-ledger.mjs explains the table and why a
 * deleted account's rows stay, anonymised).
 *
 * Every write is best effort. The Stripe webhook calls these after its own
 * work is done, and a ledger that cannot be written must never change what the
 * webhook answers or undo a plan change: a failure is logged and reported as
 * `false`, never thrown.
 */

export type BillingEventKind = (typeof BILLING_EVENT_KINDS)[number];

/**
 * What a row may carry. There is deliberately no field for an email, a name,
 * card details, a free-text decline message or a raw Stripe object: the row
 * outlives the account, and it is only anonymous because none of that is in
 * it. `detail` is for codes and counts (a decline code, a dispute's reason
 * and due date, a discount count).
 */
export interface BillingEventInput {
  /** The Stripe event id, or `backfill:<invoice id>` for history. */
  stripeEventId: string;
  /** When it happened at Stripe (event.created), never the time of the write. */
  occurredAt: Date;
  kind: BillingEventKind;
  userId?: number | null;
  stripeCustomerId?: string | null;
  stripeSubscriptionId?: string | null;
  stripeInvoiceId?: string | null;
  stripePaymentIntentId?: string | null;
  stripeChargeId?: string | null;
  plan?: string | null;
  billingInterval?: string | null;
  /** Signed: a payment is positive, a refund negative. */
  amountCents?: number | null;
  currency?: string | null;
  /** The subscription's monthly-normalised amount after this event. */
  mrrCents?: number | null;
  mrrDeltaCents?: number | null;
  attemptCount?: number | null;
  nextAttemptAt?: Date | null;
  reason?: string | null;
  detail?: Record<string, string | number | boolean | null> | null;
}

/**
 * Append one event. True when the row was written, false when it was already
 * there (a redelivered event, or a paid invoice the backfill recorded first)
 * or the write failed.
 *
 * ON CONFLICT without a target: stripe_event_id is unique, and so is a paid
 * invoice (idx_billing_events_paid_invoice), and both mean "already recorded".
 */
export async function recordBillingEvent(
  event: BillingEventInput,
): Promise<boolean> {
  try {
    const result = await pool.query(
      `INSERT INTO billing_events (
         stripe_event_id, occurred_at, kind, user_id, stripe_customer_id,
         stripe_subscription_id, stripe_invoice_id, stripe_payment_intent_id,
         stripe_charge_id, plan, billing_interval, amount_cents, currency,
         mrr_cents, mrr_delta_cents, attempt_count, next_attempt_at, reason,
         detail
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
                 $15, $16, $17, $18, $19)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [
        event.stripeEventId,
        event.occurredAt,
        event.kind,
        event.userId ?? null,
        event.stripeCustomerId ?? null,
        event.stripeSubscriptionId ?? null,
        event.stripeInvoiceId ?? null,
        event.stripePaymentIntentId ?? null,
        event.stripeChargeId ?? null,
        event.plan ?? null,
        event.billingInterval ?? null,
        event.amountCents ?? null,
        event.currency ?? null,
        event.mrrCents ?? null,
        event.mrrDeltaCents ?? null,
        event.attemptCount ?? null,
        event.nextAttemptAt ?? null,
        event.reason ?? null,
        event.detail ? JSON.stringify(event.detail) : null,
      ],
    );
    return (result.rowCount ?? 0) > 0;
  } catch (err) {
    logError("billing-ledger", "Could not record a billing event", err, {
      kind: event.kind,
      stripeEventId: event.stripeEventId,
    });
    return false;
  }
}

export interface MrrSnapshot {
  mrrCents: number;
  subscribers: number;
  pastDue: number;
  canceling: number;
  atRiskCents: number;
  leavingCents: number;
  byPlan: Record<string, { subscribers: number; mrrCents: number }>;
}

/**
 * Today's row, in UTC so a month boundary does not move with the session's
 * time zone. MRR only changes at events, so a later call the same day
 * overwrites the earlier one rather than adding a second row.
 */
export async function recordMrrSnapshot(
  snapshot: MrrSnapshot,
): Promise<boolean> {
  try {
    await pool.query(
      `INSERT INTO mrr_snapshots (
         snapshot_date, mrr_cents, subscribers, past_due, canceling,
         at_risk_cents, leaving_cents, by_plan, taken_at
       ) VALUES ((NOW() AT TIME ZONE 'UTC')::date, $1, $2, $3, $4, $5, $6, $7, NOW())
       ON CONFLICT (snapshot_date) DO UPDATE SET
         mrr_cents = EXCLUDED.mrr_cents,
         subscribers = EXCLUDED.subscribers,
         past_due = EXCLUDED.past_due,
         canceling = EXCLUDED.canceling,
         at_risk_cents = EXCLUDED.at_risk_cents,
         leaving_cents = EXCLUDED.leaving_cents,
         by_plan = EXCLUDED.by_plan,
         taken_at = EXCLUDED.taken_at`,
      [
        snapshot.mrrCents,
        snapshot.subscribers,
        snapshot.pastDue,
        snapshot.canceling,
        snapshot.atRiskCents,
        snapshot.leavingCents,
        JSON.stringify(snapshot.byPlan),
      ],
    );
    return true;
  } catch (err) {
    logError("billing-ledger", "Could not record the MRR snapshot", err);
    return false;
  }
}
