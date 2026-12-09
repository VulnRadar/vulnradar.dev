import { NextResponse } from "next/server";
import {
  appendLog,
  createJob,
  finishJob,
  getActiveJobId,
} from "@/lib/backup/job-store";
import { uploadNewestBackup } from "@/lib/backup/targets/upload-after-backup";
import { listEnabledTargets } from "@/lib/backup/targets/store";
import { backupTargetGate, badRequest } from "@/lib/backup/targets/admin-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST: send the newest local backup to every enabled target now.
 *
 * Runs as a backup job, so it holds the same single-flight slot a backup
 * does (a backup being written is never sent half-finished) and its progress
 * shows in the backup panel's job log like any other run.
 */
export async function POST() {
  const gate = await backupTargetGate("admin");
  if (gate.response) return gate.response;

  if ((await listEnabledTargets()).length === 0) {
    return badRequest("No target is enabled.");
  }
  if (getActiveJobId()) {
    return badRequest(
      "A backup is running. Its copy goes to the targets when it finishes.",
      409,
    );
  }
  const job = createJob(gate.admin.userId);
  if (!job) return badRequest("A backup is already running.", 409);

  void uploadNewestBackup((line) => appendLog(job.id, `${line}\n`))
    .then((result) => {
      const failed = result.failed > 0 || result.skipped !== undefined;
      finishJob(
        job.id,
        failed ? "failed" : "success",
        failed ? (result.skipped ?? "An off-site copy failed.") : undefined,
      );
    })
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      appendLog(job.id, `Off-site copy failed: ${message}\n`);
      finishJob(job.id, "failed", message);
      console.error("[backup] Off-site sync failed:", message);
    });

  return NextResponse.json({ jobId: job.id }, { status: 202 });
}
