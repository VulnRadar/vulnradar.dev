// Staff plan grant/revoke -- the real, non-Stripe `users.plan` side effect
// of a staff role transition. Distinct from (and layered on top of) the
// dynamic-limits safety net in lib/rate-limiting/daily-limits.ts and
// lib/billing/plan-limits.ts, which still give a staff caller at least the
// Pro plan's numeric limits whatever `users.plan` literally says at
// any given moment (e.g. covers the instant before this module's UPDATE has
// run, or a self-hosted deployment with billing off). A higher paid or gifted
// plan is kept.
//
// Policy (see scripts/migrate/versions/2.0.0-to-3.0.0.mjs's header comment
// on users.pre_staff_plan for the schema side of this):
//   - Each staff role has a granted plan: pro, or business for super_admin
//     (the top plan, as Elite was before 4.0). Eligibility is per role: a
//     row whose plan ranks at or below its role's granted plan is eligible
//     (at, so a Pro subscriber promoted to admin still gets pre_staff_plan
//     and is not left on a paid tier nothing pays for after demotion).
//   - Promoted INTO a staff role while on an eligible plan: bumped to the
//     granted plan for real,
//     for free, no Stripe subscription/customer/charge involved. The prior
//     plan is saved in pre_staff_plan, but only the first time (repeated
//     promote/demote cycles, or a change between two staff roles, never
//     clobber the true original value).
//   - Promoted INTO a staff role while already above its granted plan
//     (team or business for an admin): left untouched. They keep what
//     they have; pre_staff_plan stays NULL, since nothing was granted.
//   - Demoted OUT of every staff role back to a regular user: if
//     pre_staff_plan is set (a grant happened), plan is instantly restored
//     to it while a live subscription still pays for it (otherwise 'free';
//     an active gift needs nothing written, see revokeStaffPlan), and
//     pre_staff_plan is cleared -- UNLESS the current plan
//     already ranks higher than pre_staff_plan, meaning a real purchase
//     (e.g. an admin upgrading to team via checkout) moved them past the
//     granted floor while they were still staff. In that case the real,
//     paid plan is kept as-is (only pre_staff_plan is cleared) -- losing
//     staff should never cost someone a subscription they're actively
//     paying for. If pre_staff_plan is NULL (they were already
//     above the grant when promoted, so nothing was ever granted), nothing
//     happens to plan either way. (super_admin's grant is the top plan, so
//     nothing can rank above it and its demotion always takes the restore
//     path.)
//   - A change between two staff roles (e.g. admin -> moderator) never
//     touches plan at all -- the staff/non-staff boundary was never
//     crossed, so there is nothing to grant or revoke. EXCEPT super_admin,
//     which grants business instead of pro (a real tier
//     change even though both ends are "staff") -- see grantedPlanForRole.
//     admin <-> super_admin therefore DOES re-grant, stepping the literal
//     plan column up or down between the two tiers.
//
// Callers: every place app/api/v3/admin/route.ts actually writes
// users.role (the "set_role", "make_admin", and "remove_admin" actions),
// plus instrumentation.ts's boot-time super_admin bootstrap.

import pool from "@/lib/database/db";
import { STAFF_ROLES } from "@/lib/rate-limiting/daily-limits";
import { planRank } from "@/lib/billing/plan-limits";
import { isLiveSubscriptionStatus } from "@/lib/billing/subscription-status";

const GRANTED_PLAN = "pro";
/** super_admin gets the top plan, above the rest of staff (owner decision
 *  2026-12-21: Business, as Elite was before 4.0). */
const SUPER_ADMIN_GRANTED_PLAN = "business";

function grantedPlanForRole(role: string | null | undefined): string {
  return role === "super_admin" ? SUPER_ADMIN_GRANTED_PLAN : GRANTED_PLAN;
}

/** A plan at or below the role's granted plan is taken over by the grant on
 *  promotion; one above it is kept as it is (a real purchase or gift). */
function isGrantEligible(plan: string | null, grantedPlan: string): boolean {
  return planRank(plan || "free") <= planRank(grantedPlan);
}

function isStaffRoleForPlanGrant(role: string | null | undefined): boolean {
  return !!role && (STAFF_ROLES.includes(role) || role === "super_admin");
}

