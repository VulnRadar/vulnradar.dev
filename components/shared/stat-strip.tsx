import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import type { StatTone } from "@/components/shared/stat-icon";
import { SkeletonBlock, SkeletonStatCell } from "@/components/shared/skeleton";

/**
 * The calm stat line: independent counts as one quiet row.
 *
 * "Independent" is the point. Numbers that are PARTS OF A WHOLE (clean,
 * warnings, exploitable) belong in `StatSummary`, which draws the proportion.
 * This is for counts that have nothing to do with each other (scans run, hosts
 * covered, API keys), where a bar would claim a relationship that is not there.
 *
 * It replaces the joined strip of bordered cells, each with a 24px coloured
 * number and an icon in a coloured square, that the owner twice called
 * horrible on the shared-reports and email-log pages (ledger 6k17): 15px
 * semibold foreground numbers, muted labels, no per-number colour and no icon.
 * A row of big, individually coloured numbers reads as an alarm panel even when
 * nothing is wrong, and the colour was carrying no information the label did
 * not already carry. tests/repo/no-coloured-stat-rows.test.ts keeps it out.
 *
 * Below sm the line becomes two columns with the number above its label, so a
 * label that needs two lines wraps inside its own column instead of pushing
 * the next count off the row.
 *
 * `size="sm"` is the compact in-panel line and `size="md"` the page-opening
 * one; they differ in padding only, since the numbers are the same 15px.
 */
export interface StatStripItem {
  /** Numbers are locale-formatted; strings are printed verbatim. */
  value: string | number;
  label: string;
  /**
   * @deprecated The calm line carries no icon. Accepted so callers keep
   * compiling; drop it when you next touch the call site.
   */
  icon?: LucideIcon;
  /**
   * @deprecated The calm line has no per-number colour. Accepted and ignored
   * so callers owned by other clusters keep building; drop it in your own
   * change.
   */
  iconTone?: StatTone;
  /**
   * @deprecated Same as `iconTone`: accepted and ignored.
   */
  textTone?: string;
  /**
   * Makes the count a real button. The admin panels use this to filter the
   * table rendered below the line by the count that was clicked, so it has to
   * be focusable and expose its pressed state, not just take a click on a div.
   */
  onClick?: () => void;
  /** Pressed state for an `onClick` count. Ignored without one. */
  active?: boolean;
  /** Makes the count a link to where its rows are listed. */
  href?: string;
  /**
   * A line under the count saying what it counts, for a number that reads as
   * more than it is ("critical and high" is the latest scan per host, not
   * every finding ever made).
   */
  note?: string;
}

const LINE_CLASS =
  "grid grid-cols-2 gap-x-4 gap-y-3 px-1 text-xs sm:flex sm:flex-wrap sm:items-baseline sm:gap-x-6 sm:gap-y-2 sm:text-[13px]";

const SIZE_CLASS = { md: "py-3.5", sm: "py-2.5" } as const;

export function StatStrip({
  items,
  size = "md",
  bordered = true,
  className,
}: {
  items: StatStripItem[];
  size?: "sm" | "md";
  /** Draw the hairline under the line. Off when it is the top row of a card
   *  that already has its own edge (the dashboard pairs it with a sparkline). */
  bordered?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        LINE_CLASS,
        SIZE_CLASS[size],
        bordered && "border-b border-border",
        className,
      )}
    >
      {items.map((item) => {
        const head = (
          <>
            <span className="text-[15px] font-semibold leading-tight tabular-nums text-foreground">
              {typeof item.value === "number"
                ? item.value.toLocaleString()
                : item.value}
            </span>
            {/* Wraps rather than truncating: our own caption, known and
                short, so clipping it destroys meaning and buys nothing. */}
            <span className="leading-snug text-muted-foreground">
              {item.label}
            </span>
          </>
        );
        const row =
          "flex min-w-0 flex-col gap-px text-left sm:flex-row sm:items-baseline sm:gap-1.5";
        const inner = item.note ? (
          <>
            <span className={row}>{head}</span>
            <span className="leading-snug text-muted-foreground">
              {item.note}
            </span>
          </>
        ) : (
          head
        );
        const cell = item.note
          ? "flex min-w-0 flex-col gap-0.5 text-left"
          : row;
        const control = cn(
          // Padding on the control with the negative margin giving the
          // room back, so the target is 24px tall and the line does not
          // grow (CLAUDE.md, "Target size").
          "-mx-2 -my-1 rounded-md px-2 py-1 transition-colors hover:bg-muted/40",
          focus.ring,
        );
        if (item.href) {
          return (
            <Link
              key={item.label}
              href={item.href}
              className={cn(cell, control)}
            >
              {inner}
            </Link>
          );
        }
        return item.onClick ? (
          <button
            key={item.label}
            type="button"
            onClick={item.onClick}
            aria-pressed={item.active}
            className={cn(cell, control, item.active && "bg-muted/60")}
          >
            {inner}
          </button>
        ) : (
          <span key={item.label} className={cell}>
            {inner}
          </span>
        );
      })}
    </div>
  );
}

/**
 * Loading placeholder for a StatStrip. Lives beside the real thing on purpose:
 * pages used to hand-roll their own copy of the strip, so the loading state
 * could stop matching the loaded state without anyone noticing
 * (tests/components/skeleton-drift.test.ts).
 *
 * Its cells are the shared SkeletonStatCell, whose block heights are the
 * loaded line's (a 15px number at leading-tight is 19px, a 13px caption at
 * leading-snug is 18px).
 */
export function StatStripSkeleton({
  cells = 4,
  size = "md",
  bordered = true,
  withNote = false,
  className,
}: {
  cells?: number;
  /** Reserves the second line a cell with a `note` has. */
  withNote?: boolean;
  size?: "sm" | "md";
  /** Mirrors StatStrip's own prop, so the dashboard's unbordered strip can
   *  draw its placeholder the same way. */
  bordered?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        LINE_CLASS,
        SIZE_CLASS[size],
        bordered && "border-b border-border",
        className,
      )}
      aria-hidden
    >
      {Array.from({ length: cells }).map((_, i) =>
        withNote ? (
          <span key={i} className="flex min-w-0 flex-col gap-0.5">
            <SkeletonStatCell />
            <SkeletonBlock width={112} height={18} />
          </span>
        ) : (
          <SkeletonStatCell key={i} />
        ),
      )}
    </div>
  );
}
