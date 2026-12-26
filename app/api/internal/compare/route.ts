import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import pool from "@/lib/database/db";
import { ERROR_MESSAGES } from "@/lib/config/constants";
import { withErrorHandling } from "@/lib/api/api-utils";
import { compareScans, type ComparedScan } from "@/lib/history/compare-scans";
import {
  COMPARE_HOST_ROW_LIMIT,
  COMPARE_SCAN_ROWS_SQL,
  groupCompareHosts,
  type CompareScanRow,
} from "@/lib/history/compare-queries";

/**
 * GET /api/v3/compare?a=<scan>&b=<scan>      diff two of the caller's scans
 * GET /api/v3/compare?b=<scan>               a defaults to the scan before b
 * GET /api/v3/compare?hosts=1                the hosts the picker offers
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
  const scanAId = request.nextUrl.searchParams.get("a");

  if (!scanBId || (!scanAId && request.nextUrl.searchParams.has("a"))) {
    return NextResponse.json(
      { error: "Both scan IDs (a and b) are required" },
      { status: 400 },
    );
  }

  const compared = await compareScans(session.userId, scanBId, scanAId);
  if (!compared.ok) {
    return NextResponse.json(
      {
        error: compared.error,
        ...(compared.scanStatus && { status: compared.scanStatus }),
      },
      { status: compared.status },
    );
  }

  const brief = (scan: ComparedScan) => ({
    id: scan.id,
    url: scan.url,
    summary: scan.summary,
    findings_count: scan.findings_count,
    scanned_at: scan.scanned_at,
    source: scan.source,
  });

  return NextResponse.json({
    scanA: brief(compared.scanA),
    scanB: brief(compared.scanB),
    diff: compared.diff,
  });
});
