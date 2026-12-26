import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import { SkeletonBlock, SkeletonText } from "@/components/shared/skeleton";

/**
 * Numbers that are PARTS OF A WHOLE: the total as text, a thin proportional
 * bar, and a legend of dot, count and label per part (ledger 6k10 and 6k17).
 * Shared reports ("5 links live: 2 clean, 2 warnings, 1 exploitable") and the
 * scan result's severity strip.
 *
 * It exists because the alternative, a row of big individually coloured
 * numbers, was called horrible twice by the owner. The colour is still here,
 * but on a 6px bar and an 8px dot, where it says which part is which, and the
 * numbers stay in the foreground colour where they can be read. Numbers that
 * have nothing to do with each other do not belong here: use `StatStrip`.
 *
 * `layout="summary"` is the page-opening block: total text, bar and legend.
 * `layout="strip"` is the severity meter of the result card: no total, the
 * bar above an inline legend of dot, count and label that wraps as needed.
 *
 * The bar is aria-hidden and decorative: the total and the legend are the
 * accessible text, and a legend entry with `href` or `onClick` is a real link
 * or button (they filter lists).
 *
 * A part at zero keeps its row with a muted, hollow dot, so the legend never
 * changes shape as the data does. A part with `inBar: false` (info, which is
 * not a problem) is in the legend but never in the bar.
 */
export type StatSummaryTone =
  | "severity-critical"
  | "severity-high"
  | "severity-medium"
  | "severity-low"
  | "severity-info"
  | "success"
  | "warning"
  | "destructive"
  | "primary"
  | "ok"
  | "warn";

export interface StatSummaryPart {
  key: string;
  label: string;
  count: number;
  tone: StatSummaryTone;
  /** Makes the legend entry a link. */
  href?: string;
  /** Makes the legend entry a button (a filter on the list below). */
  onClick?: () => void;
  /** Pressed state for an `onClick` entry. */
  active?: boolean;
  /** False keeps the part in the legend and out of the bar. Default true. */
  inBar?: boolean;
}

/** Whole class strings: Tailwind only emits what it can read. `ok` and
 *  `warn` are the mockups' names for the success and warning tokens. */
const TONE_BG: Record<StatSummaryTone, string> = {
  "severity-critical": "bg-[hsl(var(--severity-critical))]",
  "severity-high": "bg-[hsl(var(--severity-high))]",
  "severity-medium": "bg-[hsl(var(--severity-medium))]",
  "severity-low": "bg-[hsl(var(--severity-low))]",
  "severity-info": "bg-[hsl(var(--severity-info))]",
  success: "bg-[hsl(var(--success))]",
  ok: "bg-[hsl(var(--success))]",
  warning: "bg-[hsl(var(--warning))]",
  warn: "bg-[hsl(var(--warning))]",
  destructive: "bg-destructive",
  primary: "bg-primary",
};

/** Five equal columns on a phone, a wrapping row from sm up. */
const STRIP_LEGEND =
  "grid grid-cols-5 gap-x-2 gap-y-1 sm:flex sm:flex-wrap sm:gap-x-4";

/** Parts drawn in the bar: above zero, and not left out. */
function barParts(parts: StatSummaryPart[]): StatSummaryPart[] {
  return parts.filter((p) => p.inBar !== false && p.count > 0);
}

/**
 * Each barred part's share of the bar, in percent, summing to 100. Exported
 * for the test: the bar itself uses flex-grow, not these numbers, so the 2px
 * gaps come out of the segments instead of overflowing the track.
 */
export function barShares(
  parts: StatSummaryPart[],
): { key: string; percent: number }[] {
  const drawn = barParts(parts);
  const sum = drawn.reduce((n, p) => n + p.count, 0);
  return drawn.map((p) => ({ key: p.key, percent: (p.count / sum) * 100 }));
}

