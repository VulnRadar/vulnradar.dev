import type { CSSProperties, ReactNode } from "react";
import { StillLoading } from "@/components/shared/still-loading";
import { cn } from "@/lib/ui/utils";

/**
 * Skeleton primitives, built once (owner: "fix all skeleton loading in v4,
 * they are kinda bad"; the app-wide rebuild is wave 8f7).
 *
 * What was wrong with the old ones: a placeholder was a guess. Every page drew
 * its own `h-4` bars, so the loaded page was a different height and the whole
 * layout jumped when the data arrived. The rule here is that a block's height
 * comes from a prop the caller sets from the REAL component's line height
 * (a 15px stat number at leading-tight is 19px, so `valueHeight={19}`), never
 * from a default that happens to look about right.
 *
 * Every block is `bg-muted` with `motion-safe:animate-pulse`, so
 * prefers-reduced-motion gets a still tint, not a pulse. Blocks carry no text:
 * `SkeletonRegion` is the one accessible announcement for the whole area
 * (role status, aria-busy, a hidden label such as "Loading scan history"), and
 * it hides the drawing from assistive tech.
 *
 * The primitives stand in for a REGION that is waiting for data. They never
 * draw page chrome (tests/components/skeleton-drift.test.ts).
 */

/** A number is pixels; a string is any CSS length (`"60%"`, `"8rem"`). */
type Size = number | string;

function px(value: Size | undefined): string | undefined {
  if (value === undefined) return undefined;
  return typeof value === "number" ? `${value}px` : value;
}

/** One still-or-pulsing block. The unit every other primitive is made of. */
export function SkeletonBlock({
  width,
  height,
  className,
  style,
}: {
  width?: Size;
  height?: Size;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "block max-w-full shrink-0 rounded-md bg-muted motion-safe:animate-pulse",
        className,
      )}
      style={{ width: px(width), height: px(height), ...style }}
    />
  );
}

/**
 * A bone inside a real text element, so no line height is typed by hand. With
 * children (the real static copy, or a stand-in the length of the data) it
 * takes the same lines at every width and font as the loaded text; with a
 * `width` it is exactly one line of that width.
 */
export function SkeletonText({
  children,
  width,
}: {
  children?: ReactNode;
  width?: number | string;
}) {
  const oneLine = width !== undefined;
  return (
    <span
      aria-hidden
      className={cn(
        "select-none rounded-md bg-muted motion-safe:animate-pulse",
        oneLine
          ? "inline-block max-w-full align-top"
          : "box-decoration-clone text-transparent",
      )}
      style={
        oneLine
          ? { width: typeof width === "number" ? `${width}px` : width }
          : undefined
      }
    >
      {oneLine ? "\u00a0" : children}
    </span>
  );
}

/**
 * The real control or line, kept for its size and drawn as one bone, for a
 * thing whose words are static but which does nothing yet.
 */
export function SkeletonGhost({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      inert
      className={cn(
        "inline-flex max-w-full rounded-md bg-muted text-transparent motion-safe:animate-pulse *:invisible",
        className,
      )}
    >
      {children}
    </span>
  );
}

/**
 * The region that is waiting. role="status" with aria-busy tells a screen
 * reader something is loading, the hidden label says what, and the drawing is
 * hidden from the accessibility tree. After eight seconds it also says, in
 * words, that it is still waiting (`StillLoading`), outside the hidden
 * drawing so it is announced.
 */
export function SkeletonRegion({
  label,
  children,
  className,
}: {
  /** "Loading scan history": what is loading, in the page's language. */
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div role="status" aria-busy="true" className={className}>
      <span className="sr-only">{label}</span>
      {/* inert: a skeleton drawn from the real markup holds real links. */}
      <div aria-hidden inert>
        {children}
      </div>
      <StillLoading />
    </div>
  );
}

/**
 * A panel-shaped container: the radius and tone of CLAUDE.md's "Panel tones",
 * with the padding the real panel has (`p-4 sm:p-5`). `nested` is the quieter
 * panel-inside-a-panel tone.
 */
