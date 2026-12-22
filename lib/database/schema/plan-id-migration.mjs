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
 * The mapping and the columns it applies to are data, and three things are
 * derived from them: the SQL statements the migration
 * (scripts/migrate/versions/2.0.0-to-3.0.0.mjs) and the boot backfill
 * (lib/database/boot/backfills.ts) run, and the row transform the database
 * clone (scripts/create-fresh-db/copy-table-data.mjs) applies before it
 * inserts a row into a 4.0 schema, whose plan CHECKs refuse the old ids. A
 * database gets the same answer whichever way it reaches 4.0.
 *
 * The boot path replaces the plan CHECK constraints first (04-constraints.mjs,
 * NOT VALID), so the new ids are accepted and the old rows are not re-checked.
 * Idempotent: once no row holds an old id, a second run changes nothing.
 *
 * Stripe is not touched. A subscription bought before 4.0 keeps billing its
 * old price until it ends, and the webhook maps that price's
 * "core_supporter_monthly" through normalizePlanId in lib/billing/catalog.ts.
 */

/** Old plan id -> the 4.0 plan that replaced it. */
export const PLAN_ID_MAP = Object.freeze({
  core_supporter: "pro",
  pro_supporter: "pro",
  elite_supporter: "team",
});

/** Every column that stores one plan id. */
export const PLAN_ID_COLUMNS = Object.freeze([
  { table: "users", column: "plan" },
  { table: "users", column: "pre_staff_plan" },
  { table: "gifted_subscriptions", column: "plan" },
  { table: "billing_events", column: "plan" },
  { table: "referrals", column: "plan" },
  { table: "trial_claims", column: "plan" },
]);

/**
 * Every jsonb column keyed by plan id, each bucket { subscribers, mrrCents }.
 * Two old ids that now share a plan are summed into one bucket.
 */
export const PLAN_BUCKET_COLUMNS = Object.freeze([
  { table: "mrr_snapshots", column: "by_plan" },
]);

const OLD_IDS = Object.keys(PLAN_ID_MAP);
const OLD_ID_LIST = OLD_IDS.map((id) => `'${id}'`).join(", ");

/** @param {string} column */
const mapped = (column) =>
  `CASE ${column} ${Object.entries(PLAN_ID_MAP)
    .map(([from, to]) => `WHEN '${from}' THEN '${to}'`)
    .join(" ")} END`;

/**
 * One statement per column, so a caller can count what each changed. The
 * snapshot statement merges the per-plan buckets two old ids now share.
 */
export const PLAN_ID_MIGRATION_STATEMENTS = Object.freeze([
  ...PLAN_ID_COLUMNS.map(
    ({ table, column }) =>
      `UPDATE ${table} SET ${column} = ${mapped(column)} WHERE ${column} IN (${OLD_ID_LIST})`,
  ),
  ...PLAN_BUCKET_COLUMNS.map(
    ({ table, column }) => `UPDATE ${table} s SET ${column} = (
     SELECT COALESCE(jsonb_object_agg(k, v), '{}'::jsonb) FROM (
       SELECT CASE WHEN e.key IN (${OLD_ID_LIST}) THEN ${mapped("e.key")} ELSE e.key END AS k,
              jsonb_build_object(
                'subscribers', SUM(COALESCE((e.value->>'subscribers')::int, 0)),
                'mrrCents', SUM(COALESCE((e.value->>'mrrCents')::int, 0))
              ) AS v
         FROM jsonb_each(s.${column}) e
        GROUP BY 1
     ) merged
   )
   WHERE s.${column} ?| ARRAY[${OLD_ID_LIST}]`,
  ),
]);

/** A bucket's count as the SQL reads it: missing or null is 0. */
const count = (bucket, key) => Number(bucket?.[key] ?? 0);

/**
 * The statements above, applied to one row in memory, for a copy that inserts
 * rows rather than updating them. Changes `row` in place and returns the names
 * of the columns it changed. A jsonb value may be the text Postgres stored or
 * a parsed object; a changed one is written back as JSON text.
 *
 * @param {string} table
 * @param {Record<string, unknown>} row
 * @returns {string[]}
 */
export function remapPlanIdsInRow(table, row) {
  const changed = [];
  for (const { column } of PLAN_ID_COLUMNS.filter((c) => c.table === table)) {
    const from = row[column];
    if (typeof from === "string" && Object.hasOwn(PLAN_ID_MAP, from)) {
      row[column] = PLAN_ID_MAP[from];
      changed.push(column);
    }
  }
  for (const { column } of PLAN_BUCKET_COLUMNS.filter(
    (c) => c.table === table,
  )) {
    const raw = row[column];
    const doc = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!doc || typeof doc !== "object" || Array.isArray(doc)) continue;
    if (!OLD_IDS.some((id) => Object.hasOwn(doc, id))) continue;
    /** @type {Record<string, { subscribers: number, mrrCents: number }>} */
    const merged = {};
    for (const [key, bucket] of Object.entries(doc)) {
      const plan = Object.hasOwn(PLAN_ID_MAP, key) ? PLAN_ID_MAP[key] : key;
      const into = (merged[plan] ??= { subscribers: 0, mrrCents: 0 });
      into.subscribers += count(bucket, "subscribers");
      into.mrrCents += count(bucket, "mrrCents");
    }
    row[column] = JSON.stringify(merged);
    changed.push(column);
  }
  return changed;
}
