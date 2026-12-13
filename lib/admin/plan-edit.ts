import pool from "@/lib/database/db";
import { LIVE_SUBSCRIPTION_STATUSES } from "@/lib/billing/subscription-status";

/**
 * The admin "Edit plan" write, refused for an account Stripe is billing.
 *
 * update_plan used to write users.plan and nothing else. On a paying account
 * that desynced the row from Stripe: a Core subscriber set to Elite was
 * counted at the Elite price in MRR while Stripe kept billing Core, and a
 * paying Elite set to Free kept being charged with no access. Owner decision
 * T10: while a subscription is live the plan changes in Stripe (or after a
 * cancel), and a gift is how staff give more.
 *
 * The check is part of the UPDATE rather than a read before it, so a
 * subscription that starts between the panel loading and the save still
 * blocks the write.
 */

export const LIVE_SUBSCRIPTION_PLAN_ERROR =
  "This account pays through a Stripe subscription. Change the plan in Stripe, or cancel the subscription first. To give them more without touching billing, gift a plan.";

/** False when the account holds a live subscription (or does not exist). */
export async function writeAdminPlan(
  userId: number,
  plan: string,
): Promise<boolean> {
  const result = await pool.query(
    `UPDATE users SET plan = $1, updated_at = NOW()
      WHERE id = $2
        AND (subscription_status IS NULL
             OR subscription_status <> ALL($3::text[]))`,
    [plan, userId, [...LIVE_SUBSCRIPTION_STATUSES]],
  );
  return (result.rowCount ?? 0) > 0;
}