/**
 * The plan a cancelled or lapsed subscription falls back to, as a SQL CASE
 * over `users.role`, plus the role array it needs bound.
 *
 * The cancellation paths (the Stripe webhook's
 * customer.subscription.deleted, POST /api/v3/billing/subscription/cancel,
 * and the POST /api/v3/billing cancel_immediately since removed) each
 * hand-wrote `role IN ('admin', 'moderator', 'support')`. That covered three of the
 * seven roles in STAFF_ROLES, so a billing/security_analyst/content_manager/
 * ops account dropped to free instead of the pro floor its role
 * grants, and super_admin -- whose floor is business -- was in none of
 * the lists at all. Deriving the CASE from the same constants
 * grantStaffPlan uses means the policy cannot drift again when a role is
 * added.
 *
 * `roleParam` is the placeholder the caller binds STAFF_ROLE_FLOOR_ROLES to,
 * e.g. "$2". The plan literals are module constants, never caller input.
 */
export const STAFF_PLAN_FLOOR_ROLES: readonly string[] = STAFF_ROLES;

export function staffPlanFloorCase(roleParam: string): string {
  return (
    `CASE WHEN role = 'super_admin' THEN '${SUPER_ADMIN_GRANTED_PLAN}' ` +
    `WHEN role = ANY(${roleParam}::text[]) THEN '${GRANTED_PLAN}' ` +
    `ELSE 'free' END`
  );
}

/**
 * The same answer as staffPlanFloorCase, for a caller that already holds the
 * role and needs the plan name before it writes.
 */
export function staffPlanFloor(role: string | null | undefined): string {
  if (role === "super_admin") return SUPER_ADMIN_GRANTED_PLAN;
  return role && STAFF_PLAN_FLOOR_ROLES.includes(role) ? GRANTED_PLAN : "free";
}

export async function grantStaffPlan(
  userId: number,
  role: string | null | undefined,
): Promise<void> {
  const result = await pool.query<{
    plan: string | null;
    pre_staff_plan: string | null;
  }>("SELECT plan, pre_staff_plan FROM users WHERE id = $1", [userId]);
  const row = result.rows[0];
  if (!row) return;

  const targetPlan = grantedPlanForRole(role);

  if (row.pre_staff_plan !== null) {
    // Already grant-managed -- either a repeated promote/demote cycle, or a
    // tier change between two staff roles (e.g. admin -> super_admin, see
    // syncPlanForRoleChange). The eligibility check below exists only to
    // protect a genuine purchase made from OUTSIDE staff before ever being
    // promoted; once pre_staff_plan is tracking that true original, `plan`
    // itself is ours to move between tiers freely -- checking eligibility
    // here would wrongly treat the PREVIOUS grant's own tier (e.g.
    // business, from having been super_admin) as an untouchable real
    // purchase and refuse to step it back down.
    await pool.query(
      "UPDATE users SET plan = $1, updated_at = NOW() WHERE id = $2",
      [targetPlan, userId],
    );
    return;
  }

  const currentPlan = row.plan || "free";
  if (!isGrantEligible(currentPlan, targetPlan)) {
    // Already above this role's grant -- they keep it, nothing to grant.
    return;
  }

  // First promotion (or the prior grant cycle was fully reverted, which
  // clears pre_staff_plan back to NULL): remember the real plan so it can
  // be restored later.
  await pool.query(
    "UPDATE users SET plan = $1, pre_staff_plan = $2, updated_at = NOW() WHERE id = $3",
    [targetPlan, currentPlan, userId],
  );
}

