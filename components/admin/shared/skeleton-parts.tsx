import type { ReactNode } from "react";
import { cn } from "@/lib/ui/utils";
import { SkeletonBlock } from "@/components/shared/skeleton";

/**
 * The parts the admin panels' loading branches are drawn from, built on the
 * shared skeleton primitives (components/shared/skeleton). A panel's loading
 * branch composes these into the same cards, rows and gaps as its loaded state
 * and wraps the result in the primitives' SkeletonRegion, so nothing moves
 * when the data replaces it.
 *
 * Every part carries the real component's classes (the card's border and
 * overflow, AdminPanelHeader's padding and gaps), because a placeholder that
 * guesses a container is exactly how the layout jumped before. Heights are
 * the loaded line's: a text-base title is 24px, a text-xs subtitle 16px, an
 * h-9 button 36px.
 *
 * `section` is the data-skeleton-section name the loaded component's matching
 * region carries, in the same order, so the structure test can compare them.
 */

/** The admin Card: AdminPanelHeader plus a body, one border, nothing outside. */
export function CardBones({
  section,
  children,
  className,
}: {
  section: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      data-skeleton-section={section}
      className={cn(
        "overflow-hidden rounded-xl border border-border bg-card",
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * AdminPanelHeader: a 32px icon tile, a title over a one-line subtitle, and
 * the action cluster, stacked below sm like the real header. `filterRows` is
 * the control rows the panel hangs under the heading (a search field).
 */
export function PanelHeaderBones({
  actionWidth = 96,
  subtitle = true,
  filterRows = 0,
}: {
  /** Width of the one action button; 0 draws none. */
  actionWidth?: number;
  subtitle?: boolean;
  filterRows?: number;
}) {
  return (
    <div className="space-y-4 border-b border-border/50 px-4 pb-4 pt-5 sm:px-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <SkeletonBlock width={32} height={32} />
          <div className="flex min-w-0 flex-col gap-0.5">
            <SkeletonBlock width={160} height={24} />
            {subtitle && <SkeletonBlock width={288} height={16} />}
          </div>
        </div>
        {actionWidth > 0 && <SkeletonBlock width={actionWidth} height={36} />}
      </div>
      {Array.from({ length: filterRows }).map((_, i) => (
        <SkeletonBlock key={i} width="100%" height={36} />
      ))}
    </div>
  );
}

/** The label-over-value grid every fact panel opens with. */
export function FactGridBones({
  facts,
  className,
}: {
  facts: number;
  className?: string;
}) {
  return (
    <div className={cn("grid grid-cols-2 gap-4 sm:grid-cols-3", className)}>
      {Array.from({ length: facts }).map((_, i) => (
        <div key={i} className="flex flex-col gap-0.5">
          <SkeletonBlock width={72} height={16} />
          <SkeletonBlock width={96} height={20} />
        </div>
      ))}
    </div>
  );
}

/**
 * A divided list of rows inside a card body: a leading tile or avatar, a title
 * line, `lines` text lines, and a trailing pill.
 */
export function DividedRowsBones({
  rows,
  lead = "none",
  lines = 1,
  trailing = true,
  padded = true,
}: {
  rows: number;
  lead?: "tile" | "avatar" | "none";
  lines?: number;
  trailing?: boolean;
  /** Rows of a boxed card list carry px-4/sm:px-5; a flush list does not. */
  padded?: boolean;
}) {
  return (
    <div className="divide-y divide-border/40">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className={cn(
            "flex items-start gap-3 py-4",
            padded && "px-4 sm:px-5",
          )}
        >
          {lead !== "none" && (
            <SkeletonBlock
              width={lead === "avatar" ? 32 : 40}
              height={lead === "avatar" ? 32 : 40}
              className={lead === "avatar" ? "rounded-full" : undefined}
            />
          )}
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <SkeletonBlock width="33%" height={20} />
            {Array.from({ length: lines }).map((_, j) => (
              <SkeletonBlock
                key={j}
                width={j === lines - 1 ? "50%" : "100%"}
                height={16}
              />
            ))}
          </div>
          {trailing && (
            <SkeletonBlock width={64} height={20} className="rounded-full" />
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * A data table's header band and rows, sized the way TableScrollArea and the
 * shared Table lay them out: a 40px header and 56px rows. `from` is the
 * breakpoint the real table appears at. Below it the panel shows a card list
 * instead, so the header band is dropped and every column after the first
 * goes with it, leaving the two-line lead of each card.
 */
export function TableBones({
  rows,
  columns,
  avatar = false,
  from = "sm",
}: {
  rows: number;
  /** Widths of the columns after the first. */
  columns: number[];
  avatar?: boolean;
  from?: "sm" | "md";
}) {
  const showFrom = from === "md" ? "hidden md:block" : "hidden sm:block";
  return (
    <div className="overflow-hidden">
      <div
        className={cn(
          "h-10 items-center gap-4 border-b border-border/50 bg-muted/30 px-4 sm:px-5",
          from === "md" ? "hidden md:flex" : "flex",
        )}
      >
        <SkeletonBlock width={64} height={12} className="flex-1" />
        {columns.map((w, i) => (
          <SkeletonBlock
            key={i}
            width={Math.max(40, w * 0.6)}
            height={12}
            className={cn((i > 0 || from === "md") && showFrom)}
          />
        ))}
      </div>
      <div className="divide-y divide-border/40">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex h-14 items-center gap-4 px-4 sm:px-5">
            {avatar && (
              <SkeletonBlock width={32} height={32} className="rounded-full" />
            )}
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <SkeletonBlock width="60%" height={16} />
              <SkeletonBlock width="35%" height={12} />
            </div>
            {columns.map((w, j) => (
              <SkeletonBlock
                key={j}
                width={w}
                height={16}
                className={cn((j > 0 || from === "md") && showFrom)}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * The Email Logs list: a divided column of rows with a subject over a
 * recipient line, the absolute stamp (sm and up), a status pill and the 32px
 * View button. Flush under the panel header like the loaded list, with the
 * same top rule.
 */
export function LogRowsBones({ rows }: { rows: number }) {
  return (
    <div className="divide-y divide-border/40 border-t border-border/50">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="flex items-center justify-between gap-x-3 px-4 py-3 sm:px-5"
        >
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <SkeletonBlock width="60%" height={20} />
            <SkeletonBlock width="35%" height={16} />
          </div>
          <SkeletonBlock width={120} height={16} className="hidden sm:block" />
          <SkeletonBlock width={72} height={22} className="rounded-full" />
          <SkeletonBlock width={64} height={32} />
        </div>
      ))}
    </div>
  );
}
