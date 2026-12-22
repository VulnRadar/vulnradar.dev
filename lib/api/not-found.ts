import type { NextResponse } from "next/server";

import { buildError } from "@/lib/api/error-envelope";
import { PREFIX } from "@/lib/api/route-registry";
import { CONFIG_API_SUPPORTED_VERSIONS } from "@/lib/config/config-values";

const VERSION_SEGMENT = /^v\d+$/;

/**
 * The 404 for an /api path no route serves, in the envelope of the space the
 * path is in. Middleware and the catch-all route both answer with it, so a
 * caller reads the same body with a credential and without one. Edge-safe.
 */
export function apiPathNotFound(
  pathname: string,
  requestId: string,
): NextResponse {
  const head = pathname.split("/")[2] ?? "";

  if (
    VERSION_SEGMENT.test(head) &&
    !CONFIG_API_SUPPORTED_VERSIONS.includes(head)
  ) {
    return buildError({
      version: "other",
      status: 404,
      code: "UNSUPPORTED_API_VERSION",
      message: `API version ${head} is not served by this instance.`,
      requestId,
    });
  }

  if (pathname === PREFIX.V4 || pathname.startsWith(`${PREFIX.V4}/`)) {
    return buildError({
      version: "v4",
      status: 404,
      code: "NOT_IN_V4",
      message: "This path is not part of API v4.",
      requestId,
      details: {
        hint: "Dashboard routes are not part of the API. See /docs/api.",
      },
    });
  }

  return buildError({
    version: pathname.startsWith(`${PREFIX.INTERNAL}/`) ? "internal" : "other",
    status: 404,
    code: "NOT_FOUND",
    message: "No API route at this path.",
    requestId,
  });
}