async function revokeStaffPlan(
  userId: number,
  role: string | null | undefined,
): Promise<void> {
  const result = await pool.query<{
    plan: string | null;
    pre_staff_plan: string | null;
    stripe_subscription_id: string | null;
    subscription_status: string | null;
  }>(
    `SELECT plan, pre_staff_plan, stripe_subscription_id, subscription_status
       FROM users WHERE id = $1`,
    [userId],
  );
  const row = result.rows[0];
  const preStaffPlan = row?.pre_staff_plan;
  if (!preStaffPlan) return; // never granted -- they were already above the grant

  const currentPlan = row?.plan || "free";
  const grantedPlan = grantedPlanForRole(role);
  if (planRank(currentPlan) > planRank(grantedPlan)) {
    // Compare against the plan THIS role's grant would have set (pro,
    // or business for super_admin), not preStaffPlan: preStaffPlan was
    // at or below the grant that first saved it (only an eligible plan is saved),
    // so comparing against it directly would fire on almost every
    // ordinary demotion, not just a real upgrade. This module only ever sets
    // `plan` to exactly the granted tier, so the current plan ranking ABOVE
    // that can only mean something else (a real purchase/upgrade, e.g.
    // checkout to team) moved them past the grant while they were
    // staff. Don't revert past a purchase they're actively paying for: keep
    // the current plan, just clear the bookkeeping column since there's
    // nothing left to restore.
    await pool.query(
      "UPDATE users SET pre_staff_plan = NULL, updated_at = NOW() WHERE id = $1",
      [userId],
    );
    return;
  }

  // pre_staff_plan is what they had the day they were promoted, and nothing
  // keeps it current. A subscription cancelled while they were staff lands on
  // the staff floor, so it looks like nothing changed, and restoring the saved
  // plan on demotion handed a former staff member a paid tier with nothing
  // paying for it. It is only restored while that subscription is still live.
  //
  // An active gift is not a reason to write it either. A gift never lives in
  // users.plan: every plan read takes the higher of the column and the live
  // gift (resolveEffectivePlan), so 'free' here still leaves a gifted user on
  // the gift. Writing the saved plan instead would outlast the gift, and the
  // paid tier would stay on the row after it expired with nothing behind it.
  const subscriptionLive =
    !!row?.stripe_subscription_id &&
    isLiveSubscriptionStatus(row.subscription_status);
  const restoredPlan = subscriptionLive ? preStaffPlan : "free";

  await pool.query(
    "UPDATE users SET plan = $1, pre_staff_plan = NULL, updated_at = NOW() WHERE id = $2",
    [restoredPlan, userId],
  );
}

/**
 * Keeps pre_staff_plan consistent when an admin manually overrides a
 * CURRENTLY-STAFF user's plan via the separate "update_plan" action
 * (app/api/v3/admin/route.ts), which writes users.plan directly and knows
 * nothing about this module's bookkeeping. Left alone, two bugs follow
 * once the user eventually leaves staff and revokeStaffPlan runs:
 *   - Manual bump ABOVE the grant (e.g. free -> team): treated
 *     like a real purchase, so revokeStaffPlan just clears pre_staff_plan
 *     and keeps the plan -- but pre_staff_plan still held the user's real
 *     original plan (e.g. "free"), permanently discarded, even though the
 *     bump was a manual override, not an actual Stripe purchase.
 *   - Manual drop AT/BELOW the grant (e.g. back to "free" as a
 *     correction): pre_staff_plan still holds the OLD original value, so
 *     revokeStaffPlan later restores that instead of the admin's edit,
 *     silently reverting it.
 *
 * No-ops for a non-staff target (pre_staff_plan has nothing to do there)
 * or a staff target with no grant on record (pre_staff_plan already
 * NULL -- they were above the grant when promoted, nothing was granted,
 * this manual change is exactly as real as any other admin plan edit).
 */
export async function syncPreStaffPlanForManualPlanChange(
  userId: number,
  targetRole: string | null | undefined,
  newPlan: string,
): Promise<void> {
  if (!isStaffRoleForPlanGrant(targetRole)) return;

  const result = await pool.query<{ pre_staff_plan: string | null }>(
    "SELECT pre_staff_plan FROM users WHERE id = $1",
    [userId],
  );
  if (!result.rows[0]?.pre_staff_plan) return;

  if (planRank(newPlan) > planRank(grantedPlanForRole(targetRole))) {
    // Same call revokeStaffPlan already makes for a real Stripe purchase
    // past the grant: nothing left to restore to that beats what they
    // have now.
    await pool.query(
      "UPDATE users SET pre_staff_plan = NULL, updated_at = NOW() WHERE id = $1",
      [userId],
    );
  } else {
    // At or below the grant: this IS the new "true" plan to restore once
    // they leave staff -- same shape grantStaffPlan itself writes on a
    // first promotion. users.plan showing this (rather than
    // pro) while still staff doesn't under-provision them: the
    // dynamic-limits safety net this file's header comment describes
    // still resolves a staff caller to at least Pro's numeric limits
    // regardless of the literal plan column.
    await pool.query(
      "UPDATE users SET pre_staff_plan = $1, updated_at = NOW() WHERE id = $2",
      [newPlan, userId],
    );
  }
}

