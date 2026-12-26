import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import pool from "@/lib/database/db";
import { ERROR_MESSAGES } from "@/lib/config/constants";
import { parseBearer } from "@/lib/api/bearer";
import { authenticateApiKey } from "@/lib/api/api-key-auth";
import { API_KEY_SCOPES, type ApiKeyScope } from "@/lib/api/api-key-scopes";
import { versioned } from "@/lib/api/v4/wrap";
import { inReadersWords } from "@/lib/i18n/server-text/translate";
import { requestCancel, finalizeScanFailure } from "@/lib/scanner/scan-jobs";
import { isFailureKind } from "@/lib/scanner/failure-kinds";
import { SCAN_CANCELLED_MESSAGE } from "@/lib/scanner/failure-messages";
import { publicScanErrorMessage } from "@/lib/api/scan-error-message";
import { parseScanRef, type ScanRef } from "@/lib/history/scan-ref";
import { ApiResponse } from "@/lib/api/api-utils";
import type { ScanJobStatus, Vulnerability } from "@/lib/scanner/types";
import { attachOwnerFindingState } from "@/lib/scanner/remediation-store";

interface ScanHistoryRow {
  id: number;
  public_id: string | null;
  user_id: number;
  url: string;
  status: ScanJobStatus;
  current_category: string | null;
  categories_completed: number;
  categories_total: number;
  started_at: string | null;
  duration: number;
  scanned_at: string;
  summary: Record<string, number> | null;
  findings: unknown[] | null;
  response_headers: Record<string, string> | null;
  result_meta: Record<string, unknown> | null;
  error_message: string | null;
  failure_kind: string | null;
}

/**
 * Shared auth for both handlers below: API key (Bearer token) first, then
 * session cookie. The key half is authenticateApiKey, the gate every key route
 * uses (bad key, Terms of Service not accepted, missing scope), so this route
 * cannot drift from the others; the session half is the dashboard. A header
 * with a Bearer scheme is always a key call, so a bad key never falls through
 * to a cookie that happens to be on the request.
 *
 * Deliberately does NOT run the API key through checkRateLimit: that
 * function both checks AND atomically consumes a unit of the daily quota
 * (see lib/api/api-keys.ts) -- correct for POST /scan and POST
 * /scan/crawl, which each represent one scan the user asked for, but
 * wrong here. A client polls this endpoint repeatedly (every few seconds,
 * for up to the crawl timeout) to watch ONE scan it already paid quota
 * for at start time; charging quota again on every poll could exhaust a
 * key's entire daily limit on status checks alone before a single deep
 * scan finishes. Checking in on a scan you already started should never
 * be blocked by the daily cap either way -- the scan keeps running
 * server-side regardless of whether the client can currently afford to
 * ask about it. Cancelling is the same: it hands work back instead of asking
 * for more, so DELETE is not charged either.
 *
 * `scope` is what the method needs of a key; a session is the account owner
 * and is not scope-limited.
 */
async function authenticate(
  request: NextRequest,
  scope: ApiKeyScope,
): Promise<
  { ok: true; userId: number } | { ok: false; response: NextResponse }
> {
  if (parseBearer(request.headers.get("authorization")) !== null) {
    const result = await authenticateApiKey(request, { scope });
    return result.ok
      ? { ok: true, userId: result.auth.userId }
      : { ok: false, response: result.response };
  }

  const session = await getSession();
  if (!session) {
    return {
      ok: false,
      response: ApiResponse.fail({
        code: "UNAUTHENTICATED",
        message: ERROR_MESSAGES.UNAUTHORIZED,
        status: 401,
        // A key is as good a credential here as the cookie, so say so.
        bearerChallenge: true,
        request,
      }),
    };
  }
  return { ok: true, userId: session.userId };
}

function scanNotFound(request: NextRequest): NextResponse {
  return ApiResponse.fail({
    code: "SCAN_NOT_FOUND",
    message: "Scan not found",
    status: 404,
    request,
  });
}

