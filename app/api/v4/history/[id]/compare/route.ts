import { NextResponse, type NextRequest } from "next/server";
import { API_KEY_SCOPES } from "@/lib/api/api-key-scopes";
import { ApiResponse, withErrorHandling } from "@/lib/api/api-utils";
import { isPublicScanId } from "@/lib/api/path-id";
import { versioned } from "@/lib/api/v4/wrap";
import { authenticateHistoryCaller, completeCall } from "@/lib/history/caller";
import { compareScans, type ComparedScan } from "@/lib/history/compare-scans";

const brief = (scan: ComparedScan) => ({
  id: scan.public_id,
  url: scan.url,
  scannedAt: new Date(scan.scanned_at).toISOString(),
  findingsCount: scan.findings_count,
  incomplete: scan.incomplete,
});

export const GET = versioned(
  "history.compare",
  withErrorHandling(
    async (
      request: NextRequest,
      { params }: { params: Promise<{ id: string }> },
    ) => {
      const authenticated = await authenticateHistoryCaller(
        request,
        API_KEY_SCOPES.SCAN_READ,
      );
      if (!authenticated.ok) return authenticated.response;
      const { caller } = authenticated;

      const other = request.nextUrl.searchParams.get("with");
      if (other !== null && !isPublicScanId(other)) {
        return ApiResponse.fail({
          message: "`with` must be a scan id.",
          status: 400,
          request,
        });
      }
      const compared = await compareScans(
        caller.userId,
        (await params).id,
        other,
      );
      if (!compared.ok) {
        return ApiResponse.fail({
          ...(compared.status === 404 && { code: "SCAN_NOT_FOUND" as const }),
          message: compared.error,
          status: compared.status,
          request,
        });
      }
      const { summary, ...findings } = compared.diff;
      return completeCall(
        caller,
        NextResponse.json({
          before: brief(compared.scanA),
          after: brief(compared.scanB),
          counts: summary,
          ...findings,
        }),
      );
    },
  ),
);
