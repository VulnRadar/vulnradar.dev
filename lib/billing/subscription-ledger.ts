import pool from "@/lib/database/db";
import type { BillingEventKind } from "@/lib/billing/billing-ledger";
import { upsertTodaySnapshot } from "@/lib/billing/mrr";
import { logError } from "@/lib/logging/log";

/**
 * The subscription half of the billing ledger: one row when a subscription
 * starts paying, changes what it pays, or stops, each carrying the
 * subscription's MRR after the event and the change the event made.
 *
 * The change is measured against the last row this subscription wrote, not
 * against the users row, so the deltas of one subscription always add up to
 * its current MRR however its events were delivered. The users row is only
 * the starting point for a subscription that predates the ledger.
 */

export interface SubscriptionMrrState {
  plan: string | null;
  billingInterval: string | null;
  mrrCents: number;
  /**
   * The amount was priced from the catalog because Stripe's was not stamped
   * yet. Only ever true for a starting point read off the users row.
   */
  estimated?: boolean;
}

/**
 * Which row an event writes, or null for none. A subscription at zero MRR
 * that stays at zero (an incomplete checkout, a second cancellation event for
 * one already recorded) writes nothing, and neither does a renewal that only
 * moved the billing period.
 */
export function subscriptionMovementKind(
  before: SubscriptionMrrState,
  after: SubscriptionMrrState,
  ended: boolean,
): BillingEventKind | null {
  if (ended || after.mrrCents === 0) {
    return before.mrrCents > 0 ? "subscription_canceled" : null;
  }
  if (before.mrrCents === 0) return "subscription_started";
  if (
    after.plan !== before.plan ||
    after.billingInterval !== before.billingInterval
  ) {
    return "subscription_changed";
  }
  // The first stamp of a subscription the catalog was pricing replaces an
  // estimate with the real figure. Nothing about the subscription changed, and
  // recording it would show up as expansion or contraction that never happened.
  if (before.estimated) return null;
  return after.mrrCents !== before.mrrCents ? "subscription_changed" : null;
}

/** Stripe's cancellation_details, as the ledger's reason. */
export function cancellationReason(
  details:
    { reason?: string | null; comment?: string | null } | null | undefined,
  nonPaymentComment: string,
): string {
  if (details?.comment === nonPaymentComment) return "non_payment";
  switch (details?.reason) {
    case "payment_failed":
      return "non_payment";
    case "payment_disputed":
      return "dispute";
    case "cancellation_requested":
      return "customer";
    default:
      return "unknown";
  }
}

export interface SubscriptionMovement {
  stripeEventId: string;
  occurredAt: Date;
  userId: number;
  customerId: string;
  subscriptionId: string;
  after: SubscriptionMrrState;
  /** Where this subscription stood before, when the ledger has no row for it yet. */
  fallbackBefore: SubscriptionMrrState;
  /** The subscription is over (deleted, or Stripe reports it canceled). */
  ended?: boolean;
  /** Written on a cancellation: customer, non_payment, dispute or unknown. */
  reason?: string;
}

/**
 * Record what a subscription event did to MRR, then refresh today's snapshot.
 * Best effort like the rest of the ledger: false when nothing was written or
 * the write failed, never a throw into the webhook.
 *
 * One cancellation arrives as two events, customer.subscription.updated and
 * customer.subscription.deleted, often at the same moment. Both would read the
 * subscription's last MRR before either wrote, and churn would be counted
 * twice, so the read and the write hold a lock on the subscription id. The
 * insert runs on the locking connection, so the next event reads it.
 */
export async function recordSubscriptionMovement(
  movement: SubscriptionMovement,
): Promise<boolean> {
  let written = false;
  try {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        `billing-subscription:${movement.subscriptionId}`,
      ]);
      const last = await client.query<{
        plan: string | null;
        billing_interval: string | null;
        mrr_cents: number;
      }>(
        `SELECT plan, billing_interval, mrr_cents FROM billing_events
          WHERE stripe_subscription_id = $1
            AND kind IN ('subscription_started', 'subscription_changed', 'subscription_canceled')
            AND mrr_cents IS NOT NULL
          ORDER BY id DESC
          LIMIT 1`,
        [movement.subscriptionId],
      );
      const row = last.rows[0];
      const before: SubscriptionMrrState = row
        ? {
            plan: row.plan,
            billingInterval: row.billing_interval,
            mrrCents: row.mrr_cents,
          }
        : movement.fallbackBefore;
      const kind = subscriptionMovementKind(
        before,
        movement.after,
        !!movement.ended,
      );
      if (kind) {
        const canceled = kind === "subscription_canceled";
        // A cancellation names the plan that ended, not the free plan after it.
        const state = canceled ? before : movement.after;
        const mrrCents = canceled ? 0 : movement.after.mrrCents;
        const result = await client.query(
          `INSERT INTO billing_events (
             stripe_event_id, occurred_at, kind, user_id, stripe_customer_id,
             stripe_subscription_id, plan, billing_interval, mrr_cents,
             mrr_delta_cents, reason
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           ON CONFLICT DO NOTHING`,
          [
            movement.stripeEventId,
            movement.occurredAt,
            kind,
            movement.userId,
            movement.customerId,
            movement.subscriptionId,
            state.plan,
            state.billingInterval,
            mrrCents,
            mrrCents - before.mrrCents,
            canceled ? (movement.reason ?? "unknown") : null,
          ],
        );
        written = (result.rowCount ?? 0) > 0;
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    logError("billing-ledger", "Could not record a subscription event", err, {
      stripeEventId: movement.stripeEventId,
    });
    return false;
  }
  await upsertTodaySnapshot();
  return written;
}