/**
 * Fetch the scan row, scoped to its owner. Returns null if missing or not owned.
 *
 * The ownership test used to be `row.user_id !== userId` in JavaScript,
 * applied after the row had already been read. That is the wrong place for it
 * on this endpoint above all others: the dashboard polls here every two
 * seconds, and the row carries four JSONB columns that for a finished scan
 * hold every finding's description, explanation, fix steps and code examples,
 * routinely megabytes and TOASTed. So walking sequential ids made the server
 * read and detoast other people's scans before deciding to return null. No
 * disclosure, because the check did run, but the work was free to whoever
 * asked for it. In the predicate it costs an index lookup that matches
 * nothing.
 *
 * Splitting the projection so a progress tick skips those columns entirely
 * was the obvious next step and is deliberately not done: a running scan's
 * partial findings ARE rendered by the console, so the split would have to
 * keep them for the status the poll spends all its time in, which is most of
 * the benefit gone for a second round trip and a merge.
 *
 * The id is either shape History hands out: the numeric id POST /scan returns,
 * or the opaque public_id GET /history lists. The raw path segment used to go
 * straight into `id = $1`, so the opaque one (and any other non-integer, or an
 * integer past int4) made Postgres throw 22P02 and the route answer 500 for a
 * scan that simply is not there. parseScanRef is the rule every route that
 * takes a scan id shares: a value that is neither a 32 character public id nor
 * a plain in-range integer cannot name a scan, so the caller answers 404 before
 * a query runs, and a numeric one also matches the primary key.
 */
async function getOwnedScan(
  ref: ScanRef,
  userId: number,
): Promise<ScanHistoryRow | null> {
  const result = await pool.query<ScanHistoryRow>(
    `SELECT id, public_id, user_id, url, status, current_category,
            categories_completed, categories_total, started_at, duration,
            scanned_at, summary, findings, response_headers, result_meta,
            error_message, failure_kind
     FROM scan_history
     WHERE (public_id = $1 OR ($2::bigint IS NOT NULL AND id = $2))
       AND user_id = $3
     LIMIT 1`,
    [ref.raw, ref.numericId, userId],
  );
  return result.rows[0] ?? null;
}

/**
 * Second, independent cap on the in-progress findings list. The writer caps it
 * too (lib/scanner/scan-jobs.ts), but a poll that runs every 2 seconds must
 * not grow without bound just because a future writer forgets to.
 */
const MAX_PARTIAL_FINDINGS_SENT = 40;

function elapsedMsFor(row: ScanHistoryRow): number {
  if (row.status === "completed" || row.status === "failed") {
    return row.duration ?? 0;
  }
  if (!row.started_at) return 0;
  return Math.max(0, Date.now() - new Date(row.started_at).getTime());
}