/**
 * Reacts to a users.role change by granting or revoking the real staff
 * plan floor. No-ops entirely unless the change actually crosses the
 * staff/non-staff boundary, OR crosses the super_admin/other-staff boundary
 * (a real tier change, pro <-> business, even though both
 * ends count as "staff") -- pass the row's role from BEFORE the UPDATE
 * (oldRole) and the role it was just changed to (newRole).
 */
export async function syncPlanForRoleChange(
  userId: number,
  oldRole: string | null | undefined,
  newRole: string | null | undefined,
): Promise<void> {
  const wasStaff = isStaffRoleForPlanGrant(oldRole);
  const isStaff = isStaffRoleForPlanGrant(newRole);
  const tierChanged =
    (oldRole === "super_admin") !== (newRole === "super_admin");
  if (wasStaff === isStaff && !tierChanged) return;

  if (isStaff) {
    await grantStaffPlan(userId, newRole);
  } else {
    await revokeStaffPlan(userId, oldRole);
  }
}

/**
 * Self-healing sweep for staff roles assigned by directly editing
 * users.role in the database -- e.g. hand-run SQL to bootstrap a
 * super_admin on an existing account -- which bypasses the only two code
 * paths that normally call grantStaffPlan (app/api/v3/admin/route.ts's
 * set_role/make_admin, and instrumentation.ts's own super_admin bootstrap
 * above). Without this, that account keeps role='super_admin' but
 * plan='free' forever, since nothing ever ran the grant.
 *
 * Called on every boot (lib/database/boot/backfills.ts, after
 * migratePlanIds). Safe to run repeatedly, and it only ever sets a plan to
 * the role's grant from at or below it, so it can never downgrade or clobber
 * a paid plan.
 *   - pre_staff_plan NULL (never grant-managed) and an eligible plan: a first
 *     grant, which also saves the prior plan.
 *   - pre_staff_plan set (grant-managed) and the plan ranks below the
 *     grant: the grant itself moved up, e.g.
 *     the 4.0 plan-id migration left a super_admin's old Elite grant on
 *     team while super_admin now gets business. Only plan is raised;
 *     pre_staff_plan already holds the true original.
 */
export async function reconcileStaffPlans(appName: string): Promise<number> {
  const result = await pool.query<{
    id: number;
    role: string;
    plan: string | null;
    pre_staff_plan: string | null;
  }>(
    `SELECT id, role, plan, pre_staff_plan FROM users
     WHERE role = ANY($1::text[])`,
    [[...STAFF_ROLES, "super_admin"]],
  );

  let reconciled = 0;
  for (const row of result.rows) {
    const oldPlan = row.plan || "free";
    const newPlan = grantedPlanForRole(row.role);
    const skip =
      row.pre_staff_plan === null
        ? !isGrantEligible(oldPlan, newPlan)
        : planRank(oldPlan) >= planRank(newPlan);
    if (skip) continue;
    // Guarded on the row as read, so a purchase or role change landing in
    // between is never overwritten. COALESCE: pre_staff_plan is only written
    // on a first grant.
    const updated = await pool.query(
      `UPDATE users
          SET plan = $1, pre_staff_plan = COALESCE(pre_staff_plan, $2), updated_at = NOW()
        WHERE id = $3 AND role = $4
          AND plan IS NOT DISTINCT FROM $5
          AND pre_staff_plan IS NOT DISTINCT FROM $6`,
      [newPlan, oldPlan, row.id, row.role, row.plan, row.pre_staff_plan],
    );
    if (!updated.rowCount) continue;
    console.log(
      `[${appName}] Staff plan floor: user ${row.id} (${row.role}) ${oldPlan} -> ${newPlan}`,
    );
    reconciled++;
  }
  return reconciled;
}
