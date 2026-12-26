import pool from "@/lib/database/db";
import {
  diffScans,
  parseStoredFindings,
  type ScanDiff,
} from "@/lib/history/compare-diff";
import {
  PREVIOUS_COMPLETED_SCAN_SQL,
  previousScanParams,
} from "@/lib/history/compare-queries";
import { incompleteFlagSql } from "@/lib/history/list-row";
import { scanNumericId } from "@/lib/history/resolve-scan";

export interface ComparedScan {
  id: number;
  public_id: string;
  url: string;
  summary: unknown;
  findings_count: number;
  scanned_at: Date | string;
  source: string | null;
  /** The scan could not read everything it set out to. */
  incomplete: boolean;
}

export interface CompareFailure {
  ok: false;
  status: number;
  error: string;
  /** What state the unfinished scan is in, on a 409. */
  scanStatus?: string;
}

const refuse = (status: number, error: string): CompareFailure => ({
  ok: false,
  status,
  error,
});

/**
 * The diff between two of the caller's scans, the older one first whichever
 * way round they were named. Without the first id it is the scan of the same
 * address before the second.
 *
 * Only COMPLETED scans diff. A pending, running or failed row is stored with
 * zero findings, and diffing it read as "everything was fixed" (and, one route
 * over, exported as a clean SARIF).
 */
export async function compareScans(
  userId: number,
  scanBId: string,
  scanAId: string | null,
): Promise<
  | { ok: true; scanA: ComparedScan; scanB: ComparedScan; diff: ScanDiff }
  | CompareFailure
> {
  if (!scanAId) {
    // ?b= alone: b is the scan being looked at, a is whatever came before it.
    const viewed = await pool.query(
      `SELECT id, url, scanned_at FROM scan_history
       WHERE user_id = $1 AND (public_id = $2 OR ($3::bigint IS NOT NULL AND id = $3))
       LIMIT 1`,
      [userId, scanBId, scanNumericId(scanBId)],
    );
    if (viewed.rows.length === 0) {
      return refuse(404, "One or both scans not found");
    }
    const previous = await pool.query(
      PREVIOUS_COMPLETED_SCAN_SQL,
      previousScanParams(userId, viewed.rows[0]),
    );
    if (previous.rows.length === 0) {
      return refuse(
        404,
        "There is no earlier finished scan of this URL to compare to",
      );
    }
    scanAId = String(previous.rows[0].public_id ?? previous.rows[0].id);
  }

  // The ids reaching this route are scan_history.public_id: the history list
  // this page is populated from projects `sh.public_id AS id`
  // (app/api/v3/history/route.ts). Matching them against the SERIAL primary
  // key meant a public_id starting with a digit was silently coerced to a
  // different scan of the caller's own (Postgres casts '7a3f...' no further
  // than 7 only after the client's parseInt in getQueryParamInt, and the
  // picker path passed the raw hex straight through, erroring with 22P02).
  // Every other history subroute already resolves both shapes through
  // lib/history/resolve-scan.ts; this one was the last that did not.
  // The user_id gate is unchanged, so this was never a cross-tenant read.
  const result = await pool.query<
    ComparedScan & { findings: unknown; status: string }
  >(
    `SELECT id, public_id, url, summary, findings, findings_count, duration, scanned_at, source, status,
            ${incompleteFlagSql("result_meta")} AS incomplete
     FROM scan_history
     WHERE (public_id = $1 OR ($3::bigint IS NOT NULL AND id = $3)
         OR public_id = $2 OR ($4::bigint IS NOT NULL AND id = $4))
       AND user_id = $5
     ORDER BY scanned_at ASC`,
    [scanAId, scanBId, scanNumericId(scanAId), scanNumericId(scanBId), userId],
  );

  if (result.rows.length === 1) {
    // One row can mean two different things. Usually the second scan simply
    // is not the caller's, which stays a 404 below. But two DISTINCT params
    // can also address the same row, one by legacy numeric id and one by
    // that row's public_id, and telling the user "not found" for a scan that
    // was found would be a lie.
    const row = result.rows[0];
    const addresses = (param: string) =>
      param === row.public_id || scanNumericId(param) === Number(row.id);
    if (addresses(scanAId) && addresses(scanBId)) {
      return refuse(400, "Pick two different scans to compare");
    }
  }

  if (result.rows.length !== 2) {
    return refuse(404, "One or both scans not found");
  }

  const [scanA, scanB] = result.rows;

  // After the not-found checks, so a scan that is not the caller's still
  // answers 404 and never reveals what state it is in.
  if (scanA.status !== "completed" || scanB.status !== "completed") {
    return {
      ...refuse(409, "That scan did not finish"),
      scanStatus: result.rows.find((r) => r.status !== "completed")?.status,
    };
  }

  const diff = diffScans(
    { findings: parseStoredFindings(scanA.findings), url: scanA.url },
    { findings: parseStoredFindings(scanB.findings), url: scanB.url },
  );

  return { ok: true, scanA, scanB, diff };
}
