/**
 * Spawns scripts/backup-db.mjs as a real child process and wires its
 * stdout/stderr into the job-store's log tail -- the same
 * spawn-and-observe shape lib/updater/apply.ts uses against
 * lib/updater/job-store.ts, kept as its own small file (rather than
 * inlined in the route) so the route handler stays thin.
 *
 * Invoked exactly as `npm run db:backup` runs it --
 * `node scripts/backup-db.mjs`, with one flag for an update -- because the script
 * is a standalone CLI entrypoint (its own argv parsing, its own
 * `process.exit` on failure) that reads BACKUP_DIR,
 * BACKUP_RETENTION_DAYS, BACKUP_ENCRYPTION_KEY, and
 * BACKUP_OFFSITE_UPLOAD_URL from process.env exactly like it does when
 * run from a shell or cron. Never built as a shell string -- argv array,
 * `shell: false` -- same defense-in-depth stance as lib/updater/exec.ts.
 */

import { spawn } from "node:child_process";
import { join } from "node:path";
import { appendLog, finishJob } from "./job-store";

// pg_dump against a large production database can legitimately run for a
// while; this is a backstop against a hung/wedged process leaving the
// job (and the single-flight active-job slot) stuck "running" forever,
// not a tuned expectation of how long a normal backup takes.
const BACKUP_TIMEOUT_MS = 30 * 60 * 1000;

/**
 * Resolved outcome of one backup run.
 *
 * This used to be `Promise<void>`, which made every failure invisible to the
 * caller: the scheduled worker awaited it and unconditionally reported a clean
 * pass to the failure escalator, so a pg_dump that failed every single night
 * never fired the admin alert built for exactly that case. The status is now
 * part of the return value, and both failure paths also console.error so
 * lib/database/error-log-capture.ts records them in system_error_logs (the
 * in-memory job store is capped at 20 jobs and wiped on every restart, so it
 * cannot be the only record of a failure).
 */
export interface BackupRunResult {
  ok: boolean;
  error?: string;
  /** The local backup worked but an enabled off-site target did not get it. */
  offsiteFailed?: boolean;
}

/** Who asked: the admin panel, the scheduled worker, or an update. */
export type BackupTrigger = "manual" | "scheduled" | "update";

/**
 * Copy the backup that just finished to every enabled off-site target. Loaded
 * lazily, like the audit writer below: the targets live in the database, and a
 * local backup must still finish when the database cannot be read. Never
 * rejects; anything that goes wrong is an off-site failure, not a lost run.
 */
async function copyOffsite(jobId: string): Promise<boolean> {
  try {
    const { uploadNewestBackup } =
      await import("./targets/upload-after-backup");
    const result = await uploadNewestBackup((line) =>
      appendLog(jobId, `${line}\n`),
    );
    return result.failed > 0 || result.skipped !== undefined;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    appendLog(jobId, `Off-site copy failed: ${message}\n`);
    console.error("[backup] Off-site copy failed:", message);
    return true;
  }
}

/**
 * The outcome as an audit row: the job store forgets it on restart and after
 * twenty jobs, and a scheduled run had no row at all. Imported when a run
 * settles, so loading this module does not load the database pool.
 */
function recordOutcome(
  jobId: string,
  trigger: BackupTrigger,
  startedAt: number,
  result: BackupRunResult,
): void {
  void import("@/lib/audit/record")
    .then((audit) =>
      result.ok
        ? audit.emitAuditEvent({
            event: "backup.completed",
            actorLabel: "backup",
            targetRef: jobId,
            metadata: { jobId, trigger, durationMs: Date.now() - startedAt },
          })
        : audit.emitAuditEvent({
            event: "backup.failed",
            actorLabel: "backup",
            targetRef: jobId,
            metadata: { jobId, trigger, error: result.error ?? "" },
          }),
    )
    .catch(() => {});
}

export function runBackupJob(
  jobId: string,
  appRoot: string = process.cwd(),
  trigger: BackupTrigger = "manual",
): Promise<BackupRunResult> {
  const startedAt = Date.now();
  const run = new Promise<BackupRunResult>((resolveJob) => {
    let child: ReturnType<typeof spawn>;
    try {
      const scriptPath = join(appRoot, "scripts", "backup-db.mjs");
      // An update needs the local file. An expired upload address must not
      // keep a new version from starting.
      const args = trigger === "update" ? ["--upload-may-fail"] : [];
      child = spawn(process.execPath, [scriptPath, ...args], {
        cwd: appRoot,
        env: process.env,
        shell: false,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      // spawn reports almost every failure through the child's 'error' event,
      // but it throws synchronously for a bad argument or an unreachable cwd,
      // before any of the handlers below exist. A throw inside a Promise
      // executor rejects the promise, so finishJob was never reached and the
      // job-store's single-flight slot stayed reserved for the life of the
      // process: every later backup, scheduled or admin-triggered, was refused
      // as "one is already running", and the scheduled worker reported each of
      // those refusals to the failure escalator as a healthy pass. Backups
      // stopped, and nothing said so.
      const message = err instanceof Error ? err.message : String(err);
      appendLog(jobId, `Failed to start backup process: ${message}`);
      finishJob(jobId, "failed", message);
      console.error("[backup] Failed to start backup process:", message);
      resolveJob({ ok: false, error: message });
      return;
    }

    let settled = false;
    const killTimer = setTimeout(() => {
      try {
        child.kill("SIGTERM");
      } catch {
        /* already gone */
      }
    }, BACKUP_TIMEOUT_MS);
    killTimer.unref();

    child.stdout?.on("data", (chunk: Buffer) => {
      appendLog(jobId, chunk.toString("utf8"));
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      appendLog(jobId, chunk.toString("utf8"));
    });

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      appendLog(jobId, `Failed to start backup process: ${err.message}`);
      finishJob(jobId, "failed", err.message);
      console.error("[backup] Failed to start backup process:", err.message);
      resolveJob({ ok: false, error: err.message });
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      if (code === 0) {
        // The job stays running until the off-site copies are done, so the
        // single-flight slot keeps a second backup from starting under them.
        // An update waits for the local file only: a slow upload must not
        // hold up the first start of a new version.
        if (trigger === "update") resolveJob({ ok: true });
        void copyOffsite(jobId).then((offsiteFailed) => {
          finishJob(jobId, "success");
          resolveJob(
            offsiteFailed ? { ok: true, offsiteFailed } : { ok: true },
          );
        });
        return;
      }
      const error = `Backup script exited with code ${code}`;
      finishJob(jobId, "failed", error);
      console.error(`[backup] ${error}`);
      resolveJob({ ok: false, error });
    });
  });
  // Every settle point resolves exactly once, so this writes one row a run.
  return run.then((result) => {
    recordOutcome(jobId, trigger, startedAt, result);
    return result;
  });
}