export function SkeletonPanel({
  children,
  nested = false,
  className,
}: {
  children?: ReactNode;
  nested?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-xl border p-4 sm:p-5",
        nested ? "border-border/50 bg-card/50" : "border-border bg-card",
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * A list row: an optional leading box, one or more stacked text lines, and
 * trailing cells. `lineHeight` is the real line's height in px; `lines` are the
 * widths of each line.
 */
export function SkeletonRow({
  lineHeight,
  lines = ["60%"],
  lineGap = 6,
  lead,
  trailing,
  className,
}: {
  lineHeight: number;
  lines?: Size[];
  /** px between stacked lines. */
  lineGap?: number;
  /** Side of the leading square, in px. */
  lead?: number;
  /** Widths of trailing cells, vertically centred on the row. */
  trailing?: Size[];
  className?: string;
}) {
  return (
    <div className={cn("flex items-center gap-3", className)}>
      {lead !== undefined && <SkeletonBlock width={lead} height={lead} />}
      <div
        className="flex min-w-0 flex-1 flex-col"
        style={{ gap: `${lineGap}px` }}
      >
        {lines.map((w, i) => (
          <SkeletonBlock key={i} width={w} height={lineHeight} />
        ))}
      </div>
      {trailing?.map((w, i) => (
        <SkeletonBlock key={i} width={w} height={lineHeight} />
      ))}
    </div>
  );
}

/**
 * One entry of a StatSummary legend or a stat legend: a number over (on
 * a phone) or beside (from sm up) its label. Heights default to the loaded
 * line's: a 15px number at leading-tight is 19px, a 13px label at
 * leading-snug is 18px.
 */
export function SkeletonStatCell({
  valueWidth = 32,
  labelWidth = 80,
  valueHeight = 19,
  labelHeight = 18,
  className,
}: {
  valueWidth?: Size;
  labelWidth?: Size;
  valueHeight?: number;
  labelHeight?: number;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "flex flex-col gap-px sm:flex-row sm:items-baseline sm:gap-1.5",
        className,
      )}
    >
      <SkeletonBlock width={valueWidth} height={valueHeight} />
      <SkeletonBlock width={labelWidth} height={labelHeight} />
    </span>
  );
}

export interface SkeletonColumn {
  width: Size;
  /** Dropped below sm, the way the real table's `.hp` cells are. */
  hideOnPhone?: boolean;
}

/**
 * A table row. From sm up the columns sit side by side and the first takes the
 * remaining width; on a phone the row stacks like `.table.stack`: the first
 * column on the left and the second on the right of one line, every
 * `hideOnPhone` column dropped, so the placeholder has the shape the real row
 * collapses into.
 */
export function SkeletonTableRow({
  columns,
  lineHeight,
  className,
}: {
  columns: SkeletonColumn[];
  lineHeight: number;
  className?: string;
}) {
  return (
    <div className={cn("flex items-center gap-4 px-4 py-3", className)}>
      {columns.map((col, i) => (
        <div
          key={i}
          className={cn(
            i === 0 ? "min-w-0 flex-1" : "shrink-0",
            col.hideOnPhone && "hidden sm:block",
            // Past the second, nothing fits beside the first two on a phone.
            i > 1 && "hidden sm:block",
          )}
        >
          <SkeletonBlock
            width={i === 0 ? "70%" : col.width}
            height={lineHeight}
          />
        </div>
      ))}
    </div>
  );
}

/** A chart area: one block of the chart's real plot height. */
export function SkeletonChart({
  height,
  className,
}: {
  /** The plot's height in px, from the real chart. */
  height: number;
  className?: string;
}) {
  return (
    <SkeletonBlock
      width="100%"
      height={height}
      className={cn("rounded-lg", className)}
    />
  );
}

/** A round avatar beside one or two text lines (a user, a team member). */
export function SkeletonAvatarLine({
  size = 32,
  lineHeight,
  lines = ["8rem", "5rem"],
  className,
}: {
  size?: number;
  lineHeight: number;
  lines?: Size[];
  className?: string;
}) {
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <SkeletonBlock width={size} height={size} className="rounded-full" />
      <div className="flex min-w-0 flex-col gap-1.5">
        {lines.map((w, i) => (
          <SkeletonBlock key={i} width={w} height={lineHeight} />
        ))}
      </div>
    </div>
  );
}

/**
 * Real panels as a loading picture, for a page the server already read the
 * data of: every word and icon hidden, the smallest boxes drawn as bones. Goes
 * on a wrapper inside a SkeletonRegion.
 */
export const SKELETON_BLANK = cn(
  "[&_*]:text-transparent! [&_svg]:invisible",
  "[&_:not(:has(*)):not(:empty)]:rounded [&_:not(:has(*)):not(:empty)]:bg-muted!",
  "[&_:has(>svg)]:bg-muted! [&_[role=img]]:bg-muted!",
  "motion-safe:animate-pulse",
);
