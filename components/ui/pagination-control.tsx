"use client";

import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from "lucide-react";
import { useId, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/ui/utils";
import { toggles } from "@/lib/ui/animations";

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100];

/**
 * One of the four arrows. Disabled is aria-disabled plus a no-op guard rather
 * than the `disabled` attribute: a disabled button drops out of the tab order,
 * so a keyboard user who activated "Next page" onto the last page had the
 * focused button vanish from under them and landed on <body>.
 */
export function PageArrowButton({
  disabled,
  onActivate,
  label,
  className,
  children,
}: {
  disabled: boolean;
  onActivate: () => void;
  label: string;
  /** Only for what an arrow hides on a phone (first and last page). */
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={cn(
        "h-11 w-11 sm:h-8 sm:w-8 rounded-md flex items-center justify-center border border-border/40 transition-colors duration-100 ease-out",
        className,
        disabled
          ? "text-muted-foreground/30 cursor-not-allowed bg-muted/10"
          : "text-muted-foreground hover:text-foreground hover:bg-muted/50 hover:border-border/60",
      )}
      aria-disabled={disabled}
      onClick={() => {
        if (!disabled) onActivate();
      }}
      aria-label={label}
    >
      {children}
    </button>
  );
}

interface PaginationControlProps {
  currentPage: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  /** Current page size. When provided, renders a per-page selector. */
  pageSize?: number;
  /** Called when the user picks a new page size. Reset page to 1 in the handler. */
  onPageSizeChange?: (size: number) => void;
  /** Total item count – used for the "Showing X–Y of Z" label. */
  totalItems?: number;
  className?: string;
}

