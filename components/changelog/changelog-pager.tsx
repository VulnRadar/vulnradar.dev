import Link from "next/link";
import { useTranslations } from "next-intl";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/ui/utils";
import { changelogPageHref } from "@/components/changelog/pagination";

const CELL =
  "inline-flex h-9 min-w-9 items-center justify-center rounded-md border border-border px-2 text-[13px] tabular-nums text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The page numbers to show: the first, the last, and the current one with a
 * neighbour either side, with "gap" where numbers are left out. A history of
 * fifteen pages stays one short row on a phone.
 */
export function pageWindow(
  page: number,
  pageCount: number,
): (number | "gap")[] {
  const wanted = new Set([1, pageCount, page - 1, page, page + 1]);
  const numbers = [...wanted]
    .filter((n) => n >= 1 && n <= pageCount)
    .sort((a, b) => a - b);
  const out: (number | "gap")[] = [];
  numbers.forEach((n, i) => {
    if (i > 0 && n - numbers[i - 1] > 1) out.push("gap");
    out.push(n);
  });
  return out;
}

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
  const t = useTranslations("changelog");
  if (pageCount <= 1) return null;

  return (
    <nav
      aria-label={t("pages")}
      className="mt-5 flex items-center justify-center gap-1.5"
    >
      {/* Read by a screen reader as the position; the numbers show it. */}
      <p className="sr-only">{t("position", { page, total: pageCount })}</p>
      {page > 1 ? (
        <Link
          href={changelogPageHref(page - 1)}
          rel="prev"
          aria-label={t("newerReleases")}
          className={CELL}
        >
          <ChevronLeft aria-hidden="true" className="h-4 w-4" />
        </Link>
      ) : (
        <span aria-hidden="true" className={cn(CELL, "opacity-40")}>
          <ChevronLeft className="h-4 w-4" />
        </span>
      )}
      {pageWindow(page, pageCount).map((entry, i) =>
        entry === "gap" ? (
          <span
            key={`gap-${i}`}
            aria-hidden="true"
            className="px-1 text-[13px] text-muted-foreground"
          >
            ...
          </span>
        ) : (
          <Link
            key={entry}
            href={changelogPageHref(entry)}
            aria-label={t("page", { page: entry })}
            aria-current={entry === page ? "page" : undefined}
            className={cn(
              CELL,
              entry === page && "bg-muted text-foreground hover:bg-muted",
            )}
          >
            {entry}
          </Link>
        ),
      )}
      {page < pageCount ? (
        <Link
          href={changelogPageHref(page + 1)}
          rel="next"
          aria-label={t("olderReleases")}
          className={CELL}
        >
          <ChevronRight aria-hidden="true" className="h-4 w-4" />
        </Link>
      ) : (
        <span aria-hidden="true" className={cn(CELL, "opacity-40")}>
          <ChevronRight className="h-4 w-4" />
        </span>
      )}
    </nav>
  );
}
