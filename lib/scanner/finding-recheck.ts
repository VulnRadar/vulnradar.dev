/**
 * Re-run the one scanner category a finding belongs to against the scan's
 * URL, and say whether the finding is still there.
 *
 * The fix-and-confirm loop used to need a whole new scan: slow, charged to the
 * daily allowance, and the person then had to find their finding again in a
 * new result. This runs the same engine pieces executeScan runs (safeFetch for
 * the page, the sync checks and the async phase, both narrowed to the one
 * category) and writes nothing to scan_history. A one-category result stored
 * as the latest scan would become the previous scan for the regression alert
 * and the stored diff, and the next full scan would mail every finding again
 * as new.
 *
 * The route (app/api/internal/scan/finding-recheck) owns who may ask and how
 * often; this owns what "still there" means. It only ever answers "gone" when
 * every part of the category actually ran: a page that could not be fetched, a
 * branch that timed out or a check that threw is an inconclusive answer, never
 * a fixed finding.
 */

import pool from "@/lib/database/db";
import { getSettings } from "@/lib/config/runtime-config";
import { formatDate } from "@/lib/ui/format-date";
import { extractCheckId } from "./check-id";
import { getCheckDef } from "./registry";
import {
  noPageChecks,
  PASSWORD_PROMPT_CHECKS,
  refusedPageChecks,
  runSyncChecksYielding,
} from "./engine";
import { startAsyncPhase } from "./async-phase";
import type { ProvenTarget } from "@/lib/domains/target-proof";
import { safeFetch } from "./safe-fetch";
import { safeReadBody } from "./read-bounded-body";
import { detectUnusablePage } from "./response-classifier";
import { describeResponse } from "./response-scope";
import {
  SCRIPT_CHECKS,
  findScriptSecrets,
  readsScriptFiles,
} from "./script-secrets";
import { SCANNER_UA } from "./user-agent";
import type { RemediationStatus } from "./remediation";
import { combineConfidence } from "./confidence";
import type { Category, Vulnerability } from "./types";

/** Re-checks per user per day (owner decision R6). */
export const FINDING_RECHECKS_PER_DAY = 20;

/**
 * Checks that have a definition but are not detected by their category's
 * checks, so a category run can never see them. The source-map one is a
 * follow-up fetch executeScan makes outside the engine (its sync detector is
 * a permanent null), and re-running its category would always call it gone.
 */
const DETECTED_OUTSIDE_THE_ENGINE = new Set([
  "sourcemap-sourcescontent-exposed",
]);

/**
 * The category to re-run for a finding, or null when one category run cannot
 * answer for it: a port, protocol or software-inventory finding has no check
 * definition, and the checks above are found outside their category.
 */
export function recheckCategoryOf(findingId: string): Category | null {
  const checkId = extractCheckId(findingId);
  if (DETECTED_OUTSIDE_THE_ENGINE.has(checkId)) return null;
  return getCheckDef(checkId)?.category ?? null;
}

export type RecheckOutcome =
  | { kind: "checked"; stillPresent: boolean }
  | { kind: "inconclusive"; reason: string };

/**
 * Run `category` against `url` and report whether `findingId` came back.
 * `skipPage` is a raw IP target, which executeScan never fetches a page for.
 */
