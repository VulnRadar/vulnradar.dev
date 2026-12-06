/**
 * The SQL and the pure grouping behind /compare, kept out of the route so
 * tests/integration can run the real statements against PostgreSQL.
 *
 * The unit tier fakes pool.query, so it can only compare SQL text. Whether
 * "the previous completed scan" skips a failed row, or an older scan of a
 * different URL, is a property of what Postgres does with these.
 */
import { incompleteFlagSql } from "./list-row";
import { isComparable } from "./compare-eligibility";
import { scanUrlLookupForms } from "@/lib/scanner/scan-identity";

export interface CompareScanRow {
  id: string;
  url: string;
  findings_count: number;
  scanned_at: string | Date;
  source: string | null;
  status: string;
  incomplete: boolean;
}

export interface CompareHostGroup {
  host: string;
  scans: CompareScanRow[];
}

/**
 * Newest first. No findings and no summary: the host list needs only enough to
 * label a row, and a finished scan's findings can be large.
 *
 * shortcut: capped at COMPARE_HOST_ROW_LIMIT rows, which is far past what the
 * history list shows; raise it or group in SQL if an account ever hits it.
 */
export const COMPARE_HOST_ROW_LIMIT = 5000;
export const COMPARE_SCAN_ROWS_SQL = `
  SELECT public_id AS id, url, findings_count, scanned_at, source, status,
         ${incompleteFlagSql("result_meta")} AS incomplete
  FROM scan_history
  WHERE user_id = $1 AND (scan_type IS NULL OR scan_type != 'github')
  ORDER BY scanned_at DESC, id DESC
  LIMIT $2`;

/**
 * The scan before one the caller is viewing: the newest COMPLETED scan of the
 * same exact URL (every stored spelling of it) that is older than it. Same
 * rule as lib/scanner/previous-scan.ts, which the regression alert uses (so a
 * crawl's per-page rows are never the previous scan), plus
 * the "older than" bound that one does not need because it only ever runs for
 * a scan that has just finished.
 *
 * $1 user, $2 url forms, $3 the viewed scan's scanned_at, $4 its id.
 */
export const PREVIOUS_COMPLETED_SCAN_SQL = `
  SELECT id, public_id FROM scan_history
  WHERE user_id = $1 AND url = ANY($2::text[]) AND status = 'completed'
    AND crawl_parent_id IS NULL AND (scanned_at, id) < ($3::timestamptz, $4::int)
  ORDER BY scanned_at DESC, id DESC
  LIMIT 1`;

export function previousScanParams(
  userId: number,
  scan: { url: string; scanned_at: string | Date; id: number },
): unknown[] {
  const forms = scanUrlLookupForms(scan.url);
  return [
    userId,
    forms.length > 0 ? forms : [scan.url],
    scan.scanned_at,
    scan.id,
  ];
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/**
 * Hosts with at least two scans that can be diffed, each carrying ALL of its
 * scans so the picker can show the unfinished ones as unavailable rather than
 * as missing. Rows arrive newest first and that order is kept.
 */
export function groupCompareHosts(rows: CompareScanRow[]): CompareHostGroup[] {
  const byHost = new Map<string, CompareScanRow[]>();
  for (const row of rows) {
    const host = hostOf(row.url);
    const list = byHost.get(host);
    if (list) list.push(row);
    else byHost.set(host, [row]);
  }
  return Array.from(byHost, ([host, scans]) => ({ host, scans }))
    .filter((g) => g.scans.filter(isComparable).length >= 2)
    .sort(
      (a, b) =>
        new Date(b.scans[0].scanned_at).getTime() -
        new Date(a.scans[0].scanned_at).getTime(),
    );
}
