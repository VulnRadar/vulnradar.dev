/**
 * The AI part of a scheduled run, for a schedule that asks for it: the same
 * check of the findings and the same summary the buttons on a report give, on
 * the same allowance and credits.
 */
import pool from "@/lib/database/db";
import { reserveAiTokens, checkAiUsageQuota } from "@/lib/billing/ai-usage";
import { globalSingleton } from "@/lib/runtime/global-singleton";
import { RUN_NOTES } from "@/lib/scanner/schedule-run-notes";
import { isAiDisabledForUser } from "./user-ai-config";
import {
  SUMMARY_COLUMNS,
  summarizeStoredScan,
  type SummaryRow,
} from "./stored-scan-summary";
import {
  estimateVerifyTokens,
  isAskableFinding,
  runAiVerification,
} from "./verify-findings";

export interface ScheduledReview {
  summary: string | null;
  /** Why some or all of it did not happen, in words for the owner. */
  problem: string | null;
}

async function readScan(
  scanId: number,
  userId: number,
): Promise<SummaryRow | undefined> {
  const { rows } = await pool.query<SummaryRow>(
    `SELECT ${SUMMARY_COLUMNS} FROM scan_history WHERE id = $1 AND user_id = $2`,
    [scanId, userId],
  );
  return rows[0];
}

/** Check the findings, or say why that did not fully happen. */
async function verifyScan(
  scan: SummaryRow,
  userId: number,
): Promise<string | null> {
  const findings = Array.isArray(scan.findings) ? scan.findings : [];
  if (!findings.some(isAskableFinding)) return null;
  const { estimate, minimum } = await estimateVerifyTokens(findings);
  const gate = await reserveAiTokens(userId, estimate, minimum);
  if (!gate.allowed)
    return gate.busy ? RUN_NOTES.aiUnfinished : RUN_NOTES.aiAllowance;
  const outcome = await runAiVerification(
    scan.url,
    findings,
    scan.id,
    userId,
    gate.reservation,
  );
  // The one refusal the pass words itself: a saved key that does not decrypt.
  if (outcome.message) return RUN_NOTES.aiKey;
  if (outcome.budgetExhausted) return RUN_NOTES.aiAllowance;
  return outcome.verdicts < outcome.attempted ? RUN_NOTES.aiUnfinished : null;
}

export async function reviewScheduledScan(
  scanId: number,
  userId: number,
): Promise<ScheduledReview> {
  if (await isAiDisabledForUser(userId)) {
    return { summary: null, problem: RUN_NOTES.aiOff };
  }
  const scan = await readScan(scanId, userId);
  if (!scan) return { summary: null, problem: null };
  const problem = await verifyScan(scan, userId);
  // Read again: the summary is about the findings as the check left them.
  const checked = await readScan(scanId, userId);
  if (!checked) return { summary: null, problem };
  const { usingOwnAi } = await checkAiUsageQuota(userId);
  const summary = await summarizeStoredScan(checked, userId, usingOwnAi);
  return {
    summary,
    problem: problem ?? (summary ? null : RUN_NOTES.aiUnfinished),
  };
}

/**
 * Reviews wait here instead of in the schedule worker, because one can take
 * minutes and would hold up everyone else's scans. An account always gets the
 * same lane, so two of its reviews never compete for the same allowance.
 *
 * shortcut: the lanes are in memory, so a restart drops the reviews still
 * waiting and their report emails. Move them to a table when that shows up.
 */
const lanes = globalSingleton("vulnradar.scheduledReview.lanes", () =>
  Array.from({ length: 3 }, () => Promise.resolve()),
);

/** Run `job` once this account's earlier reviews are done. `job` handles its
 *  own errors; one that escapes must not stop the lane. */
export function queueReview(userId: number, job: () => Promise<void>): void {
  const lane = userId % lanes.length;
  lanes[lane] = lanes[lane].then(job).catch(() => {});
}
