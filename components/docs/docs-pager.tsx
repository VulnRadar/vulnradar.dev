"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useDocsText } from "./docs-context";
import { docsPageContext } from "./docs-nav";

/**
 * "Docs / Use VulnRadar / Teams". Three levels say which audience's shelf the
 * page is on, above the fold, without scrolling to find the heading. The
 * middle crumb links the docs home, where the three shelves are laid out; the
 * current label wraps rather than truncates. text-xs puts a bare link at 16px,
 * so the padding is on the link and the negative margin keeps the row as tall
 * as it was; the li is a flex item of the ol, so the margins stay inside.
 */
export function DocsBreadcrumb() {
  const pathname = usePathname();
  const t = useDocsText();
  const { current, section } = docsPageContext(pathname);
  if (!current || current.href === "/docs") return null;

  return (
    <nav aria-label={t("Breadcrumb")} className="mb-4">
      <ol className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <li>
          <Link
            href="/docs"
            className="-my-1.5 block rounded-sm py-1.5 hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t("Docs")}
          </Link>
        </li>
        <li aria-hidden="true">/</li>
        {section && (
          <>
            <li>
              <Link
                href="/docs"
                className="-my-1.5 block rounded-sm py-1.5 hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              >
                {t(section.title)}
              </Link>
            </li>
            <li aria-hidden="true">/</li>
          </>
        )}
        <li>
          <span aria-current="page" className="text-foreground">
            {t(current.label)}
          </span>
        </li>
      </ol>
    </nav>
  );
}

/**
 * Previous/next within the section. Docs pages that nobody links to do not get
 * read, and the sidebar alone does not tell you what comes after this page.
 * At the end of a path there is no next page in it, so the card says the path
 * is done and offers the first guide that follows.
 */
export function DocsPager() {
  const pathname = usePathname();
  const t = useDocsText();
  const { previous, next, continueWith } = docsPageContext(pathname);
  const forward = next ?? continueWith;
  if (!previous && !forward) return null;

  return (
    <nav
      aria-label={t("Documentation pages")}
      className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-2"
    >
      {previous ? (
        <Link
          href={previous.href}
          rel="prev"
          className="group flex flex-col gap-1 rounded-lg border border-border/50 p-4 transition-colors hover:border-primary/30 hover:bg-muted/30 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <ChevronLeft className="h-3 w-3" aria-hidden="true" />
            {t("Previous")}
          </span>
          <span className="text-sm font-medium text-foreground group-hover:text-primary">
            {t(previous.label)}
          </span>
        </Link>
      ) : (
        <span aria-hidden="true" className="hidden sm:block" />
      )}

      {forward && (
        <Link
          href={forward.href}
          rel="next"
          className="group flex flex-col gap-1 rounded-lg border border-border/50 p-4 text-right transition-colors hover:border-primary/30 hover:bg-muted/30 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring sm:col-start-2"
        >
          <span className="flex items-center justify-end gap-1 text-xs text-muted-foreground">
            {next ? t("Next") : t("You finished this path.")}
            <ChevronRight className="h-3 w-3" aria-hidden="true" />
          </span>
          <span className="text-sm font-medium text-foreground group-hover:text-primary">
            {next
              ? t(forward.label)
              : t("Continue with {page}", { page: t(forward.label) })}
          </span>
        </Link>
      )}
    </nav>
  );
}
