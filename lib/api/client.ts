/**
 * Generic client-side fetch helpers.
 *
 * R9/D3: previously lived in components/admin/api-client.ts but were
 * generic enough for any client component. Now mirrored alongside the
 * server-side lib/api/api-utils.ts so client and server code share a
 * consistent error model and request shape.
 */

import { ROUTES } from "@/lib/config/client-constants";
import type { V4ApiError } from "@/lib/api/v4/public-types";

/** What a page tells somebody whose session ended under them. */
export const SESSION_EXPIRED_MESSAGE = "Your session expired. Sign in again.";

export class ApiError extends Error {
  status: number;
  /** The v4 error code (`DAILY_LIMIT`, `INVALID_ID`), so a caller branches on it and not on `message`. Absent on an internal route that keeps its own body. */
  code?: string;
  /** The correlation id of the failed request, for a support report. */
  requestId?: string;
  /** Where to sign in again, set when the answer was a 401. */
  signInHref?: string;

  constructor(
    message: string,
    status: number,
    extra: { code?: string; requestId?: string; signInHref?: string } = {},
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = extra.code;
    this.requestId = extra.requestId;
    this.signInHref = extra.signInHref;
  }
}

/**
 * A failed answer's body as the v4 error envelope, whatever it really was:
 * every member optional, and an empty envelope for a body that is not an
 * object. For fetch callers that read the answer themselves rather than
 * through apiClient.
 */
export function readErrorEnvelope(body: unknown): Partial<V4ApiError> {
  return body && typeof body === "object" ? (body as Partial<V4ApiError>) : {};
}

/**
 * The sign-in address that brings the person back to the page they were on.
 * No redirect from the sign-in page itself, which would send them round in a
 * circle.
 */
function signInHrefForCurrentPage(): string {
  if (typeof window === "undefined") return ROUTES.LOGIN;
  const { pathname, search } = window.location;
  if (pathname === ROUTES.LOGIN) return ROUTES.LOGIN;
  return `${ROUTES.LOGIN}?redirect=${encodeURIComponent(pathname + search)}`;
}

interface RequestOptions extends Omit<RequestInit, "body"> {
  body?: unknown;
}

// ".", "..", and the percent-encoded spellings the URL parser also treats as
// dot segments ("%2e", ".%2e", "%2e%2e", ...).
const DOT_SEGMENT = /^(?:\.|%2e){1,2}$/i;

/**
 * The string the URL parser actually parses: it first drops C0 controls and
 * spaces at either end and every tab, LF and CR in between. Checked as given,
 * ".<tab>." and a trailing ".. " both passed for ordinary segments and were
 * then resolved as "..".
 */
function asTheUrlParserReadsIt(url: string): string {
  let start = 0;
  let end = url.length;
  while (start < end && url.charCodeAt(start) <= 0x20) start++;
  while (end > start && url.charCodeAt(end - 1) <= 0x20) end--;
  let out = "";
  for (let i = start; i < end; i++) {
    const code = url.charCodeAt(i);
    if (code !== 0x09 && code !== 0x0a && code !== 0x0d) out += url[i];
  }
  return out;
}

/**
 * Whether the path part of a URL has a dot segment. The browser resolves those
 * before the request leaves, so "/api/v3/history/../keys/5/revoke" is a
 * request for /api/v3/keys/5/revoke with the user's cookie and a same-origin
 * Origin header. Callers build these paths from ids, and an id can come from
 * a link; no route here is ever reached through a dot segment on purpose. A
 * backslash counts as a separator because the URL parser treats it as one.
 */
function hasDotSegment(url: string): boolean {
  const path = asTheUrlParserReadsIt(url).split(/[?#]/, 1)[0];
  return path.split(/[/\\]/).some((segment) => DOT_SEGMENT.test(segment));
}

/**
 * Generic JSON API client. Throws ApiError on non-OK responses, and before
 * sending anything for a path that would climb out of where it was built.
 */
export async function apiClient<T>(
  url: string,
  options?: RequestOptions,
): Promise<T> {
  if (hasDotSegment(url)) {
    throw new ApiError("Refused a request path with a dot segment.", 400);
  }
  const { body, headers, ...rest } = options || {};

  const res = await fetch(url, {
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    ...rest,
  });

  if (!res.ok) {
    let errorMessage = `API error: ${res.status}`;
    let code: string | undefined;
    let requestId: string | undefined;
    try {
      const errorData = (await res.json()) as {
        error?: string;
        code?: unknown;
        requestId?: unknown;
      };
      if (errorData.error) {
        errorMessage = errorData.error;
      }
      if (typeof errorData.code === "string") code = errorData.code;
      if (typeof errorData.requestId === "string") {
        requestId = errorData.requestId;
      }
    } catch {
      // Ignore JSON parse errors
    }
    // A 401 on a call made from a signed-in page is a session that ended, and
    // the routes answer it with a bare "Unauthorized" that tells a person
    // nothing.
    if (res.status === 401) {
      throw new ApiError(SESSION_EXPIRED_MESSAGE, 401, {
        code,
        requestId,
        signInHref: signInHrefForCurrentPage(),
      });
    }
    throw new ApiError(errorMessage, res.status, { code, requestId });
  }

  // Some endpoints (e.g. DELETE) may return 204 with no body.
  const text = await res.text();
  return (text ? JSON.parse(text) : (undefined as T)) as T;
}

export function apiGet<T>(
  url: string,
  params?: Record<string, string | number | undefined | null>,
): Promise<T> {
  let fullUrl = url;
  if (params) {
    const searchParams = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== "") {
        searchParams.set(key, String(value));
      }
    });
    const paramString = searchParams.toString();
    if (paramString) {
      fullUrl = `${url}${url.includes("?") ? "&" : "?"}${paramString}`;
    }
  }
  return apiClient<T>(fullUrl);
}

export function apiPost<T>(
  url: string,
  body?: unknown,
  options?: Omit<RequestOptions, "body" | "method">,
): Promise<T> {
  return apiClient<T>(url, { ...options, method: "POST", body });
}

export function apiPatch<T>(
  url: string,
  body?: unknown,
  options?: Omit<RequestOptions, "body" | "method">,
): Promise<T> {
  return apiClient<T>(url, { ...options, method: "PATCH", body });
}

export function apiDelete<T>(url: string, body?: unknown): Promise<T> {
  return apiClient<T>(url, { method: "DELETE", body });
}
