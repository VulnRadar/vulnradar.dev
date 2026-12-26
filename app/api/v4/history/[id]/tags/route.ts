import type { NextRequest } from "next/server";
import { API_KEY_SCOPES } from "@/lib/api/api-key-scopes";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import { versioned } from "@/lib/api/v4/wrap";
import { authenticateHistoryCaller, completeCall } from "@/lib/history/caller";
import { changeScanTag } from "@/lib/tags/change-scan-tag";

export const POST = versioned(
  "history.addTag",
  withErrorHandling(
    async (
      request: NextRequest,
      { params }: { params: Promise<{ id: string }> },
    ) => {
      const authenticated = await authenticateHistoryCaller(
        request,
        API_KEY_SCOPES.TAG_WRITE,
      );
      if (!authenticated.ok) return authenticated.response;
      const { caller } = authenticated;

      const { id } = await params;
      const tagged = await changeScanTag(caller.userId, async () => {
        const parsed = await readJsonObject(request);
        return parsed.ok
          ? {
              ok: true,
              data: { scanId: id, tag: parsed.data.tag, action: "add" },
            }
          : parsed;
      });
      return tagged.ok ? completeCall(caller, tagged) : tagged;
    },
  ),
);
