/**
 * The database backup every update starts with.
 *
 * The migrator takes one only when the schema version changes, and most
 * releases change the schema at the next boot instead, so an update through
 * the admin updater, a new Docker image or a git pull could reach those
 * statements with no backup at all. Two callers close that: the updater, just
 * before it copies the release over the install, and the first boot of a new
 * version, just before the boot schema.
 */

import type { Pool } from "pg";
import { appendLog, createJob, getJob } from "./job-store";
import { newestBackupMtimeMs } from "./newest-backup";
import { runBackupJob, type BackupRunResult } from "./run-backup";

/**
 * A backup this fresh covers the boot too. Without it an update through the
 * admin updater would dump twice, and a boot that keeps crashing after the
 * backup would dump again on every restart until the disk is full.
 * shortcut: that crash loop still takes one an hour, kept for
 * BACKUP_RETENTION_DAYS; record which version a backup was for if it matters.
 */
const RECENT_BACKUP_MS = 60 * 60 * 1000;

/** The way past a backup that cannot be taken; never a default. */
export function updateBackupSkipped(): boolean {
  return process.env.SKIP_UPDATE_BACKUP === "true";
}

/** Take the backup now, through the same runner as the Backup button. */
export async function backUpBeforeUpdate(): Promise<BackupRunResult> {
  const job = createJob(null);
  if (!job) {
    return {
      ok: false,
      error: "another backup is still running, try again when it is done",
    };
  }
  appendLog(job.id, "Backup before an update.\n");
  const result = await runBackupJob(job.id, process.cwd(), "update");
  if (result.ok) return result;
  // The script's own last line says why ("No space left on device"); the exit
  // code alone tells an operator nothing.
  const why = getJob(job.id)?.log.join("").trim().split("\n").at(-1)?.trim();
  return { ok: false, error: why || result.error };
}

/**
 * Whether this boot is the first of a new version on a database that already
 * holds data. vulnradar_schema_meta.app_version is not rewritten by a boot, so
 * the last boot.started row is what says which version ran before, exactly as
 * recordBoot reads it (lib/database/boot/safety-nets.ts). A query that fails
 * is an older schema, which is an update too.
 */
async function isFirstBootOfVersion(
  pool: Pool,
  appVersion: string,
): Promise<boolean> {
  const users = await pool.query<{ found: boolean }>(
    `SELECT to_regclass('public.users') IS NOT NULL AS found`,
  );
  if (!users.rows[0]?.found) return false;
  const hasData = await pool.query<{ found: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM users) AS found`,
  );
  if (!hasData.rows[0]?.found) return false;
  const previous = await pool
    .query<{ version: string | null }>(
      `SELECT metadata ->> 'appVersion' AS version FROM admin_audit_log
        WHERE action = 'boot.started' ORDER BY id DESC LIMIT 1`,
    )
    .then((r) => r.rows[0]?.version)
    .catch(() => undefined);
  return previous !== appVersion;
}

/**
 * The boot half. What runs next can drop columns, so a backup that fails stops
 * the boot, as it has always stopped the migrator.
 */
export async function requireUpdateBackup(
  pool: Pool,
  { appName, appVersion }: { appName: string; appVersion: string },
): Promise<void> {
  if (!(await isFirstBootOfVersion(pool, appVersion))) return;
  if (updateBackupSkipped()) {
    console.log(
      `[${appName}] SKIP_UPDATE_BACKUP is set: starting v${appVersion} without a backup first.`,
    );
    return;
  }
  const newest = await newestBackupMtimeMs();
  if (newest !== null && Date.now() - newest < RECENT_BACKUP_MS) {
    console.log(
      `[${appName}] First start of v${appVersion}: the last backup is less than an hour old, not taking another.`,
    );
    return;
  }
  console.log(
    `[${appName}] First start of v${appVersion}: backing up the database before anything changes. A large database takes a few minutes.`,
  );
  const result = await backUpBeforeUpdate();
  if (result.ok) {
    console.log(`[${appName}] Backup done.`);
    return;
  }
  console.error(
    `[${appName}] The database backup before starting v${appVersion} failed, so nothing was changed: ${result.error}\nFix the cause (free disk space, or make BACKUP_DIR writable) and start again, or go back to the version you ran before. If you already have a backup, SKIP_UPDATE_BACKUP=true starts without one.`,
  );
  const { sendAdminAlert } = await import("@/lib/admin/alert-webhook");
  await sendAdminAlert({
    event: "boot_update_backup_failed",
    severity: "critical",
    message: `${appName} did not start v${appVersion}: the database backup it takes first failed. Nothing was changed.`,
  });
  process.exit(1);
}
