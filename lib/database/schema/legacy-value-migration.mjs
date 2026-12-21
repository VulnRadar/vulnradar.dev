/**
 * Stored values a 4.0 CHECK rule does not allow, moved to the value that
 * replaced them, so no row is left that the app can no longer UPDATE.
 *
 * The rules are added NOT VALID (04-constraints.mjs): old rows are not
 * re-checked, but every UPDATE to one is, and fails. Checked against a
 * production copy on 2026-12-21, one value was left:
 *
 *   domains.status 'failed' -> 'pending' if it was never verified
 *                               (verified_at IS NULL), else 'reverify_failed'
 *     Before 5c9142da (Sep 2026) "Verify now" wrote 'failed' on a failed
 *     check, which domains_status_check never allowed. Neither value it
 *     moves to is 'verified', so the row grants no active probes and no
 *     owner tools until the domain passes a check again.
 *
 * Each rule is data: the old value, and the column whose being NULL picks
 * which new value it gets. The SQL the migration
 * (scripts/migrate/versions/2.0.0-to-3.0.0.mjs) and the boot backfill
 * (lib/database/boot/backfills.ts) run is derived from it, and so is the row
 * transform the database clone (scripts/create-fresh-db/copy-table-data.mjs)
 * applies before inserting into a 4.0 schema. Idempotent.
 */
export const LEGACY_VALUE_RULES = Object.freeze([
  {
    table: "domains",
    column: "status",
    from: "failed",
    decidedBy: "verified_at",
    whenNull: "pending",
    otherwise: "reverify_failed",
  },
]);

export const LEGACY_VALUE_MIGRATION_STATEMENTS = Object.freeze(
  LEGACY_VALUE_RULES.map(
    (rule) => `UPDATE ${rule.table}
      SET ${rule.column} = CASE WHEN ${rule.decidedBy} IS NULL THEN '${rule.whenNull}' ELSE '${rule.otherwise}' END
    WHERE ${rule.column} = '${rule.from}'`,
  ),
);

/**
 * The statements above, applied to one row in memory. Changes `row` in place
 * and returns the names of the columns it changed.
 *
 * @param {string} table
 * @param {Record<string, unknown>} row
 * @returns {string[]}
 */
export function remapLegacyValuesInRow(table, row) {
  const changed = [];
  for (const rule of LEGACY_VALUE_RULES) {
    if (rule.table !== table || row[rule.column] !== rule.from) continue;
    row[rule.column] =
      row[rule.decidedBy] == null ? rule.whenNull : rule.otherwise;
    changed.push(rule.column);
  }
  return changed;
}
