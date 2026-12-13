import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import pool from "@/lib/database/db";
import { ERROR_MESSAGES } from "@/lib/config/constants";
import { withErrorHandling } from "@/lib/api/api-utils";
import { scanNumericId } from "@/lib/history/resolve-scan";
import { diffScans, parseStoredFindings } from "@/lib/history/compare-diff";
import {
  COMPARE_HOST_ROW_LIMIT,
  COMPARE_SCAN_ROWS_SQL,
  PREVIOUS_COMPLETED_SCAN_SQL,
  groupCompareHosts,
  previousScanParams,
  type CompareScanRow,
} from "@/lib/history/compare-queries";

/**
 * GET /api/v3/compare?a=<scan>&b=<scan>      diff two of the caller's scans
 * GET /api/v3/compare?b=<scan>               a defaults to the scan before b
 * GET /api/v3/compare?hosts=1                the hosts the picker offers
 *
 * Only COMPLETED scans diff. A pending, running or failed row is stored with
 * zero findings, and diffing it read as "everything was fixed" (and, one route
 * over, exported as a clean SARIF).
 */
export const GET = withErrorHandling(async (request: NextRequest) => {
  const session = await getSession();
  if (!session)
    return NextResponse.json(
      { error: ERROR_MESSAGES.UNAUTHORIZED },
      { status: 401 },
    );

  if (request.nextUrl.searchParams.has("hosts")) {
    const rows = await pool.query<CompareScanRow>(COMPARE_SCAN_ROWS_SQL, [
      session.userId,
      COMPARE_HOST_ROW_LIMIT,
    ]);
    return NextResponse.json({ hosts: groupCompareHosts(rows.rows) });
  }

  const scanBId = request.nextUrl.searchParams.get("b");
  let scanAId = request.nextUrl.searchParams.get("a");

  if (!scanBId || (!scanAId && request.nextUrl.searchParams.has("a"))) {
    return NextResponse.json(
      { error: "Both scan IDs (a and b) are required" },
      { status: 400 },
    );
  }

  if (!scanAId) {
    // ?b= alone: b is the scan being looked at, a is whatever came before it.
    const viewed = await pool.query(
      `SELECT id, url, scanned_at FROM scan_history
       WHERE user_id = $1 AND (public_id = $2 OR ($3::bigint IS NOT NULL AND id = $3))
       LIMIT 1`,
      [session.userId, scanBId, scanNumericId(scanBId)],
    );
    if (viewed.rows.length === 0) {
      return NextResponse.json(
        { error: "One or both scans not found" },
        { status: 404 },
      );
    }
    const previous = await pool.query(
      PREVIOUS_COMPLETED_SCAN_SQL,
      previousScanParams(session.userId, viewed.rows[0]),
    );
    if (previous.rows.length === 0) {
      return NextResponse.json(
        {
          error: "There is no earlier finished scan of this URL to compare to",
        },
        { status: 404 },
      );
    }
    scanAId = String(previous.rows[0].public_id ?? previous.rows[0].id);
  }

  // The ids reaching this route are scan_history.public_id: the history list
  // this page is populated from projects `sh.public_id AS id`
  // (app/api/v3/history/route.ts). Matching them against the SERIAL primary
  // key meant a public_id starting with a digit was silently coerced to a
  // different scan of the caller's own (Postgres casts '7a3f...' no further
  // than 7 only after the client's parseInt in getQueryParamInt, and the
  // picker path passed the raw hex straight through, erroring with 22P02).
  // Every other history subroute already resolves both shapes through
  // lib/history/resolve-scan.ts; this one was the last that did not.
  // The user_id gate is unchanged, so this was never a cross-tenant read.
  const result = await pool.query(
    `SELECT id, public_id, url, summary, findings, findings_count, duration, scanned_at, source, status
     FROM scan_history
     WHERE (public_id = $1 OR ($3::bigint IS NOT NULL AND id = $3)
         OR public_id = $2 OR ($4::bigint IS NOT NULL AND id = $4))
       AND user_id = $5
     ORDER BY scanned_at ASC`,
    [
      scanAId,
      scanBId,
      scanNumericId(scanAId),
      scanNumericId(scanBId),
      session.userId,
    ],
  );

  if (result.rows.length === 1) {
    // One row can mean two different things. Usually the second scan simply
    // is not the caller's, which stays a 404 below. But two DISTINCT params
    // can also address the same row, one by legacy numeric id and one by
    // that row's public_id, and telling the user "not found" for a scan that
    // was found would be a lie.
    const row = result.rows[0];
    const addresses = (param: string) =>
      param === row.public_id || scanNumericId(param) === Number(row.id);
    if (addresses(scanAId) && addresses(scanBId)) {
      return NextResponse.json(
        { error: "Pick two different scans to compare" },
        { status: 400 },
      );
    }
  }

  if (result.rows.length !== 2) {
    return NextResponse.json(
      { error: "One or both scans not found" },
      { status: 404 },
    );
  }

  const [scanA, scanB] = result.rows;

  // After the not-found checks, so a scan that is not the caller's still
  // answers 404 and never reveals what state it is in.
  if (scanA.status !== "completed" || scanB.status !== "completed") {
    return NextResponse.json(
      {
        error: "That scan did not finish",
        status: result.rows.find((r) => r.status !== "completed")?.status,
      },
      { status: 409 },
    );
  }

  const diff = diffScans(
    { findings: parseStoredFindings(scanA.findings), url: scanA.url },
    { findings: parseStoredFindings(scanB.findings), url: scanB.url },
  );

  const brief = (scan: typeof scanA) => ({
    id: scan.id,
    url: scan.url,
    summary: scan.summary,
    findings_count: scan.findings_count,
    scanned_at: scan.scanned_at,
    source: scan.source,
  });

  return NextResponse.json({
    scanA: brief(scanA),
    scanB: brief(scanB),
    diff,
  });
});
