import { NextResponse, type NextRequest } from "next/server";
import { API_KEY_SCOPES } from "@/lib/api/api-key-scopes";
import {
  ApiResponse,
  readJsonObject,
  withErrorHandling,
} from "@/lib/api/api-utils";
import { versioned } from "@/lib/api/v4/wrap";
import {
  BADGE_LIST_MAX,
  findSiteBadge,
  issueSiteBadge,
  listSiteBadges,
  scannedUrlOf,
} from "@/lib/badge/site-badges";
import { authenticateHistoryCaller, completeCall } from "@/lib/history/caller";

export const GET = versioned(
  "badges.list",
  withErrorHandling(async (request: NextRequest) => {
    const authenticated = await authenticateHistoryCaller(
      request,
      API_KEY_SCOPES.BADGE_READ,
    );
    if (!authenticated.ok) return authenticated.response;
    const { caller } = authenticated;

    const page = await listSiteBadges(caller.userId);
    return completeCall(
      caller,
      NextResponse.json({ ...page, limit: BADGE_LIST_MAX }),
    );
  }),
);

export const POST = versioned(
  "badges.create",
  withErrorHandling(async (request: NextRequest) => {
    const authenticated = await authenticateHistoryCaller(
      request,
      API_KEY_SCOPES.BADGE_WRITE,
    );
    if (!authenticated.ok) return authenticated.response;
    const { caller } = authenticated;

    const parsed = await readJsonObject(request);
    if (!parsed.ok) return parsed.response;
    const { url } = parsed.data;
    if (typeof url !== "string" || url.trim() === "") {
      return ApiResponse.fail({
        code: "INVALID_REQUEST",
        message: "Send the url of a site you have scanned.",
        status: 400,
        request,
      });
    }

    const scanned = await scannedUrlOf(caller.userId, url.trim());
    if (!scanned) {
      return ApiResponse.fail({
        code: "NOT_FOUND",
        message:
          "You have no finished scan of this address. Scan it first, then make its badge.",
        status: 404,
        request,
      });
    }

    const { token, created } = await issueSiteBadge(caller.userId, scanned);
    const badge = await findSiteBadge(caller.userId, token);
    return completeCall(
      caller,
      NextResponse.json(badge, { status: created ? 201 : 200 }),
    );
  }),
);
