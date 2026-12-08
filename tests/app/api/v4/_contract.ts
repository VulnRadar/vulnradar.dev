import { expect } from "vitest";
import { NextRequest } from "next/server";

import type { V4SchemaName } from "@/lib/api/v4/schemas";
import { API_VERSION_HEADER } from "@/lib/api/versions";

import { schemaErrors } from "../../../lib/api/v4/adapters/_schema";

/**
 * How a request reaches a v4 route file:
 * - "v4": at /api/v4 with the marker middleware sets there;
 * - "v4 without marker": at /api/v4 with no marker, which must still project
 *   (apiVersionOf fails closed on the URL);
 * - "v3 alias": the /api/v3 URL middleware rewrote, marked v3.
 */
export type Space = "v4" | "v4 without marker" | "v3 alias";

/** The same request, as it arrives in another space. */
export async function inSpace(
  request: Request,
  space: Space,
): Promise<NextRequest> {
  const url = new URL(request.url);
  url.pathname = url.pathname.replace(
    /^\/api\/v[34]\//,
    space === "v3 alias" ? "/api/v3/" : "/api/v4/",
  );
  const headers = new Headers(request.headers);
  headers.delete(API_VERSION_HEADER);
  if (space === "v4") headers.set(API_VERSION_HEADER, "v4");
  if (space === "v3 alias") headers.set(API_VERSION_HEADER, "v3");
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  return new NextRequest(url, {
    method: request.method,
    headers,
    body: hasBody ? await request.text() : undefined,
  });
}

/** The parsed body, after checking it against the named v4 schema. */
export async function expectSchema(
  response: Response,
  schema: V4SchemaName,
): Promise<Record<string, unknown>> {
  const body = (await response.json()) as Record<string, unknown>;
  expect(schemaErrors(schema, body)).toEqual([]);
  return body;
}

export const SCAN_ID = "0123456789abcdef0123456789abcdef";

/** Route context for a [id] route. */
export const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
