/**
 * What the Stripe webhook does to a trial claim (trial_claims) when a trial
 * subscription moves.
 *
 *   created, status trialing    claimed or failed -> trialing (links the
 *                               subscription to the claim the checkout made)
 *   updated, trialing + cancel  trialing -> canceled (access stays to the end)
 *   updated, trialing again     canceled -> trialing
 *   updated, trialing           the claim's plan and interval follow the
 *                               subscription, so a switch during the trial
 *                               (TR7) is what the notice and the audit name
 *   updated, active             -> converted (the trial is over and billing
 *                               started; the first charge can still fail
 *                               and leave it past_due)
 *   deleted, or ended unpaid    -> ended, unless it had converted
 *
 * Only a subscription the trial checkout created carries trialClaimId in its
 * metadata, so every other subscription event returns before any query. The
 * route has already claimed the event in processed_stripe_events; each move
 * here is also one conditional UPDATE on its own, so a second delivery, a
 * concurrent one or an older snapshot finds nothing to move and writes nothing.
 * An audit row is written only by the delivery whose UPDATE moved the row.
 *
 * Conversion is read from the subscription becoming active, never from an
 * invoice: the handler already acts on invoice.payment_succeeded, and
 * invoice.paid fires for the same payment.
 */
import type Stripe from "stripe";
import pool from "@/lib/database/db";
import { emitAuditEvent } from "@/lib/audit/record";
import {
  getPlanById,
  isPaidPlan,
  normalizePlanId,
} from "@/lib/billing/catalog";

interface MovedClaim {
  id: number | string;
  user_id: number | null;
  plan: string;
}

/**
 * The claim this subscription belongs to: the one already linked to it, or
 * the unlinked claim its metadata names for the same account. A claim linked
 * to another subscription is never taken over.
 */
const CLAIM_MATCH = `(stripe_subscription_id = $1
   OR (id = $2 AND stripe_subscription_id IS NULL AND user_id = $3))`;

const LINK_SQL = `UPDATE trial_claims
    SET state = 'trialing', stripe_subscription_id = $1,
        trial_end = COALESCE($4, trial_end), updated_at = NOW()
  WHERE ${CLAIM_MATCH} AND state IN ('claimed', 'failed')
  RETURNING id, user_id, plan`;

/** The created event also confirms a claim the checkout already moved. */
const LINKED_SQL = `SELECT id, user_id, plan FROM trial_claims
  WHERE stripe_subscription_id = $1 AND state IN ('trialing', 'canceled')`;

const CANCEL_SQL = `UPDATE trial_claims
    SET state = 'canceled', canceled_at = NOW(), updated_at = NOW()
  WHERE ${CLAIM_MATCH} AND state = 'trialing'
  RETURNING id, user_id, plan`;

const UNCANCEL_SQL = `UPDATE trial_claims
    SET state = 'trialing', canceled_at = NULL, updated_at = NOW()
  WHERE ${CLAIM_MATCH} AND state = 'canceled'
  RETURNING id, user_id, plan`;

const CONVERT_SQL = `UPDATE trial_claims
    SET state = 'converted', stripe_subscription_id = $1,
        converted_at = NOW(), updated_at = NOW()
  WHERE ${CLAIM_MATCH} AND state IN ('claimed', 'failed', 'trialing', 'canceled')
  RETURNING id, user_id, plan`;

const END_SQL = `UPDATE trial_claims
    SET state = 'ended', stripe_subscription_id = $1, updated_at = NOW()
  WHERE ${CLAIM_MATCH} AND state IN ('claimed', 'failed', 'trialing', 'canceled')
  RETURNING id, user_id, plan`;

/** What the trial will charge is the subscription's plan, not the claim's first. */
const PLAN_SQL = `UPDATE trial_claims
    SET plan = $2, billing_interval = $3, updated_at = NOW()
  WHERE stripe_subscription_id = $1 AND state IN ('trialing', 'canceled')
    AND (plan IS DISTINCT FROM $2 OR billing_interval IS DISTINCT FROM $3)`;

/** Statuses Stripe leaves a subscription in once it will never charge again. */
const ENDED_STATUSES = new Set(["canceled", "incomplete_expired"]);

function positiveInt(value: string | undefined): number | null {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

async function move(
  sql: string,
  params: unknown[],
): Promise<MovedClaim | null> {
  const { rows } = await pool.query<MovedClaim>(sql, params);
  return rows[0] ?? null;
}

/** The shared part of a trial audit row; each call names its event literally. */
function trialAudit(event: Stripe.Event, claim: MovedClaim) {
  return {
    actorLabel: "stripe",
    targetUserId: claim.user_id,
    targetRef: event.id,
    metadata: {
      claimId: Number(claim.id),
      plan: claim.plan,
      stripeEventId: event.id,
    },
  };
}

/**
 * Moves the trial claim for one subscription event. `subscription` is what
 * the route acted on: the event's object for created and deleted, the live
 * subscription for updated. Throws on a database error, so the route answers
 * 500 and Stripe redelivers.
 */
export async function applyTrialSubscriptionEvent(
  event: Stripe.Event,
  subscription: Stripe.Subscription,
): Promise<void> {
  const claimId = positiveInt(subscription.metadata?.trialClaimId);
  if (!claimId) return;
  const params = [
    subscription.id,
    claimId,
    positiveInt(subscription.metadata?.userId),
  ];

  if (
    event.type === "customer.subscription.deleted" ||
    ENDED_STATUSES.has(subscription.status)
  ) {
    const ended = await move(END_SQL, params);
    if (ended) {
      emitAuditEvent({
        event: "billing.trial_ended",
        ...trialAudit(event, ended),
      });
    }
    return;
  }

  const trialEnd = subscription.trial_end
    ? new Date(subscription.trial_end * 1000)
    : null;

  if (event.type === "customer.subscription.created") {
    if (subscription.status !== "trialing") return;
    // Moved here, or already moved by the checkout: either way this is the
    // one created event for the subscription, so the start is audited once.
    const started =
      (await move(LINK_SQL, [...params, trialEnd])) ??
      (await move(LINKED_SQL, [subscription.id]));
    if (started) {
      emitAuditEvent({
        event: "billing.trial_started",
        ...trialAudit(event, started),
      });
    }
    return;
  }

  if (event.type !== "customer.subscription.updated") return;

  if (subscription.status === "active") {
    const converted = await move(CONVERT_SQL, params);
    if (converted) {
      emitAuditEvent({
        event: "billing.trial_converted",
        ...trialAudit(event, converted),
      });
    }
    return;
  }

  if (subscription.status === "trialing") {
    // An update can arrive before the created event: link first, so a cancel
    // in it is not lost. The start is still audited by the created event.
    await move(LINK_SQL, [...params, trialEnd]);
    const rawPlanId = subscription.metadata?.planId;
    const planId = rawPlanId && normalizePlanId(rawPlanId);
    const interval = subscription.items?.data?.[0]?.price?.recurring?.interval;
    if (
      planId &&
      isPaidPlan(planId) &&
      getPlanById(planId) &&
      (interval === "month" || interval === "year")
    ) {
      await pool.query(PLAN_SQL, [subscription.id, planId, interval]);
    }
    if (subscription.cancel_at_period_end) {
      const canceled = await move(CANCEL_SQL, params);
      if (canceled) {
        emitAuditEvent({
          event: "billing.trial_canceled",
          ...trialAudit(event, canceled),
        });
      }
    } else {
      await move(UNCANCEL_SQL, params);
    }
  }
}
