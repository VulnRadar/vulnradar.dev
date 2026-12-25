import { NextResponse, type NextRequest } from "next/server";
import { API_KEY_SCOPES } from "@/lib/api/api-key-scopes";
import { ApiResponse, withErrorHandling } from "@/lib/api/api-utils";
import { versioned } from "@/lib/api/v4/wrap";
import {
  findSiteBadge,
  isBadgeScope,
  revokeSiteBadge,
  setBadgeOptions,
  setBadgeScope,
} from "@/lib/badge/site-badges";
import { authenticateHistoryCaller, completeCall } from "@/lib/history/caller";

type BadgeContext = { params: Promise<{ token: string }> };

const notFound = (request: Request) =>
  ApiResponse.fail({
    code: "NOT_FOUND",
    message: "Badge not found.",
    status: 404,
    request,
  });

const invalid = (request: Request, message: string) =>
  ApiResponse.fail({ code: "INVALID_REQUEST", message, status: 400, request });

export const PATCH = versioned(
  "badges.update",
  withErrorHandling(async (request: NextRequest, { params }: BadgeContext) => {
    const authenticated = await authenticateHistoryCaller(
      request,
      API_KEY_SCOPES.BADGE_WRITE,
    );
    if (!authenticated.ok) return authenticated.response;
    const { caller } = authenticated;

    const raw: unknown = await request.json().catch(() => null);
    const body = (raw && typeof raw === "object" ? raw : {}) as Record<
      string,
      unknown
    >;
    if ("scope" in body === "options" in body) {
      return invalid(request, "Send either scope or options.");
    }

    const { token } = await params;
    const badge = await findSiteBadge(caller.userId, token);
    if (!badge) return notFound(request);

    if ("scope" in body) {
      if (!isBadgeScope(body.scope)) {
        return invalid(request, "scope must be user or global.");
      }
      if (!(await setBadgeScope(caller.userId, badge.url, body.scope))) {
        return notFound(request);
      }
    } else {
      const saved = await setBadgeOptions(
        caller.userId,
        badge.url,
        body.options,
      );
      if (!saved.ok) {
        if (saved.reason === "missing") return notFound(request);
        if (saved.reason === "invalid") return invalid(request, saved.error);
        return ApiResponse.fail({
          code: "FORBIDDEN",
          message: saved.error,
          status: 403,
          request,
        });
      }
    }

    const updated = await findSiteBadge(caller.userId, token);
    if (!updated) return notFound(request);
    return completeCall(caller, NextResponse.json(updated));
  }),
);

export const DELETE = versioned(
  "badges.revoke",
  withErrorHandling(async (request: NextRequest, { params }: BadgeContext) => {
    const authenticated = await authenticateHistoryCaller(
      request,
      API_KEY_SCOPES.BADGE_WRITE,
    );
    if (!authenticated.ok) return authenticated.response;
    const { caller } = authenticated;

    const badge = await findSiteBadge(caller.userId, (await params).token);
    if (!badge) return notFound(request);
    await revokeSiteBadge(caller.userId, badge.url);
    return completeCall(
      caller,
      NextResponse.json({ success: true, message: "Badge turned off." }),
    );
  }),
);