export async function rerunFindingCheck(
  url: string,
  findingId: string,
  category: Category,
  {
    skipPage = false,
    provenTarget,
  }: {
    skipPage?: boolean;
    /** Needed for an active-probes category: see AsyncPhaseOptions. */
    provenTarget?: ProvenTarget;
  } = {},
): Promise<RecheckOutcome> {
  const {
    SCANNER_MAX_RESPONSE_BODY_BYTES: maxBody,
    SCANNER_ASYNC_BRANCH_TIMEOUT_MS: branchTimeoutMs,
    SCAN_ASYNC_CHECKS_TIMEOUT_MS: checksTimeoutMs,
    SCAN_FETCH_TIMEOUT_MS: fetchTimeoutMs,
  } = await getSettings([
    "SCANNER_MAX_RESPONSE_BODY_BYTES",
    "SCANNER_ASYNC_BRANCH_TIMEOUT_MS",
    "SCAN_ASYNC_CHECKS_TIMEOUT_MS",
    "SCAN_FETCH_TIMEOUT_MS",
  ] as const);

  const asyncPhase = startAsyncPhase({
    url,
    scanners: [category],
    checksTimeoutMs,
    branchTimeoutMs,
    provenTarget,
  });

  const checkId = extractCheckId(findingId);
  let sync = noPageChecks();
  let scriptFindings: Vulnerability[] = [];
  let scriptsCutOff = false;
  let pageProblem: string | null = null;
  if (!skipPage) {
    try {
      const response = await safeFetch(url, {
        method: "GET",
        headers: { "User-Agent": SCANNER_UA },
        redirect: "follow",
        signal: AbortSignal.timeout(fetchTimeoutMs),
      });
      const body = await safeReadBody(response, maxBody);
      const headers = response.headers;
      if (response.status === 401 && PASSWORD_PROMPT_CHECKS.has(checkId)) {
        sync = refusedPageChecks(
          response.status,
          url,
          headers,
          [category],
          response.url && response.url !== url ? response.url : undefined,
        );
      } else if (detectUnusablePage(response.status, headers, body)) {
        pageProblem = "The site refused the scanner its page.";
      } else {
        const info = describeResponse(response.status, headers, body);
        sync = await runSyncChecksYielding(
          url,
          headers,
          body,
          [category],
          undefined,
          response.url && response.url !== url ? response.url : undefined,
          info,
        );
        // The key may have been in a script file, which the page never shows.
        if (SCRIPT_CHECKS.has(checkId) && readsScriptFiles(null, info)) {
          scriptFindings = await findScriptSecrets(
            url,
            response.url || url,
            body,
            { onCutOff: () => (scriptsCutOff = true) },
          );
        }
      }
    } catch {
      pageProblem = "The scanner could not fetch the page.";
    }
  }

  const asyncResult = await asyncPhase;
  if (pageProblem) return { kind: "inconclusive", reason: pageProblem };
  if (
    asyncResult.incomplete.length > 0 ||
    sync.checksErrored > 0 ||
    scriptsCutOff
  ) {
    return {
      kind: "inconclusive",
      reason: "Part of the check did not finish.",
    };
  }
  // The sync engine dedupes, so a sibling that won this finding's dedupe group
  // carries its check id in alsoReportedBy: that is the finding still there.
  const stillPresent = [
    ...sync.findings,
    ...scriptFindings,
    ...asyncResult.findings,
  ].some((f) => f.id === findingId || !!f.alsoReportedBy?.includes(checkId));
  return { kind: "checked", stillPresent };
}

const RECHECK_NOTE_PREFIX = "Confirmed by re-check on ";

/**
 * `existing` with its last line replaced by `confirmation` when that line is
 * an earlier re-check's, or with `confirmation` added under it otherwise, so
 * a note someone typed is kept and repeated re-checks do not stack.
 */
export function noteWithRecheck(
  existing: string | null | undefined,
  confirmation: string,
): string {
  const lines = (existing ?? "").trimEnd().split("\n");
  if (lines[lines.length - 1].trimStart().startsWith(RECHECK_NOTE_PREFIX)) {
    lines.pop();
  }
  const kept = lines.join("\n").trimEnd();
  return kept ? `${kept}\n${confirmation}` : confirmation;
}

/**
 * A re-check saw the finding again: write the recheck factor, and the shown
 * confidence it moves, onto the stored finding. The scan's score is not
 * recomputed, because the grade never reads a re-check (gradeConfidence in
 * confidence.ts): the scanned site answers the re-check, so it could otherwise
 * raise its own grade. The finding is replaced in place by id in one
 * statement, so nothing else in the stored list is rewritten.
 */
export async function recordRecheckFactor(
  scanId: string | number,
  finding: Vulnerability,
  checkedAt: Date,
): Promise<void> {
  const patch = combineConfidence(finding, { recheckedAt: checkedAt });
  await pool.query(
    `UPDATE scan_history
        SET findings = (
          SELECT jsonb_agg(
                   CASE WHEN elem->>'id' = $2 THEN elem || $3::jsonb ELSE elem END
                   ORDER BY ord)
            FROM jsonb_array_elements(findings) WITH ORDINALITY AS t(elem, ord))
      WHERE id = $1
        AND findings @> jsonb_build_array(jsonb_build_object('id', $2::text))`,
    [scanId, finding.id, JSON.stringify(patch)],
  );
}

/**
 * Mark the finding fixed for `userId`, the way the remediation route writes a
 * status (one row per user, finding and URL), with a line saying how it was
 * confirmed under any note already there. Assignee and due date are left as
 * they were.
 */
export async function markFindingFixedByRecheck(
  userId: number,
  findingId: string,
  findingUrl: string,
  checkedAt: Date,
): Promise<void> {
  const status: RemediationStatus = "fixed";
  const { rows } = await pool.query<{ note: string | null }>(
    `SELECT note FROM finding_remediation
      WHERE user_id = $1 AND finding_id = $2 AND finding_url = $3`,
    [userId, findingId, findingUrl],
  );
  const note = noteWithRecheck(
    rows[0]?.note,
    `${RECHECK_NOTE_PREFIX}${formatDate(checkedAt)}`,
  );
  await pool.query(
    `INSERT INTO finding_remediation (user_id, finding_id, finding_url, status, note)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (user_id, finding_id, finding_url)
     DO UPDATE SET status = EXCLUDED.status, note = EXCLUDED.note, updated_at = NOW()`,
    [userId, findingId, findingUrl, status, note],
  );
}
