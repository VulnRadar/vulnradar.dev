import pool from "@/lib/database/db";
import {
  STAFF_PLAN_FLOOR_ROLES,
  staffPlanFloorCase,
} from "@/lib/billing/staff-plan";
import { LIVE_SUBSCRIPTION_STATUSES } from "@/lib/billing/subscription-status";
import type { Anomaly, AnomalyKind } from "@/lib/admin/revenue/types";

/**
 * Accounts whose plan and subscription disagree, which is what makes MRR
 * drift from Stripe:
 *
 * - a paid plan with no live subscription, on an account that is neither
 *   staff (the role's plan floor puts staff on a paid plan for free) nor
 *   holding a live gift: almost always a plan edited by hand;
 * - a live subscription on the free plan: the webhook could not tell which
 *   plan the subscription was for.
 *
 * Newest accounts first. A trial is live, so it is never flagged.
 */
export async function readAnomalies(): Promise<Anomaly[]> {
  const { rows } = await pool.query<{
    id: number;
    email: string;
    plan: string;
    subscription_status: string | null;
    kind: AnomalyKind;
  }>(
    `SELECT u.id, u.email, COALESCE(u.plan, 'free') AS plan,
            u.subscription_status,
            CASE WHEN COALESCE(u.plan, 'free') = 'free'
                 THEN 'subscription_on_free_plan'
                 ELSE 'paid_plan_without_subscription' END AS kind
       FROM users u
      WHERE (COALESCE(u.plan, 'free') = 'free'
             AND u.subscription_status = ANY($1::text[]))
         OR (COALESCE(u.plan, 'free') <> 'free'
             AND (u.subscription_status IS NULL
                  OR NOT (u.subscription_status = ANY($1::text[])))
             AND (${staffPlanFloorCase("$2")}) = 'free'
             AND NOT EXISTS (
               SELECT 1 FROM gifted_subscriptions gs
                WHERE gs.user_id = u.id
                  AND gs.revoked_at IS NULL
                  AND gs.expires_at > NOW()))
      ORDER BY u.id DESC
      LIMIT 50`,
    [LIVE_SUBSCRIPTION_STATUSES, STAFF_PLAN_FLOOR_ROLES],
  );
  return rows.map((row) => ({
    kind: row.kind,
    userId: row.id,
    email: row.email,
    plan: row.plan,
    subscriptionStatus: row.subscription_status,
  }));
}
