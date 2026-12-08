import type { ScanTag } from "@/components/history/history-types";
import type { CrawlInfo } from "@/components/scanner/crawl-pages-info";
import { hasUnreadPages } from "@/components/scanner/crawl-pages-utils";
import type { V4Scan } from "@/lib/api/v4/public-types";
import {
  mapHistoryDetailResponse,
  type HistoryDetailResponse,
} from "@/lib/scanner/history-detail";
import type { ScanResult } from "@/lib/scanner/types";

/** What a page needs from one v4 Scan to open it: the report, and the history-only fields beside it. */
export interface HistoryDetail {
  result: ScanResult;
  crawl: CrawlInfo | null;
  notes: string;
  isPublic: boolean;
  tags: ScanTag[];
}

/**
 * The crawl panel's own shape from a v4 crawl. v4 spells a page's count
 * findingsCount; CrawlInfo (shared with the dashboard and the shared page,
 * which read the stored shape) spells it findings_count. The mapping stays at
 * this boundary so the panel keeps one row shape.
 */
function crawlInfoOf(crawl: V4Scan["crawl"]): CrawlInfo | null {
  if (!crawl) return null;
  const info: CrawlInfo = {
    pagesDiscovered: crawl.pagesDiscovered,
    pagesScanned: crawl.pagesScanned,
    pagesSkipped: crawl.pagesSkipped,
    pagesUnreachable: crawl.pagesUnreachable,
    pages: (crawl.pages ?? []).map((page) => ({
      url: page.url,
      findings: page.findings,
      findings_count: page.findingsCount ?? 0,
      summary: (page.summary ?? {}) as Record<string, number>,
      duration: page.duration,
    })),
  };
  // A crawl that read no page at all still has something to say when it can
  // name the pages it could not read.
  return info.pages.length > 0 || hasUnreadPages(info) ? info : null;
}

/** GET /history/{id} on v4, as the History and Repos pages render it. */
export function parseHistoryDetail(data: V4Scan): HistoryDetail {
  return {
    result: mapHistoryDetailResponse(data as unknown as HistoryDetailResponse),
    crawl: crawlInfoOf(data.crawl),
    notes: data.notes ?? "",
    isPublic: data.isPublic !== false,
    tags: Array.isArray(data.tags) ? data.tags : [],
  };
}
