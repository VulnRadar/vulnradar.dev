import type { NextRequest } from "next/server";

import { apiPathNotFound } from "@/lib/api/not-found";

/**
 * Every /api path that no route serves. Without this file Next answered one
 * with its HTML 404 page, which an API client cannot parse, and which carried
 * no request id.
 *
 * Static and dynamic routes beat a catch-all in the App Router, so no real
 * route is affected. A caller without a credential never reaches it:
 * middleware answers first, with this same 404 where the whole route table is
 * public (v4 and the unversioned addresses), and with a 401 under
 * /api/internal and the v3 spellings of it, where a 404 would tell a stranger
 * which dashboard routes exist.
 */
function notFound(request: NextRequest) {
  return apiPathNotFound(
    request.nextUrl.pathname,
    request.headers.get("x-request-id") ?? crypto.randomUUID(),
  );
}

export const GET = notFound;
export const HEAD = notFound;
export const POST = notFound;
export const PUT = notFound;
export const PATCH = notFound;
export const DELETE = notFound;
export const OPTIONS = notFound;
