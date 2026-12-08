import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import { ApiResponse, withErrorHandling } from "@/lib/api/api-utils";
import { resolveScanForCaller } from "@/lib/history/resolve-public-id";

/**
 * GET /api/internal/history/resolve?id=456: the public id of a scan the
 * caller owns or reads through a team, and whether they own it, from an old numeric id a bookmark or a
 * `?scan=` link still carries. v4 accepts only the public id, so the pages
 * that open those links ask here first.
 *
 * A missing scan and somebody else's scan answer the same 404, and a public
 * scan is not enough (resolvePublicIdForCaller says why): otherwise this
 * would map every sequential id to the public id that exists to hide it.
 */
export const GET = withErrorHandling(async (request: NextRequest) => {
  const session = await getSession();
  if (!session) return ApiResponse.unauthorized();

  const raw = request.nextUrl.searchParams.get("id") ?? "";
  const found = await resolveScanForCaller(session.userId, raw);
  if (!found) return ApiResponse.notFound("Scan not found");

  return NextResponse.json(found);
});
