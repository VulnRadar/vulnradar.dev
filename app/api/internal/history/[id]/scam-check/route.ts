import { NextRequest, NextResponse } from "next/server";
import { ApiResponse, withErrorHandling } from "@/lib/api/api-utils";
import { getSession } from "@/lib/auth";
import { ERROR_MESSAGES } from "@/lib/config/constants";
import { resolveScanRow } from "@/lib/history/resolve-scan";
import { getScanResourceAccess } from "@/lib/teams/scan-teams";

/**
 * GET /api/internal/history/[id]/scam-check
 *
 * The scam check saved with a scan, or null for a scan without one. Readable
 * by exactly who can read the scan: its owner, or a member of a team it is
 * shared with. Its own route because the public scan contract does not carry
 * the check, and no public or shared page shows it.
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
    return NextResponse.json({ check: scan.result_meta?.scamCheck ?? null });
  },
);
