/**
 * The pure half of components/scanner/crawl-pages-info.tsx.
 *
 * Split out as plain .ts for the reason components/history/history-filter-
 * utils.ts is: tsconfig sets "jsx": "preserve" for Next's own pipeline, which
 * vitest cannot parse, so a .tsx file cannot be imported from a test and
 * anything worth asserting has to live outside one.
 *
 * What it decides is which crawled pages count as READ. A crawl that could not
 * fetch a page, or that was handed a bot challenge instead of it, found nothing
 * on that page because it never saw it. Listing such a page beside the real
 * results with a green "clean" is the false all-clear the history rows already
 * refuse, so the unread pages are reported on their own terms.
 */

import type { V4Crawl } from "@/lib/api/v4/public-types";
import type { CrawlInfo } from "./crawl-pages-info";

/** A page the crawl tried to read and could not (result_meta.crawl.pagesUnreachable). */
export interface UnreadablePage {
  url: string;
  reason: string;
}

export interface CrawlReadState {
  /** Pages discovered but never scanned: a page, time or quota limit. */
  pagesSkipped?: number;
  pagesUnreachable?: UnreadablePage[];
}

/** The pages the crawl could not read; [] for a crawl stored before the field
 *  existed, or one whose stored value is not a list. */
export function unreachablePages(info: CrawlReadState): UnreadablePage[] {
  return Array.isArray(info.pagesUnreachable) ? info.pagesUnreachable : [];
}

/** How many pages the crawl failed to read, and how many it never reached. */
export function unreadPageCounts(info: CrawlReadState): {
  unreachable: number;
  skipped: number;
} {
  const skipped = Number(info.pagesSkipped);
  return {
    unreachable: unreachablePages(info).length,
    skipped: Number.isFinite(skipped) && skipped > 0 ? Math.floor(skipped) : 0,
  };
}

/** Whether there is anything to say about pages that were not read. */
export function hasUnreadPages(info: CrawlReadState): boolean {
  const { unreachable, skipped } = unreadPageCounts(info);
  return unreachable + skipped > 0;
}

/**
 * The one-line version for the collapsed header: "2 not read, 5 skipped", or
 * null when every discovered page was read. `t` is the `result` translator, so
 * the wording follows the reader's language and the counts are values in it.
 */
export function unreadSummary(
  info: CrawlReadState,
  t: (
    key: "crawlUnreadBoth" | "crawlUnreadNotRead" | "crawlUnreadSkipped",
    values: { unreachable: number; skipped: number },
  ) => string,
): string | null {
  const counts = unreadPageCounts(info);
  if (counts.unreachable > 0 && counts.skipped > 0) {
    return t("crawlUnreadBoth", counts);
  }
  if (counts.unreachable > 0) return t("crawlUnreadNotRead", counts);
  if (counts.skipped > 0) return t("crawlUnreadSkipped", counts);
  return null;
}

/**
 * The crawled pages that have a result to show, the start page included: the
 * result above this list is the whole crawl's, not the start page's.
 *
 * An unreachable page is dropped even if it is still in `pages`: the crawl
 * scanner is meant to keep such a page out of that array, but if one slips
 * through it would render as "clean", which is the one thing it must never do.
 */
export function readPages<T extends { url: string }>(
  pages: T[],
  info: CrawlReadState,
): T[] {
  const unreachable = new Set(unreachablePages(info).map((p) => p.url));
  return pages.filter((page) => !unreachable.has(page.url));
}

/**
 * A v4 Scan's crawl as the CrawlInfo the panel reads. The panel keeps the
 * stored crawl's `findings_count` spelling, because /shared hands it the
 * stored record as it is; v4 spells it `findingsCount`, so every v4 caller
 * maps at this one boundary instead of the panel accepting both.
 */
export function crawlInfoFromV4(crawl: V4Crawl): CrawlInfo {
  return {
    ...crawl,
    pages: crawl.pages.map(({ findingsCount, ...page }) => ({
      ...page,
      findings_count: findingsCount,
    })),
  };
}
