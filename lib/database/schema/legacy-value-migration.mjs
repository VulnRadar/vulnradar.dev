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
 * Both the migration (scripts/migrate/versions/2.0.0-to-3.0.0.mjs) and the
 * boot backfill (lib/database/boot/backfills.ts) run these. Idempotent.
 */
export const LEGACY_VALUE_MIGRATION_STATEMENTS = Object.freeze([
  `UPDATE domains
      SET status = CASE WHEN verified_at IS NULL THEN 'pending' ELSE 'reverify_failed' END
    WHERE status = 'failed'`,
]);
