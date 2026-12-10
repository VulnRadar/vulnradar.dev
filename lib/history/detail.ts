import type { ScanTag } from "@/components/history/history-types";
import type { CrawlInfo } from "@/components/scanner/crawl-pages-info";
import {
  crawlInfoFromV4,
  hasUnreadPages,
} from "@/components/scanner/crawl-pages-utils";
import type { V4Scan, V4ScanSummary } from "@/lib/api/v4/public-types";
import type { ScanResult } from "@/lib/scanner/types";

/**
 * The components under components/scanner take a ScanResult, which has every
 * severity count as a number. A v4 Scan keeps a count absent when the engine
 * never wrote it, so the one place that fills the gaps is here, at the
 * boundary, instead of every reader guarding for both.
 */
export function summaryWithCounts(
  summary: V4ScanSummary | undefined,
): ScanResult["summary"] {
  const critical = summary?.critical ?? 0;
  const high = summary?.high ?? 0;
  const medium = summary?.medium ?? 0;
  const low = summary?.low ?? 0;
  const info = summary?.info ?? 0;
  return {
    critical,
    high,
    medium,
    low,
    info,
    total: summary?.total ?? critical + high + medium + low + info,
  };
}

/**
 * A v4 Scan as a ScanResult, for the dashboard, History, Repos and the score
 * refresh alike. Everything else on the Scan (tags, crawl, the login report,
 * the diff against the previous scan) rides through under its own name,
 * because ScanResultDetail reads those straight off the result.
 */
export function scanResultFromV4(scan: Omit<V4Scan, "id">): ScanResult {
  // These two arrive in their public shape, which the result view reads
  // defensively (components/scanner/target-type.ts), not as the engine's.
  const { target, notApplicable, ...rest } = scan;
  const typed: Record<string, unknown> = {};
  if (target) typed.target = target;
  if (notApplicable) typed.notApplicable = notApplicable;
  return { ...rest, ...typed, summary: summaryWithCounts(scan.summary) };
}

/** What a page needs from one v4 Scan to open it: the report, and the history-only fields beside it. */
export interface HistoryDetail {
  result: ScanResult;
  crawl: CrawlInfo | null;
  notes: string;
  isPublic: boolean;
  tags: ScanTag[];
}

/** The crawl panel for a v4 crawl, or nothing when the crawl has nothing to show. */
function crawlInfoOf(crawl: V4Scan["crawl"]): CrawlInfo | null {
  if (!crawl) return null;
  const info = crawlInfoFromV4(crawl);
  // A crawl that read no page at all still has something to say when it can
  // name the pages it could not read.
  return info.pages.length > 0 || hasUnreadPages(info) ? info : null;
}

/** GET /history/{id} on v4, as the History and Repos pages render it. */
export function parseHistoryDetail(data: V4Scan): HistoryDetail {
  return {
    result: scanResultFromV4(data),
    crawl: crawlInfoOf(data.crawl),
    notes: data.notes ?? "",
    isPublic: data.isPublic !== false,
    tags: Array.isArray(data.tags) ? data.tags : [],
  };
}
