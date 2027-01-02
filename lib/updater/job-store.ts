/**
 * In-memory job registry for the self-update flow, polled by the admin
 * UI via GET /api/v3/admin/updater/apply?jobId=...
 *
 * In-memory (not DB-backed) is a deliberate choice, not a shortcut: the
 * job IS "rewrite the files of, and rebuild, this exact running Node
 * process" -- it can only ever be observed by the process that ran it.
 * A restart (which is the expected last step of an update, see
 * lib/updater/apply.ts) legitimately ends the job's visibility, so
 * persisting it across restarts would be misleading rather than useful.
 * Closest existing precedent in this codebase is the scan-jobs in-memory
 * cancellation registry (lib/scanner/scan-jobs.ts) paired with a durable
 * DB row for the parts that make sense to keep -- updater jobs have no
 * durable part worth keeping.
 *
 * The bookkeeping (single flight, capped log, capped history) is the shared
 * registry in lib/jobs/job-registry.ts.
 */

import { createJobRegistry } from "@/lib/jobs/job-registry";

export type UpdaterJobStatus =
  | "pending"
  | "downloading"
  | "verifying"
  | "extracting"
  | "installing"
  | "building"
  | "migrating"
  | "switching"
  | "completed"
  | "failed";

export type UpdaterStepStatus =
  "pending" | "running" | "done" | "failed" | "skipped";

/** "unsigned": installed without cosign, on VULNRADAR_UPDATER_ALLOW_UNSIGNED. */
export type CosignResult = "verified" | "unsigned" | "failed";

export interface UpdaterJobStep {
  name: string;
  status: UpdaterStepStatus;
  detail?: string;
}

export interface UpdaterJob {
  id: string;
  targetVersion: string;
  status: UpdaterJobStatus;
  steps: UpdaterJobStep[];
  log: string[];
  error: string | null;
  cosignVerified: CosignResult | null;
  startedAt: string;
  finishedAt: string | null;
  startedByUserId: number;
}

const registry = createJobRegistry<UpdaterJob>("vulnradar.updater.jobs", {
  maxLogLines: 4000,
  maxCompletedJobs: 20,
  finishedStatuses: ["completed", "failed"],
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
 * one is already active. This is the real, race-proof gate that prevents
 * two `runUpdateJob` calls from ever running concurrently against the same
 * app directory; the route's own `getActiveJobId()` check earlier is only a
 * fast path that skips the rate limit, body parse and password re-auth when
 * a job is already obviously running.
 */
export function createJob(
  targetVersion: string,
  startedByUserId: number,
): UpdaterJob | null {
  return registry.create({
    targetVersion,
    status: "pending",
    steps: [],
    cosignVerified: null,
    startedByUserId,
  });
}

export function getJob(id: string): UpdaterJob | undefined {
  return registry.get(id);
}

export function appendLog(id: string, line: string): void {
  registry.appendLog(id, line);
}

export function setStatus(id: string, status: UpdaterJobStatus): void {
  const job = registry.get(id);
  if (!job) return;
  job.status = status;
}

/** Upserts a step by name: marks it running/done/failed/skipped, appending if new. */
export function setStep(
  id: string,
  name: string,
  status: UpdaterStepStatus,
  detail?: string,
): void {
  const job = registry.get(id);
  if (!job) return;
  const existing = job.steps.find((s) => s.name === name);
  if (existing) {
    existing.status = status;
    if (detail !== undefined) existing.detail = detail;
  } else {
    job.steps.push({ name, status, detail });
  }
}

export function setCosignResult(id: string, result: CosignResult): void {
  const job = registry.get(id);
  if (!job) return;
  job.cosignVerified = result;
}

export function finishJob(
  id: string,
  status: "completed" | "failed",
  error?: string,
): void {
  registry.finish(id, status, error);
}