export const GET = versioned(
  "scan.status",
  async (
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> },
  ) => {
    const auth = await authenticate(request, API_KEY_SCOPES.SCAN_READ);
    if (!auth.ok) return auth.response;

    const { id } = await params;
    const ref = parseScanRef(id);
    const row = ref ? await getOwnedScan(ref, auth.userId) : null;
    if (!row) return scanNotFound(request);

    const responseBody: Record<string, unknown> = {
      // The opaque id, beside the numeric scanHistoryId a finished result
      // still carries: a client polling by either spelling learns the one it
      // should keep.
      publicId: row.public_id,
      status: row.status,
      currentCategory: row.current_category,
      categoriesCompleted: row.categories_completed,
      categoriesTotal: row.categories_total,
      elapsedMs: elapsedMsFor(row),
    };

    // Findings discovered SO FAR, live only. The poll used to carry a family
    // name, two counters and a clock, so for a scan's whole duration the user
    // was shown none of its output and then all of it at once. The scan engine
    // now reports each category's findings as it finishes them and the progress
    // tracker accumulates them (see lib/scanner/scan-jobs.ts), capped and
    // stripped to severity plus title.
    //
    // Deliberately NOT sent on the completed branch: `result.findings` there is
    // the authoritative, deduplicated list, and dedupeFindings runs after the
    // last category, so this list can legitimately be LONGER than the final one.
    // A consumer should label it "found so far" and let the completed result
    // replace it wholesale. ref: AUDIT-014#scanui-02
    if (row.status === "pending" || row.status === "running") {
      const partial = (row.result_meta as { partialFindings?: unknown } | null)
        ?.partialFindings;
      if (Array.isArray(partial) && partial.length > 0) {
        responseBody.partialFindings = partial.slice(
          0,
          MAX_PARTIAL_FINDINGS_SENT,
        );
      }
    }

    if (row.status === "completed") {
      const meta = row.result_meta ?? {};
      // Tags (lib/tags/auto-tags.ts's saveAutoTags, awaited by
      // finalizeScanSuccess before it flips status to 'completed') are only
      // worth a query once there's a result to attach them to -- not on every
      // poll tick while the scan is still pending/running.
      const tagsResult = await pool.query(
        "SELECT tag, source FROM scan_tags WHERE scan_id = $1 AND user_id = $2 ORDER BY source, tag",
        [row.id, row.user_id],
      );
      // Cross-rescan remediation: getOwnedScan already scoped this to the
      // owner, so attach their current per-finding status by stable
      // finding_id -- a finding marked "fixed" on an earlier scan of this
      // target shows as "fixed" on this freshly completed one too.
      //
      // attachOwnerFindingState is the same call app/api/v3/history/[id]
      // makes and this route did not, which is why a finding the owner had
      // already dismissed came back unflagged on a fresh scan and only picked
      // up its badge once the page was reloaded out of History. Same data,
      // same owner, two views that disagreed for no reason.
      const findingsWithRemediation = await attachOwnerFindingState(
        row.user_id,
        row.url,
        (row.findings ?? []) as Vulnerability[],
      );
      responseBody.result = {
        url: row.url,
        scannedAt: row.scanned_at,
        duration: row.duration,
        findings: findingsWithRemediation,
        summary: row.summary ?? {
          critical: 0,
          high: 0,
          medium: 0,
          low: 0,
          info: 0,
          total: 0,
        },
        responseHeaders: row.response_headers ?? undefined,
        scanHistoryId: row.id,
        // Opaque id for the URL (?scan=), so a finished scan shows the same
        // non-enumerable token as History rather than the sequential row id.
        // scanHistoryId stays numeric for the feedback route that needs it.
        scanPublicId: row.public_id,
        tags: tagsResult.rows,
        ...meta,
      };
    } else if (row.status === "failed") {
      // Never hand back the stored string unmodified: the pipeline persists any
      // exception's raw `.message`, so this column can hold a pg driver error
      // naming an internal table or a socket error naming a private IP and port,
      // and the dashboard renders it verbatim with a "Copy error details"
      // button. publicScanErrorMessage passes through the reasons the pipeline
      // writes deliberately, answers from the failure kind where the row has
      // one, and collapses everything else to a fixed sentence.
      //
      // The sentence is sent twice: `error` is what v3 clients read, and
      // `errorMessage` is the key the failed-scan contract names, so a client
      // can read one field on every status and stop treating `error` as a
      // marker of an HTTP failure.
      const failureMessage = await inReadersWords(
        request,
        publicScanErrorMessage(row.error_message, row.failure_kind),
      );
      responseBody.error = failureMessage;
      responseBody.errorMessage = failureMessage;
      // Why it failed, for a client that wants to tell a cancel or a refused
      // quota from a scanner fault. Absent for a row with no recorded kind, so a
      // consumer has to cope with that anyway.
      if (isFailureKind(row.failure_kind)) {
        responseBody.failureKind = row.failure_kind;
      }
    }

    return NextResponse.json(responseBody);
  },
);

export const DELETE = versioned(
  "scan.cancel",
  async (
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> },
  ) => {
    // scoping: cancelling a running scan is scan-execution control, not a
    // read and not a destructive delete of stored history -- scan:write.
    const auth = await authenticate(request, API_KEY_SCOPES.SCAN_WRITE);
    if (!auth.ok) return auth.response;

    const { id } = await params;
    const ref = parseScanRef(id);
    const row = ref ? await getOwnedScan(ref, auth.userId) : null;
    if (!row) return scanNotFound(request);

    if (row.status !== "pending" && row.status !== "running") {
      return ApiResponse.fail({
        code: "SCAN_NOT_CANCELLABLE",
        message: "This scan has already finished; there is nothing to cancel.",
        status: 409,
        request,
      });
    }

    // requestCancel flags the in-memory registry so the background job's
    // next progress event aborts on its own; finalizeScanFailure writes the
    // terminal state immediately rather than waiting for that to happen,
    // since the job may be mid-fetch and not due to check in for seconds.
    // Its own guard means this is a no-op if the scan reached a terminal
    // state in the moment between the SELECT above and this UPDATE.
    requestCancel(row.id);
    const applied = await finalizeScanFailure(
      row.id,
      SCAN_CANCELLED_MESSAGE,
      "cancelled",
    );

    if (!applied) {
      return ApiResponse.fail({
        code: "SCAN_NOT_CANCELLABLE",
        message: "This scan finished just before it could be cancelled.",
        status: 409,
        request,
      });
    }

    return NextResponse.json({
      publicId: row.public_id,
      status: "failed",
      cancelled: true,
      failureKind: "cancelled",
    });
  },
);
