import {
  ERROR_CODES,
  defaultCodeForStatus,
  isErrorCode,
  statusAllowsCode,
  type ErrorCode,
} from "@/lib/api/error-codes";

import type { V4ApiError } from "../public-types";
import type { V4Adapter } from "../types";

import { countOrNull } from "./quota";
import { isRecord, type JsonObject } from "./shape";

/**
 * Keys of an error body that v4 either keeps in the envelope or throws away.
 * Everything else a handler put beside `error` is context for the failure,
 * and moves into `details` so the envelope stays closed.
 */
const ENVELOPE_KEYS = new Set([
  "error",
  "code",
  "requestId",
  "details",
  // v3 duplicates of facts the envelope carries another way: the HTTP status,
  // the code, and SERVICE_PAUSED.
  "status",
  "statusCode",
  "paused",
  "success",
]);

/** Quota figures where unlimited is spelled null (B5). */
const LIMIT_KEYS = new Set(["limit", "remaining"]);

/** One level only: the values are passed on untouched. */
function camelKey(key: string): string {
  return key.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
}

/**
 * The code the body already names, in the precedence spec 7.2 sets: the v3
 * `statusCode` string, then `code`, then `paused`, then the generic code of
 * the HTTP status. A name outside the registry, or one that does not travel
 * with this status, is not a v4 code (the admin routes' "2fa_required", for
 * one), so the next candidate is tried.
 */
export function errorCodeOf(body: JsonObject, status: number): ErrorCode {
  const candidates: unknown[] = [
    body.statusCode,
    body.code,
    body.paused === true ? "SERVICE_PAUSED" : undefined,
  ];
  for (const candidate of candidates) {
    if (isErrorCode(candidate) && statusAllowsCode(candidate, status)) {
      return candidate;
    }
  }
  return defaultCodeForStatus(status);
}

/**
 * Any error body, in the v4 envelope: `error`, `code`, `requestId` and, when
 * there is more to say, `details`, which is always an object. A handler that
 * already answered with the envelope comes out unchanged.
 */
export function projectError(
  body: unknown,
  status: number,
  requestId: string,
): V4ApiError {
  const source = isRecord(body) ? body : {};
  const code = errorCodeOf(source, status);

  const details: JsonObject = {};
  if (isRecord(source.details)) Object.assign(details, source.details);
  // A sentence explaining a refusal. BLOCKED's explanation lives in
  // details.reason in v4 (spec 7.2).
  else if (typeof source.details === "string") details.reason = source.details;

  let message: string | undefined;
  if (typeof source.error === "string") message = source.error;
  for (const [key, value] of Object.entries(source)) {
    if (ENVELOPE_KEYS.has(key) || value === undefined) continue;
    if (
      key === "message" &&
      message === undefined &&
      typeof value === "string"
    ) {
      message = value;
      continue;
    }
    const name = camelKey(key);
    details[name] = LIMIT_KEYS.has(name) ? countOrNull(value) : value;
  }

  return {
    error: message ?? ERROR_CODES[code].meaning,
    code,
    requestId:
      typeof source.requestId === "string" && source.requestId !== ""
        ? source.requestId
        : requestId,
    ...(Object.keys(details).length > 0 ? { details } : {}),
  };
}

export const errorAdapter: V4Adapter = (body, { status, requestId }) => ({
  body: projectError(body, status, requestId),
});
