import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { ApiResponse, withErrorHandling } from "@/lib/api/api-utils";
import { ERROR_MESSAGES } from "@/lib/config/constants";
import { resolveScanRow } from "@/lib/history/resolve-scan";
import { getScanResourceAccess } from "@/lib/teams/scan-teams";
import { benchmarkForScan } from "@/lib/scanner/benchmark";

/**
 * GET /api/internal/history/[id]/benchmark
 *
 * Where this result's danger score sits among other sites' (lib/scanner/
 * benchmark.ts). Readable by exactly who can read the scan itself through
 * GET /api/v4/history/[id]: its owner, or a member of a team it is shared
 * with. Never through a share token, and a stranger gets the same 404 as an
 * id that does not exist.
 */
export const GET = withErrorHandling(
  async (
    _request: NextRequest,
    { params }: { params: Promise<{ id: string }> },
  ) => {
    const session = await getSession();
    if (!session) return ApiResponse.unauthorized(ERROR_MESSAGES.UNAUTHORIZED);

    const { id } = await params;
    const scan = await resolveScanRow(id);
    if (!scan || !(await getScanResourceAccess(session.userId, scan)).canRead) {
      return NextResponse.json({ error: "Scan not found" }, { status: 404 });
    }
    return NextResponse.json(await benchmarkForScan(scan));
  },
);
