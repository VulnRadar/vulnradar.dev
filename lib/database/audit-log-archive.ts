/**
 * Archive-before-purge for admin_audit_log (AUDIT-010, admin-feature-gap):
 * the periodic cleanup pass (lib/database/cleanup.ts) permanently deletes
 * admin_audit_log rows older than CLEANUP_ADMIN_AUDIT_LOG_RETENTION_DAYS
 * (365-day shipped default) with no durable copy kept anywhere -- the
 * platform's own compliance record of admin actions disappeared forever
 * the moment retention expired. This module adds a JSONB-blob archive
 * table plus a helper that deletes the expired rows and archives them in
 * ONE statement, so a purge can never run without its rows landing in the
 * archive, and a failure takes back both together.
 *
 * Table creation follows instrumentation.ts's CREATE TABLE IF NOT EXISTS
 * pattern but lives in this file rather than inline in instrumentation.ts;
 * instrumentation.ts calls ensureAuditLogArchiveTable(pool) once at boot,
 * and scripts/_lib/_lib.schema-parity.mjs parses the DDL below out of here
 * as part of the canonical schema, so the table is covered by the
 * boot/migration parity guard like any inline CREATE TABLE.
 */
import type { Pool, PoolClient } from "pg";
import { KNOWN_AUDIT_ACTIONS } from "@/lib/admin/audit-actions";
import { PLATFORM_AUDIT_EVENTS, getAuditEventDef } from "@/lib/audit/registry";

/**
 * Idempotent CREATE TABLE IF NOT EXISTS for the archive table. Called once
 * per boot from instrumentation.ts's STAFF INVITES + ADMIN AUDIT LOG
 * ARCHIVE block, and from nowhere else: it used to also run on every cleanup
 * pass, which put DDL inside the nightly cleanup's long transaction
 * (AUDIT-013 schema-02).
 */
export async function ensureAuditLogArchiveTable(
  executor: Pool | PoolClient,
): Promise<void> {
  await executor.query(`
    CREATE TABLE IF NOT EXISTS admin_audit_log_archive (
      id SERIAL PRIMARY KEY,
      purged_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      retention_days INTEGER,
      row_count INTEGER NOT NULL,
      rows JSONB NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_admin_audit_log_archive_purged_at
      ON admin_audit_log_archive(purged_at DESC);
  `);
}

/**
 * The names whose rows are never archived: every name the registry marks
 * `archive: false`, which is the system, user and integration events (a
 * user's own team changes and authenticated scans included). Everything else
 * is a staff action on an account, and that set is the one the privacy policy
 * promises a permanent archive for (owner decision D4). Listed by the names
 * that are NOT archived, so a row under a name nothing registered, or one
 * written by an older image, falls into the archived class: the conservative
 * side of a promise.
 */
export const UNARCHIVED_AUDIT_EVENTS: readonly string[] = [
  ...Object.keys(PLATFORM_AUDIT_EVENTS),
  ...Object.keys(KNOWN_AUDIT_ACTIONS),
].filter((name) => getAuditEventDef(name)?.archive === false);

/** Rows one archive or prune statement moves, so no pass holds the log in memory. */
export const AUDIT_RETENTION_BATCH_SIZE = 5000;

/**
 * Delete every staff-action row older than `retentionDays` and write them to
 * admin_audit_log_archive, one JSONB-array batch of at most
 * AUDIT_RETENTION_BATCH_SIZE rows per statement, until a batch comes back
 * short. This was one unbounded statement, which put a year of expired rows
 * into a single JSONB cell and the cleanup process's memory at once.
 *
 * Each batch is built from the DELETE's own RETURNING rather than from a
 * SELECT before it. With a SELECT, two overlapping passes (the timer and the
 * admin's on-demand run) both read the same expired rows and both archived
 * them, and the archive is what a compliance count gets taken from. A row can
 * only be returned by the DELETE that actually removed it, so a second pass
 * waits on the first one's row locks, finds nothing left, and writes no batch.
 * HAVING is what keeps an empty purge from leaving an empty batch behind.
 *
 * Returns the number of rows purged and archived.
 *
 * The parameter is not called `executor` on purpose. db:create reads every
 * `executor.query` in this file as schema DDL (moduleStepStatements in
 * scripts/_lib/_lib.schema-parity.mjs), so that name would run this purge
 * during a clone, with no parameter to bind.
 */
export async function purgeExpiredAdminAuditLog(
  db: Pool | PoolClient,
  retentionDays: number,
): Promise<number> {
  let total = 0;
  for (;;) {
    const { rows } = await db.query<{ row_count: number }>(
      `WITH purged AS (
         DELETE FROM admin_audit_log
         WHERE id IN (
           SELECT id FROM admin_audit_log
           WHERE created_at < NOW() - ($1::int * INTERVAL '1 day')
             AND NOT (action = ANY($2::text[]))
           ORDER BY id
           LIMIT $3
         )
         RETURNING *
       )
       INSERT INTO admin_audit_log_archive (retention_days, row_count, rows)
       SELECT $1::int, count(*), jsonb_agg(purged ORDER BY purged.id)
       FROM purged
       HAVING count(*) > 0
       RETURNING row_count`,
      [retentionDays, UNARCHIVED_AUDIT_EVENTS, AUDIT_RETENTION_BATCH_SIZE],
    );
    const moved = rows[0]?.row_count ?? 0;
    total += moved;
    if (moved < AUDIT_RETENTION_BATCH_SIZE) return total;
  }
}

/**
 * Delete the system, user and integration events past their window, never
 * archived: `info` rows after `infoDays`, `warning` and `critical` rows after
 * `elevatedDays` (owner decision D4: 90 and 365 by default). In batches of
 * AUDIT_RETENTION_BATCH_SIZE by ctid, until a batch comes back short or
 * `budgetMs` has passed; what is left is the next pass's. The newest
 * boot.started row is never deleted, because the next boot reads the version
 * it started on from that row to tell whether the version changed. A ctid read and used
 * inside one statement cannot point at another row: the snapshot that read it
 * keeps the old version from being vacuumed, and a row updated in between is
 * re-checked against the new version's ctid and skipped.
 *
 * Returns the number of rows deleted.
 */
export async function pruneExpiredAuditEvents(
  db: Pool | PoolClient,
  infoDays: number,
  elevatedDays: number,
  budgetMs = 20_000,
): Promise<number> {
  const deadline = Date.now() + budgetMs;
  let total = 0;
  do {
    const res = await db.query(
      `DELETE FROM admin_audit_log
       WHERE ctid = ANY(ARRAY(
         SELECT ctid FROM admin_audit_log
         WHERE action = ANY($1::text[])
           AND created_at < NOW() - (
             CASE WHEN severity = 'info' THEN $2::int ELSE $3::int END
             * INTERVAL '1 day'
           )
           AND id IS DISTINCT FROM (
             SELECT MAX(id) FROM admin_audit_log WHERE action = 'boot.started'
           )
         LIMIT $4
       ))`,
      [
        UNARCHIVED_AUDIT_EVENTS,
        infoDays,
        elevatedDays,
        AUDIT_RETENTION_BATCH_SIZE,
      ],
    );
    const deleted = res.rowCount ?? 0;
    total += deleted;
    if (deleted < AUDIT_RETENTION_BATCH_SIZE) break;
  } while (Date.now() < deadline);
  return total;
}
