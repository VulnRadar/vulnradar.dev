import { NextResponse, type NextRequest } from "next/server";
import { API_KEY_SCOPES } from "@/lib/api/api-key-scopes";
import { ApiResponse, withErrorHandling } from "@/lib/api/api-utils";
import { parseIdParam } from "@/lib/api/path-id";
import { versioned } from "@/lib/api/v4/wrap";
import { verifyDomain } from "@/lib/domains/domain-service";
import { authenticateHistoryCaller, completeCall } from "@/lib/history/caller";

export const POST = versioned(
  "domains.verify",
  withErrorHandling(
    async (
      request: NextRequest,
      { params }: { params: Promise<{ domainId: string }> },
    ) => {
      const authenticated = await authenticateHistoryCaller(
        request,
        API_KEY_SCOPES.DOMAIN_WRITE,
      );
      if (!authenticated.ok) return authenticated.response;
      const { caller } = authenticated;

      const id = parseIdParam((await params).domainId);
      const checked = await verifyDomain(caller.userId, id);
      if (!checked.ok) {
        return ApiResponse.fail({
          message: checked.error,
          status: checked.status,
          request,
        });
      }
      const { verified, status, error } = checked;
      return completeCall(
        caller,
        NextResponse.json({ verified, status, error }),
      );
    },
  ),
);
