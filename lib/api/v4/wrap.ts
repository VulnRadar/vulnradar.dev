import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";

import { MIGRATION_GUIDE_PATH } from "@/lib/api/deprecation";
import type { ErrorCode } from "@/lib/api/error-codes";
import { buildError, errorHeaders } from "@/lib/api/error-envelope";
import { apiVersionOf } from "@/lib/api/versions";
import {
  API_CLIENT_HEADER,
  REQUEST_ID_HEADER,
  normalizeApiClient,
  normalizeRequestId,
  runWithApiContext,
  runWithRequestId,
} from "@/lib/database/request-context";
import { logError } from "@/lib/logging/log";

import { getAdapter } from "./adapters";
import { operation } from "./operations";
import type { OpName } from "./types";

const SCAN_ID = /^[0-9a-f]{32}$/;

/** They describe the handler's bytes, which the projection replaces. */
const STALE_HEADERS = ["content-length", "content-encoding", "etag"];

/**
 * The seam between one set of route handlers and the two API versions they
 * answer. The handler always returns the v3 superset, and v3 is that response
 * untouched: same object, so every status and header a client depends on
 * (Retry-After, WWW-Authenticate, X-RateLimit-*) survives without anyone
 * keeping a list of them.
 *
 * v4 (the marker, or with none an /api/v4 URL, spec 4.4) checks the path's
 * scan id, runs the same handler, and sends a JSON body through the
 * operation's adapter: an allow-list projection onto the v4 contract, with
 * any error status turned into the envelope. Every header but the three that
 * described the old bytes is kept. A body that is not JSON (a PDF, SARIF,
 * CSV or Markdown report) is never touched.
 */
export function versioned<TArgs extends [Request, ...unknown[]]>(
  op: OpName,
  handler: (...args: TArgs) => Promise<NextResponse>,
): (...args: TArgs) => Promise<NextResponse> {
  return (...args: TArgs) => {
    const [request] = args;
    const apiVersion = apiVersionOf(request);
    const requestId =
      normalizeRequestId(request.headers.get(REQUEST_ID_HEADER)) ??
      randomUUID();
    const client = normalizeApiClient(request.headers.get(API_CLIENT_HEADER));

    return runWithRequestId(requestId, () =>
      runWithApiContext({ apiVersion, client }, async () => {
        try {
          if (apiVersion !== "v4") return await handler(...args);
          if (await hasInvalidScanId(op, args[1])) {
            return buildError({
              version: "v4",
              status: 400,
              code: "INVALID_ID",
              message: `A scan id in API v4 is the 32 character hex id the scan was created with, never its old number. See ${MIGRATION_GUIDE_PATH}.`,
              requestId,
            });
          }
          return await project(op, await handler(...args), requestId);
        } catch (error) {
          logError("API Error", `${op} threw`, error);
          return buildError({
            version: apiVersion,
            status: 500,
            message: "An unexpected error occurred",
            requestId,
          });
        }
      }),
    );
  };
}

/** The `[id]` of an operation whose path names a scan, when it is not one. */
async function hasInvalidScanId(
  op: OpName,
  context: unknown,
): Promise<boolean> {
  if (!operation(op).pathId) return false;
  const params = await (context as { params?: Promise<{ id?: unknown }> })
    ?.params;
  return typeof params?.id !== "string" || !SCAN_ID.test(params.id);
}

async function project(
  op: OpName,
  response: NextResponse,
  requestId: string,
): Promise<NextResponse> {
  const type = response.headers.get("content-type") ?? "";
  if (!/^application\/json\b/i.test(type)) return response;
  // A success body that already is the v4 contract is not reparsed: the bytes
  // would come back the same at the cost of a parse and a stringify.
  if (response.status < 400 && !operation(op).projects) return response;

  const text = await response.text();
  const headers = new Headers(response.headers);
  for (const name of STALE_HEADERS) headers.delete(name);

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return new NextResponse(text, { status: response.status, headers });
  }

  const result = getAdapter(op)(parsed, {
    op,
    status: response.status,
    requestId,
  });
  const status = result.status ?? response.status;
  for (const [name, value] of Object.entries(result.headers ?? {})) {
    headers.set(name, value);
  }

  return new NextResponse(JSON.stringify(result.body), {
    status,
    // An error keeps what its handler sent and gains what every v4 error
    // carries: no-store, Retry-After on a 429 or 503, and the Bearer
    // challenge on a 401.
    headers:
      status >= 400
        ? errorHeaders({
            version: "v4",
            status,
            code: (result.body as { code: ErrorCode }).code,
            message: "",
            requestId,
            headers,
          })
        : headers,
  });
}
