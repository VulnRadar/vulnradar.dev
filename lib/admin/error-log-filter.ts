/**
 * The WHERE clause behind Admin > System > Error Logs.
 *
 * Four filters that combine with AND: free-text search over the message and
 * detail, and exact matches on request_id, scan_id and error_digest (the
 * Error ID the 500 page shows). It is a function of its
 * own, not inline in the route, so tests/integration can run the SQL it builds
 * against a real PostgreSQL: parameter numbering, the LIKE escape and the
 * AND/OR grouping are exactly the things a faked pool answers however the test
 * told it to.
 */
import { normalizeRequestId } from "@/lib/database/request-context";
import { escapeLikePattern } from "@/lib/utils/escape";
import { ERROR_ID_PATTERN } from "@/lib/logging/error-digest";

export interface ErrorLogFilter {
  search?: string;
  requestId?: string | null;
  scanId?: number | null;
  errorId?: string | null;
}

/**
 * `clause` is empty or starts with WHERE; `params` are its values, in order,
 * so a caller can append its own LIMIT/OFFSET parameters after them.
 */
export function buildErrorLogWhere(filter: ErrorLogFilter): {
  clause: string;
  params: unknown[];
} {
  const conditions: string[] = [];
  const params: unknown[] = [];

  const search = (filter.search ?? "").trim();
  if (search) {
    // Escape LIKE metacharacters so the search is exact-substring, not a
    // pattern. Without this a literal "_" matches any character and a bare
    // "%" degrades to a full scan of system_error_logs, one of the
    // highest-volume tables in the schema.
    params.push(`%${escapeLikePattern(search)}%`);
    const n = params.length;
    const matches = [
      `message ILIKE $${n} ESCAPE '\\'`,
      `detail ILIKE $${n} ESCAPE '\\'`,
    ];
    // Staff paste the Error ID or request id a user sent into this box.
    // Neither is in the message text of a new row, so each is also tried as
    // an exact match on its own column, when the text could be one.
    const exact = [
      ERROR_ID_PATTERN.test(search) && "error_digest",
      normalizeRequestId(search) && "request_id",
    ].filter(Boolean);
    if (exact.length) {
      params.push(search);
      for (const column of exact) {
        matches.push(`${column} = $${params.length}`);
      }
    }
    conditions.push(`(${matches.join(" OR ")})`);
  }
  // Equality, not LIKE: each column has a partial index for exactly this.
  if (filter.requestId) {
    params.push(filter.requestId);
    conditions.push(`request_id = $${params.length}`);
  }
  if (filter.scanId !== null && filter.scanId !== undefined) {
    params.push(filter.scanId);
    conditions.push(`scan_id = $${params.length}`);
  }
  if (filter.errorId) {
    params.push(filter.errorId);
    conditions.push(`error_digest = $${params.length}`);
  }

  return {
    clause: conditions.length ? `WHERE ${conditions.join(" AND ")}` : "",
    params,
  };
}

/**
 * Reads ?search=, ?requestId=, ?scanId= and ?errorId=. A malformed id is refused rather
 * than searched for: it cannot match a row, and an empty list would read as
 * "this request logged nothing".
 */
export function parseErrorLogFilter(
  params: URLSearchParams,
): { ok: true; filter: ErrorLogFilter } | { ok: false; error: string } {
  const search = (params.get("search") || "").trim();

  const rawRequestId = (params.get("requestId") || "").trim();
  const requestId = rawRequestId ? normalizeRequestId(rawRequestId) : null;
  if (rawRequestId && !requestId) {
    return { ok: false, error: "That is not a request id." };
  }

  const rawScanId = (params.get("scanId") || "").trim();
  const scanId = /^\d{1,9}$/.test(rawScanId) ? Number(rawScanId) : null;
  if (rawScanId && (scanId === null || scanId <= 0)) {
    return { ok: false, error: "That is not a scan id." };
  }

  const errorId = (params.get("errorId") || "").trim() || null;
  if (errorId && !ERROR_ID_PATTERN.test(errorId)) {
    return { ok: false, error: "That is not an Error ID." };
  }

  return { ok: true, filter: { search, requestId, scanId, errorId } };
}
