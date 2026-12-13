import { CHANGELOG, type Release } from "@/lib/changelog/data";
import { listingTextSize } from "@/components/changelog/release-meta";

/** Text characters one page may carry before the next release starts a new page. */
export const PAGE_TEXT_BUDGET = 100_000;
export const PAGE_MAX_RELEASES = 4;

/**
 * Splits the history into pages in order. Greedy and size-aware: a page takes
 * releases until it holds PAGE_MAX_RELEASES or the next one would push it over
 * the budget, but always takes at least one, so a release never gets lost to
 * a page it cannot fit. The result depends only on the data, so a page number
 * is a stable URL until a release is appended.
 */
export function paginate(releases: readonly Release[]): Release[][] {
  const pages: Release[][] = [];
  let current: Release[] = [];
  let size = 0;
  for (const release of releases) {
    const weight = listingTextSize(release);
    if (
      current.length > 0 &&
      (current.length >= PAGE_MAX_RELEASES || size + weight > PAGE_TEXT_BUDGET)
    ) {
      pages.push(current);
      current = [];
      size = 0;
    }
    current.push(release);
    size += weight;
  }
  if (current.length > 0) pages.push(current);
  return pages;
}

export const CHANGELOG_PAGES: Release[][] = paginate(CHANGELOG);

/** Releases on page 1: what the page renders before any "Load more". */
export const INITIAL_BATCH = CHANGELOG_PAGES[0]?.length ?? 0;

/** An empty history still has a page 1, which says so. */
export const CHANGELOG_PAGE_COUNT = Math.max(1, CHANGELOG_PAGES.length);

/** Index into CHANGELOG of the first release on a 1-based page. */
export function pageStartIndex(page: number): number {
  return CHANGELOG_PAGES.slice(0, page - 1).reduce(
    (total, releases) => total + releases.length,
    0,
  );
}

export function changelogPageHref(page: number): string {
  return page <= 1 ? "/changelog" : `/changelog/page/${page}`;
}

export function releaseHref(version: string): string {
  return `/changelog/${version}`;
}

/** A positive integer in plain digits, or null: "2", never "02", "2.5" or "-1". */
export function parsePageParam(raw: string): number | null {
  if (!/^[1-9]\d{0,5}$/.test(raw)) return null;
  const page = Number(raw);
  return page <= CHANGELOG_PAGE_COUNT ? page : null;
}

export function findReleaseIndex(version: string): number {
  return CHANGELOG.findIndex((release) => release.version === version);
}