export function PaginationControl({
  currentPage,
  totalPages,
  onPageChange,
  pageSize,
  onPageSizeChange,
  totalItems,
  className,
}: PaginationControlProps) {
  const showSizeSelector =
    pageSize !== undefined && onPageSizeChange !== undefined;
  const sizeLabelId = useId();
  const t = useTranslations("common");

  function getVisiblePages() {
    const pages: (number | "ellipsis")[] = [];
    if (totalPages <= 5) {
      for (let i = 1; i <= totalPages; i++) pages.push(i);
    } else {
      pages.push(1);
      if (currentPage > 3) pages.push("ellipsis");
      const start = Math.max(2, currentPage - 1);
      const end = Math.min(totalPages - 1, currentPage + 1);
      for (let i = start; i <= end; i++) pages.push(i);
      if (currentPage < totalPages - 2) pages.push("ellipsis");
      pages.push(totalPages);
    }
    return pages;
  }

  const visiblePages = getVisiblePages();

  // "Showing X to Y of Z" label
  const rangeLabel = (() => {
    if (totalItems === undefined || pageSize === undefined)
      return t("paginationPageOf", { page: currentPage, total: totalPages });
    const from = (currentPage - 1) * pageSize + 1;
    const to = Math.min(currentPage * pageSize, totalItems);
    return t("paginationRange", { from, to, total: totalItems });
  })();

  // Hide the whole thing only when there isn't enough content for even the
  // SMALLEST page size to paginate. Otherwise keep the size selector visible
  // even on a single page: a user who bumped the size up (e.g. 25 with 24
  // results, collapsing to one page) must still be able to drop it back to 10,
  // which would page again. Hiding the selector there stranded them until a
  // full refresh. The page-navigation arrows below stay gated on totalPages>1.
  const minPageSize = PAGE_SIZE_OPTIONS[0];
  const nothingToPage =
    totalPages <= 1 &&
    (!showSizeSelector ||
      totalItems === undefined ||
      totalItems <= minPageSize);
  if (nothingToPage) return null;

  return (
    <nav
      aria-label={t("paginationLabel")}
      className={cn(
        "flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3",
        className,
      )}
    >
      {/* Announces the range after every page or size change. The visible copy
          beside the size buttons is aria-hidden so it is not read twice. */}
      <span role="status" className="sr-only">
        {rangeLabel}
      </span>
      {/* Left: per-page selector */}
      {showSizeSelector && (
        <div className="flex items-center gap-2">
          <span
            id={sizeLabelId}
            className="text-[11px] text-muted-foreground font-medium uppercase tracking-wider"
          >
            {t("paginationShow")}
          </span>
          <div
            role="group"
            aria-labelledby={sizeLabelId}
            className="flex items-center rounded-lg border border-border/40 bg-muted/20 p-0.5"
          >
            {PAGE_SIZE_OPTIONS.map((size) => (
              <button
                key={size}
                type="button"
                aria-label={t("paginationShowPerPage", { size })}
                onClick={() => {
                  if (size !== pageSize) onPageSizeChange(size);
                }}
                className={cn(
                  "h-7 min-w-9 px-2 rounded-md text-xs font-medium",
                  // `transition-all` here animated min-width too, so the whole
                  // segmented group visibly re-flowed on every size change.
                  toggles.control,
                  size === pageSize
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/50",
                )}
                aria-pressed={size === pageSize}
              >
                {size}
              </button>
            ))}
          </div>
          <span
            aria-hidden="true"
            className="text-[11px] text-muted-foreground"
          >
            {rangeLabel}
          </span>
        </div>
      )}

      {/* Right: page navigation. Wraps because the row is four arrow buttons
          plus up to seven number slots, about 388px, against a 343px phone
          viewport: without it /history and /assets grew a horizontal page
          scroll as soon as a user passed 50 scans.

          Every control in it is 44px on touch and drops back to 32px from
          sm up. At 32px square with 4px between them, the four arrows were
          under the minimum tap target and close enough together that
          "next page" and "last page" were easy to confuse on a phone; the
          row already wraps, so the extra height costs nothing but space. */}
      {totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-center gap-1">
          <PageArrowButton
            disabled={currentPage <= 1}
            onActivate={() => onPageChange(1)}
            label={t("paginationFirst")}
            className="max-sm:hidden"
          >
            <ChevronsLeft className="h-4 w-4" />
          </PageArrowButton>
          <PageArrowButton
            disabled={currentPage <= 1}
            onActivate={() => onPageChange(currentPage - 1)}
            label={t("paginationPrevious")}
          >
            <ChevronLeft className="h-4 w-4" />
          </PageArrowButton>

          {/* Page numbers */}
          <div className="flex items-center gap-0.5 mx-1">
            {visiblePages.map((p, i) =>
              p === "ellipsis" ? (
                <span
                  key={`ellipsis-${i}`}
                  className="max-sm:hidden w-11 sm:w-8 text-center text-xs text-muted-foreground/50 select-none"
                >
                  ...
                </span>
              ) : (
                <button
                  key={p}
                  type="button"
                  className={cn(
                    "h-11 min-w-11 sm:h-8 sm:min-w-8 px-2 rounded-md text-xs font-medium",
                    toggles.control,
                    p === currentPage
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "max-sm:hidden text-muted-foreground hover:text-foreground hover:bg-muted/50",
                  )}
                  onClick={() => onPageChange(p)}
                  aria-label={t("paginationPage", { page: p })}
                  aria-current={p === currentPage ? "page" : undefined}
                >
                  {p}
                </button>
              ),
            )}
          </div>
          {/* The numbers collapse to the current page on a phone, so the page count has to be said. */}
          <span className="mr-1 text-xs text-muted-foreground sm:hidden">
            {t("paginationOf", { total: totalPages })}
          </span>

          <PageArrowButton
            disabled={currentPage >= totalPages}
            onActivate={() => onPageChange(currentPage + 1)}
            label={t("paginationNext")}
          >
            <ChevronRight className="h-4 w-4" />
          </PageArrowButton>
          <PageArrowButton
            disabled={currentPage >= totalPages}
            onActivate={() => onPageChange(totalPages)}
            label={t("paginationLast")}
            className="max-sm:hidden"
          >
            <ChevronsRight className="h-4 w-4" />
          </PageArrowButton>
        </div>
      )}
    </nav>
  );
}

/**
 * Hook for client-side pagination.
 * Returns the current slice of items and pagination metadata.
 */
export function usePagination<T>(items: T[], pageSize: number = 10) {
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  return {
    totalPages,
    getPage: (page: number) => {
      const clamped = Math.max(1, Math.min(page, totalPages));
      const start = (clamped - 1) * pageSize;
      return items.slice(start, start + pageSize);
    },
  };
}
