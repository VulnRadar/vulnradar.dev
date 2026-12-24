import { globalSingleton } from "@/lib/runtime/global-singleton";
import type { Vulnerability } from "./types";

/**
 * How far a running crawl has got, page by page, for the status poll. In
 * memory because it is only true while the job runs in this process (the same
 * limit cancellation has, lib/scanner/scan-jobs.ts); without it a poll still
 * has the category counters from the row. Each page's rows are written at the
 * end, so this is the only place a finished page can be read from before that.
 */
export interface CrawlProgress {
  pages: {
    url: string;
    /** unread: the page could not be fetched, so it has no result. */
    state: "waiting" | "scanning" | "done" | "unread";
    findingsCount?: number;
  }[];
  /** The first page to finish, whole, so its result shows while the rest run. */
  firstResult?: {
    url: string;
    findings: Vulnerability[];
    findingsCount: number;
    summary: Record<string, number>;
    duration: number;
  };
}

const running = globalSingleton(
  "vulnradar.crawlProgress",
  () => new Map<string, CrawlProgress>(),
);

/** `publicId` is the crawl's; without one the progress is kept but not served. */
export function startCrawlProgress(
  publicId: string | undefined,
  urls: readonly string[],
): CrawlProgress {
  const progress: CrawlProgress = {
    pages: urls.map((url) => ({ url, state: "waiting" })),
  };
  if (publicId) running.set(publicId, progress);
  return progress;
}

export function readCrawlProgress(publicId: string): CrawlProgress | undefined {
  return running.get(publicId);
}

export function clearCrawlProgress(publicId: string): void {
  running.delete(publicId);
}
