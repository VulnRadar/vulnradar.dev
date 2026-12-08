import type { ScanTag } from "@/components/history/history-types";
import type { CrawlInfo } from "@/components/scanner/crawl-pages-info";
import {
  crawlInfoFromV4,
  hasUnreadPages,
} from "@/components/scanner/crawl-pages-utils";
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
    result: mapHistoryDetailResponse(data as unknown as HistoryDetailResponse),
    crawl: crawlInfoOf(data.crawl),
    notes: data.notes ?? "",
    isPublic: data.isPublic !== false,
    tags: Array.isArray(data.tags) ? data.tags : [],
  };
}