function Dot({ part }: { part: StatSummaryPart }) {
  return (
    <span
      aria-hidden
      className={cn(
        "size-2 shrink-0 rounded-full",
        part.count === 0
          ? "bg-transparent ring-[1.5px] ring-inset ring-muted-foreground/50"
          : TONE_BG[part.tone],
      )}
    />
  );
}

function LegendEntry({
  part,
  layout,
}: {
  part: StatSummaryPart;
  layout: "summary" | "strip";
}) {
  const zero = part.count === 0;
  const strip = layout === "strip";
  const body = (
    <>
      <span className="flex items-center gap-1.5">
        <Dot part={part} />
        <b
          className={cn(
            "font-semibold tabular-nums",
            zero ? "text-muted-foreground" : "text-foreground",
            "text-[13px]",
          )}
        >
          {part.count.toLocaleString()}
        </b>
      </span>
      {/* break-keep: a two-character Japanese label broke in the middle. */}
      <span className="break-keep">{part.label}</span>
    </>
  );
  // The strip is five equal columns on a phone with the number over the
  // label, and a row of dot, count and label from sm up.
  const cls = cn(
    "flex min-w-0 items-center gap-1.5",
    strip && "max-sm:flex-col max-sm:items-start max-sm:gap-1",
  );
  const interactive = cn(
    // Padding on the control, negative margin returning the room: the target
    // is 24px tall and the legend does not grow.
    "-mx-1.5 -my-0.5 min-h-6 rounded-md px-1.5 py-0.5 text-left transition-colors hover:bg-muted/40",
    // A count that filters a list is the primary control of its card, so it
    // is 44px tall on a phone; the negative margin hands the room back.
    strip && "max-sm:-my-1 max-sm:min-h-11 max-sm:py-1",
    focus.ring,
    part.active && "bg-muted/60",
  );
  if (part.href) {
    return (
      <li data-part={part.key} className="min-w-0">
        <Link href={part.href} className={cn(cls, interactive)}>
          {body}
        </Link>
      </li>
    );
  }
  if (part.onClick) {
    return (
      <li data-part={part.key} className="min-w-0">
        <button
          type="button"
          onClick={part.onClick}
          aria-pressed={part.active}
          className={cn(cls, interactive, "w-full")}
        >
          {body}
        </button>
      </li>
    );
  }
  return (
    <li data-part={part.key} className="min-w-0">
      <span className={cls}>{body}</span>
    </li>
  );
}

