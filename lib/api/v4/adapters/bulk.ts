import { isErrorCode, type ErrorCode } from "@/lib/api/error-codes";
import { isAccessRefusalCode } from "@/lib/scanner/access-refusal-codes";
import {
  API_KEY_LIMIT_MESSAGE,
  DAILY_LIMIT_MESSAGE,
} from "@/lib/scanner/failure-messages";

import type { V4BulkResult, V4BulkRow } from "../public-types";
import type { V4Adapter } from "../types";

import { isRecord } from "./shape";

/**
 * The code of a refused entry. A row that names one keeps it, and the route
 * names one on every row it refuses. A row without one is read off the fixed
 * sentences of the two quota refusals, and anything else is a target the
 * route may not scan.
 */
function rowCode(row: Record<string, unknown>): ErrorCode {
  if (isErrorCode(row.code)) return row.code;
  if (row.error === DAILY_LIMIT_MESSAGE) return "DAILY_LIMIT";
  if (row.error === API_KEY_LIMIT_MESSAGE) return "API_QUOTA_EXCEEDED";
  return "BLOCKED";
}

function projectRow(row: unknown): V4BulkRow | unknown {
  if (!isRecord(row)) return row;
  if (row.success === true) {
    return {
      url: row.url,
      success: true,
      id: row.publicId,
      // Queued and waiting its turn is "pending" in every other v4 status.
      status: "pending",
    };
  }
  return {
    url: row.url,
    success: false,
    error: typeof row.error === "string" ? row.error : "",
    code: rowCode(row),
    // Which kind of access rule refused it, so a client can retry
    // RULES_UNAVAILABLE and stop on the others, as the single-scan error does.
    ...(isAccessRefusalCode(row.reasonCode)
      ? { reasonCode: row.reasonCode }
      : {}),
  };
}

/**
 * POST /scan/bulk. 202, because every scan in it is queued, not finished.
 * `total` is not sent: it counted the entries that parsed as URLs, and v4's
 * `submitted` counts everything sent, so the two names never mean the same
 * thing under one key.
 */
export const bulkAdapter: V4Adapter = (body, { status }) => {
  if (!isRecord(body)) return { body };
  const result = {
    submitted: body.submitted,
    queued: body.queued,
    failed: body.failed,
    skipped: body.skipped,
    results: Array.isArray(body.results) ? body.results.map(projectRow) : [],
  } as V4BulkResult;
  return { status: status === 200 ? 202 : status, body: result };
};
