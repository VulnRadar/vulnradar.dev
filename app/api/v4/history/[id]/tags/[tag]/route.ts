import type { NextRequest } from "next/server";
import { API_KEY_SCOPES } from "@/lib/api/api-key-scopes";
import { withErrorHandling } from "@/lib/api/api-utils";
import { versioned } from "@/lib/api/v4/wrap";
import { authenticateHistoryCaller, completeCall } from "@/lib/history/caller";
import { changeScanTag } from "@/lib/tags/change-scan-tag";

export const DELETE = versioned(
  "history.removeTag",
  withErrorHandling(
    async (
      request: NextRequest,
      { params }: { params: Promise<{ id: string; tag: string }> },
    ) => {
      const authenticated = await authenticateHistoryCaller(
        request,
        API_KEY_SCOPES.TAG_WRITE,
      );
      if (!authenticated.ok) return authenticated.response;
      const { caller } = authenticated;

      const { id, tag } = await params;
      const untagged = await changeScanTag(caller.userId, async () => ({
        ok: true,
        data: { scanId: id, tag, action: "remove" },
      }));
      return untagged.ok ? completeCall(caller, untagged) : untagged;
    },
  ),
);
