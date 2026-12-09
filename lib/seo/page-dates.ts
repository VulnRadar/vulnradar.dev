import PAGE_DATES from "@/lib/seo/checks-last-modified.generated.json";

/**
 * The date a data-driven page last changed, `YYYY-MM-DD`. Written by the
 * build:knowledge compiler, which moves it only when the hash of what the page
 * renders moves (scripts/knowledge/seo-last-modified.mjs). Keyed by check id
 * or by path ("/checks", "/checks/category/<category>", "/alternatives/<slug>").
 * Undefined for a page the compiler has not seen, never a guess.
 */
export function pageDate(key: string): string | undefined {
  return (PAGE_DATES as Record<string, { lastModified: string } | undefined>)[
    key
  ]?.lastModified;
}
