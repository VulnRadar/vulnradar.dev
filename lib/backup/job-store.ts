/**
 * In-memory job registry for the admin-triggered database backup flow,
 * polled by the admin UI via GET /api/v3/admin/backup.
 *
 * Same shape and same rationale as lib/updater/job-store.ts: in-memory
 * (not DB-backed) is deliberate, not a shortcut. The job IS "run
 * scripts/backup-db.mjs as a child process of this exact running Node
 * process" -- it can only ever be observed by the process that spawned
 * it, so a restart legitimately ends the job's visibility. Unlike the
 * updater, a lost job here has no lasting consequence: the durable part
 * (the actual backup file on disk) survives the restart fine and is
 * discoverable independently -- see listBackupFiles in
 * app/api/v3/admin/backup/route.ts.
 *
 * The bookkeeping (single flight, capped log, capped history) is the shared
 * registry in lib/jobs/job-registry.ts.
 */

import { createJobRegistry } from "@/lib/jobs/job-registry";

export type BackupJobStatus = "running" | "success" | "failed";

export interface BackupJob {
  id: string;
  status: BackupJobStatus;
  log: string[];
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
  /** null for a backup started by the periodic scheduler
   *  (lib/backup/scheduled-backup-worker.ts) rather than an admin clicking
   *  the button. */
  startedByUserId: number | null;
}

const registry = createJobRegistry<BackupJob>("vulnradar.backup.jobs", {
  maxLogLines: 2000,
  maxCompletedJobs: 20,
  finishedStatuses: ["success", "failed"],
});

export function getActiveJobId(): string | null {
  return registry.getActiveJobId();
}

/** Test-only: clears all jobs and the active-job pointer between tests.
 *  No application code path calls this. */
export function __resetForTests(): void {
  registry.reset();
}

/**
 * Creates and reserves the active job slot, or refuses (returns null) if
 * one is already active, so two concurrent POST /api/v3/admin/backup
 * requests can't both reserve the slot and both end up spawning a pg_dump
 * against the same database.
 */
export function createJob(startedByUserId: number | null): BackupJob | null {
  return registry.create({ status: "running", startedByUserId });
}

export function getJob(id: string): BackupJob | undefined {
  return registry.get(id);
}

/** Most recently started job, active or finished -- used by GET to report
 *  "the latest backup's status" without the caller needing to know a
 *  job id. */
export function getLatestJob(): BackupJob | undefined {
  return registry.latest();
}

export function appendLog(id: string, line: string): void {
  registry.appendLog(id, line);
}

export function finishJob(
  id: string,
  status: "success" | "failed",
  error?: string,
): void {
  registry.finish(id, status, error);
}
