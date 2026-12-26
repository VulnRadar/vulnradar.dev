import { NextResponse, type NextRequest } from "next/server";
import { API_KEY_SCOPES } from "@/lib/api/api-key-scopes";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import { versioned } from "@/lib/api/v4/wrap";
import { serverAppUrl } from "@/lib/config/server-app-url";
import { authenticateHistoryCaller, completeCall } from "@/lib/history/caller";
import { shareScan, unshareScan } from "@/lib/history/share-scan";

type ShareContext = { params: Promise<{ id: string }> };

export const POST = versioned(
  "history.share",
  withErrorHandling(async (request: NextRequest, { params }: ShareContext) => {
    const authenticated = await authenticateHistoryCaller(
      request,
      API_KEY_SCOPES.SHARE_WRITE,
    );
    if (!authenticated.ok) return authenticated.response;
    const { caller } = authenticated;

    // Read strictly: a body that did not parse may have asked for an expiry,
    // and the default is a link that never ends.
    const parsed = await readJsonObject(request);
    if (!parsed.ok) return parsed.response;

    const shared = await shareScan(
      caller.userId,
      (await params).id,
      parsed.data,
    );
    if (!shared.ok) return shared;
    const link = await shared.json();
    return completeCall(
      caller,
      NextResponse.json({
        url: `${await serverAppUrl()}/shared/${link.token}`,
        ...link,
      }),
    );
  }),
);

export const DELETE = versioned(
  "history.unshare",
  withErrorHandling(async (request: NextRequest, { params }: ShareContext) => {
    const authenticated = await authenticateHistoryCaller(
      request,
      API_KEY_SCOPES.SHARE_WRITE,
    );
    if (!authenticated.ok) return authenticated.response;
    const { caller } = authenticated;

    const removed = await unshareScan(caller.userId, (await params).id);
    if (!removed.ok) return removed;
    return completeCall(
      caller,
      NextResponse.json({ success: true, message: "Share link removed." }),
    );
  }),
);