export function StatSummary({
  parts,
  layout = "summary",
  total,
  totalLabel,
  emptyNote,
  bordered = true,
  label,
  hint,
  className,
  "data-tour": dataTour,
}: {
  parts: StatSummaryPart[];
  layout?: "summary" | "strip";
  /** The total as a number. Defaults to the sum of every part, info included. */
  total?: number;
  /** The total's words, after the number: "links live", "scans". Summary only. */
  totalLabel?: string;
  /**
   * What to say when no part is drawn in the bar, which is good news for the
   * severity strip: the bar turns green and this reads "Nothing above info".
   * Without it an all-zero bar is just the empty track.
   */
  emptyNote?: ReactNode;
  /** The hairline under a summary. Off inside a card that has its own edge. */
  bordered?: boolean;
  /** Names the block for a screen reader ("Findings by severity"). */
  label?: string;
  /** An explainer drawn at the end of the bar, such as an (i) hint. */
  hint?: ReactNode;
  className?: string;
  "data-tour"?: string;
}) {
  const strip = layout === "strip";
  const drawn = barParts(parts);
  const sum = total ?? parts.reduce((n, p) => n + p.count, 0);
  const nothing = drawn.length === 0 && emptyNote != null;

  const bar = (
    <div
      aria-hidden
      className={cn(
        "flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-muted",
        !strip && "max-w-[420px]",
      )}
    >
      {nothing ? (
        <span className={cn("flex-1", TONE_BG.success)} />
      ) : (
        drawn.map((p) => (
          <span
            key={p.key}
            className={TONE_BG[p.tone]}
            // Proportional by flex-grow with a zero basis, so the 2px gaps are
            // taken out of the segments and the bar never overflows.
            style={{ flex: `${p.count} 1 0%` }}
          />
        ))
      )}
    </div>
  );

  const legend = (
    <ul
      className={cn(
        "m-0 list-none p-0 text-[13px] text-muted-foreground",
        strip
          ? STRIP_LEGEND
          : "grid grid-cols-2 gap-x-4 gap-y-1.5 sm:col-start-2 sm:grid-cols-4",
      )}
    >
      {parts.map((p) => (
        <LegendEntry key={p.key} part={p} layout={layout} />
      ))}
    </ul>
  );

  if (strip) {
    return (
      <div
        role={label ? "group" : undefined}
        aria-label={label}
        data-tour={dataTour}
        className={cn("grid min-w-0 gap-y-2.5", className)}
      >
        {hint ? (
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">{bar}</div>
            {hint}
          </div>
        ) : (
          bar
        )}
        {legend}
        {nothing && (
          <p className="m-0 text-[12.5px] text-[hsl(var(--success))]">
            {emptyNote}
          </p>
        )}
      </div>
    );
  }

  return (
    <div
      className={cn(
        "grid grid-cols-1 items-center gap-x-5 gap-y-2.5 px-1 pb-4 pt-3.5 sm:grid-cols-[auto_minmax(0,1fr)]",
        bordered && "border-b border-border",
        className,
      )}
    >
      <p className="m-0 text-sm text-muted-foreground sm:whitespace-nowrap">
        <b className="mr-1 text-lg font-semibold tabular-nums text-foreground">
          {sum.toLocaleString()}
        </b>
        {totalLabel}
      </p>
      {bar}
      {legend}
    </div>
  );
}

/**
 * The `layout="summary"` block while its numbers load: the total, the 6px bar
 * and one legend entry per part, on the summary's own grid, so nothing moves
 * when the data lands. The caller wraps it in the data-skeleton-section its
 * loaded block's wrapper names.
 */
export function StatSummarySkeleton({ parts = 3 }: { parts?: number }) {
  const widths = [72, 104, 88, 96];
  return (
    <div className="grid grid-cols-1 items-center gap-x-5 gap-y-2.5 border-b border-border px-1 pb-4 pt-3.5 sm:grid-cols-[auto_minmax(0,1fr)]">
      <SkeletonBlock width={112} height={28} />
      <SkeletonBlock height={6} className="max-w-[420px] rounded-full" />
      <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 sm:col-start-2 sm:grid-cols-4">
        {Array.from({ length: parts }, (_, i) => (
          <SkeletonBlock
            key={i}
            width={widths[i % widths.length]}
            height={20}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * The `layout="strip"` meter while its counts load: the bar with its hint, then
 * the legend, whose own words wrap it as the loaded one wraps.
 */
export function StatSummaryStripSkeleton({
  parts,
}: {
  parts: { label: string; count: number }[];
}) {
  return (
    <div className="grid min-w-0 gap-y-2.5">
      <div className="flex items-center gap-2">
        <SkeletonBlock height={6} className="flex-1 rounded-full" />
        <SkeletonBlock width={24} height={24} />
      </div>
      <ul className={cn("m-0 list-none p-0 text-[13px]", STRIP_LEGEND)}>
        {parts.map(({ label, count }) => (
          <li
            key={label}
            className="flex min-w-0 items-center gap-1.5 max-sm:flex-col max-sm:items-start max-sm:gap-1 sm:min-h-5"
          >
            <span className="flex items-center gap-1.5">
              <SkeletonBlock className="size-2 rounded-full" />
              <b className="font-semibold tabular-nums">
                <SkeletonText>{count.toLocaleString()}</SkeletonText>
              </b>
            </span>
            <span className="break-keep">
              <SkeletonText>{label}</SkeletonText>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
