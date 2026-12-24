import type { V4HistoryPage, V4HistoryRow } from "../public-types";
import type { V4Adapter } from "../types";

import { isRecord, pick } from "./shape";

const PAGE_KEYS = [
  "total",
  "matched",
  "q",
  "tag",
  "limit",
  "offset",
  "maxLimit",
  "truncated",
] as const;

/** A v3 row is the SELECT's own column names; v4 names them in camelCase (B3). */
function projectRow(row: unknown): V4HistoryRow | unknown {
  if (!isRecord(row)) return row;
  return {
    id: row.id,
    url: row.url,
    summary: row.summary,
    findingsCount: row.findings_count,
    duration: row.duration,
    scannedAt: row.scanned_at,
    source: row.source,
    status: row.status,
    errorMessage: row.error_message ?? null,
    incomplete: row.incomplete === true,
    tags: Array.isArray(row.tags) ? row.tags : [],
    targetType: row.target_type ?? null,
    crawlPage: row.crawl_page === true,
  };
}

/** GET /history. The envelope keys are already v4's; only the rows change. */
export const historyListAdapter: V4Adapter = (body) => {
  if (!isRecord(body)) return { body };
  const page = {
    scans: Array.isArray(body.scans) ? body.scans.map(projectRow) : [],
    ...pick(body, PAGE_KEYS),
    type: body.type ?? null,
  };
  return { body: page as V4HistoryPage };
};
