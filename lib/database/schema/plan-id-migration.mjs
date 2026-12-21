/**
 * The 4.0 plans replaced the pre-4.0 plan ids (owner pricing spec,
 * 2026-12-20). Every stored plan id moves to the plan that replaced it, so
 * nobody loses anything:
 *
 *   core_supporter  -> pro   (Pro has more of everything Core had)
 *   pro_supporter   -> pro
 *   elite_supporter -> team
 *
 * Where a new plan has less of something than the old one did (Pro has no
 * teams; Team has fewer webhooks, schedules and browser minutes than Elite),
 * the account keeps the old amount until BILLING_PLAN_CHANGES_EFFECTIVE_DATE:
 * see lib/billing/plan-transition.ts.
 *
 * Both the migration (scripts/migrate/versions/2.0.0-to-3.0.0.mjs) and the
 * boot backfill (lib/database/boot/backfills.ts) run these, so a database gets
 * them whichever way it reaches 4.0. The boot path replaces the plan CHECK
 * constraints first (04-constraints.mjs, NOT VALID), so the new ids are
 * accepted and the old rows are not re-checked. Idempotent: once no row holds
 * an old id, a second run changes nothing.
 *
 * Stripe is not touched. A subscription bought before 4.0 keeps billing its
 * old price until it ends, and the webhook maps that price's
 * "core_supporter_monthly" through normalizePlanId in lib/billing/catalog.ts.
 */

const OLD_IDS = "('core_supporter', 'pro_supporter', 'elite_supporter')";

/** @param {string} column */
const mapped = (column) =>
  `CASE ${column} WHEN 'elite_supporter' THEN 'team' ELSE 'pro' END`;

/** @param {string} table @param {string} column */
const remap = (table, column) =>
  `UPDATE ${table} SET ${column} = ${mapped(column)} WHERE ${column} IN ${OLD_IDS}`;

/**
 * One statement per column, so a caller can count what each changed. The
 * snapshot statement merges the per-plan buckets two old ids now share.
 */
export const PLAN_ID_MIGRATION_STATEMENTS = Object.freeze([
  remap("users", "plan"),
  remap("users", "pre_staff_plan"),
  remap("gifted_subscriptions", "plan"),
  remap("billing_events", "plan"),
  remap("referrals", "plan"),
  remap("trial_claims", "plan"),
  `UPDATE mrr_snapshots s SET by_plan = (
     SELECT COALESCE(jsonb_object_agg(k, v), '{}'::jsonb) FROM (
       SELECT CASE WHEN e.key IN ${OLD_IDS} THEN ${mapped("e.key")} ELSE e.key END AS k,
              jsonb_build_object(
                'subscribers', SUM(COALESCE((e.value->>'subscribers')::int, 0)),
                'mrrCents', SUM(COALESCE((e.value->>'mrrCents')::int, 0))
              ) AS v
         FROM jsonb_each(s.by_plan) e
        GROUP BY 1
     ) merged
   )
   WHERE s.by_plan ?| ARRAY['core_supporter', 'pro_supporter', 'elite_supporter']`,
]);
