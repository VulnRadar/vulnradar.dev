import type { NextRequest } from "next/server";
import { API_KEY_SCOPES } from "@/lib/api/api-key-scopes";
import { ApiResponse, withErrorHandling } from "@/lib/api/api-utils";
import { versioned } from "@/lib/api/v4/wrap";
import { authenticateHistoryCaller, completeCall } from "@/lib/history/caller";
import { resolveScanRow } from "@/lib/history/resolve-scan";
import { scanScreenshot } from "@/lib/history/scan-screenshot";

export const GET = versioned(
  "history.screenshot",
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

      const scan = await resolveScanRow((await params).id);
      const picture = scan && (await scanScreenshot(scan, caller.userId));
      if (!picture) {
        return ApiResponse.fail({
          code: "SCAN_NOT_FOUND",
          message: "No such scan, or it has no screenshot.",
          status: 404,
          request,
        });
      }
      return completeCall(caller, picture);
    },
  ),
);
