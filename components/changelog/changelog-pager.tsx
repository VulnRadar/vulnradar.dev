import Link from "next/link";
import { changelogPageHref } from "@/components/changelog/pagination";

const LINK_CLASS =
  "inline-flex h-10 items-center rounded-md border border-border/60 px-4 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";

/**
 * Newer and older pages of the history, as plain links.
 *
 * rel="prev" and rel="next" are on the anchors as well as in the page head,
 * so the sequence is readable from the body for anything that does not look
 * at the head. "Newer" is prev: page 1 holds the latest releases.
 */
export function ChangelogPager({
  page,
  pageCount,
}: {
  page: number;
  pageCount: number;
}) {
  if (pageCount <= 1) return null;

  return (
    <nav
      aria-label="Changelog pages"
      className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border/50 pt-6"
    >
      {page > 1 ? (
        <Link
          href={changelogPageHref(page - 1)}
          rel="prev"
          className={LINK_CLASS}
        >
          Newer releases
        </Link>
      ) : (
        <span aria-hidden="true" />
      )}
      <p className="text-xs tabular-nums text-muted-foreground">
        Page {page} of {pageCount}
      </p>
      {page < pageCount ? (
        <Link
          href={changelogPageHref(page + 1)}
          rel="next"
          className={LINK_CLASS}
        >
          Older releases
        </Link>
      ) : (
        <span aria-hidden="true" />
      )}
    </nav>
  );
}
