import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import { StatIcon, type StatTone } from "@/components/shared/stat-icon";
import { SkeletonBlock, SkeletonText } from "@/components/shared/skeleton";

/**
 * The admin panel's stat strip: one bordered strip of compact tiles, each a
 * small coloured icon square, the number in bold and a small uppercase label
 * under it. Every admin page that shows numbers uses it.
 *
 * Owner on the four big cards and the details list that replaced it: "look
 * horrible, boring, harder to read", on every admin page. This is the 3.9
 * strip, which they prefer, so every number is a tile and a page with more
 * numbers than fit a row gets a second strip under a small heading.
 *
 * Icon colour carries the meaning, the same on every page: green is good,
 * orange wants a look, red is bad, primary and purple are plain information,
 * grey is zero or inactive (a zero greys its own icon). The number itself
 * stays in the foreground colour.
 *
 * Five tiles per row on desktop, fewer on narrow widths. A row never ends
 * half empty: the tiles share the width of the row they are on, so seven
 * tiles read as four and three rather than five and a hole.
 */
export interface StatStripItem {
  label: string;
  /** Numbers are locale-formatted; strings and nodes print as given. */
  value: string | number | ReactNode;
  icon: LucideIcon;
  /** Icon colour by meaning. Defaults to primary. */
  tone?: StatTone;
  /** A small muted note. Up to 5 characters ("40%") it trails the number;
   *  anything longer is a line under the label. */
  sub?: string;
  /** Makes the tile a link to where its rows are listed. */
  href?: string;
  /** An InfoHint for the number, at the tile's right edge. Not on a tile
   *  that is a button, which cannot hold a second one. */
  hint?: ReactNode;
  /** Makes the tile a real button, used to filter the list below it. */
  onClick?: () => void;
  /** Pressed state for an `onClick` tile. */
  active?: boolean;
}

export interface StatStripGroup {
  /** Small heading over the strip, a <p> and never an H2. */
  heading?: string;
  items: StatStripItem[];
}

/** Tiles per row on desktop: five, or an even split when there are more. */
export function stripColumns(count: number): number {
  if (count <= 5) return Math.max(count, 1);
  return Math.ceil(count / Math.ceil(count / 5));
}

/** Tiles per row from sm up. Four is two by two, never three and one. */
function smColumns(count: number): number {
  return count === 4 ? 2 : Math.min(count, 3) || 1;
}

const CONTAINER =
  "flex flex-wrap gap-px overflow-hidden rounded-xl border border-border bg-border";

/** Whole class strings: Tailwind only emits what it can read. Tiles grow, so
 *  the last row fills the strip instead of leaving a hole. */
const TILE_SIZE =
  "flex-1 basis-[calc(50%-1px)] sm:basis-[calc(100%/var(--sm-cols)-1px)] lg:basis-[calc(100%/var(--cols)-1px)]";

function colsStyle(count: number): CSSProperties {
  return {
    "--cols": stripColumns(count),
    "--sm-cols": smColumns(count),
  } as CSSProperties;
}

function Heading({ children }: { children: string }) {
  return (
    <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
      {children}
    </p>
  );
}

export function StatStrip({
  items,
  heading,
  className,
}: {
  items: StatStripItem[];
  heading?: string;
  className?: string;
}) {
  return (
    <div className={className}>
      {heading && <Heading>{heading}</Heading>}
      <div className={CONTAINER} style={colsStyle(items.length)}>
        {items.map((item) => {
          const zero = typeof item.value === "number" && item.value === 0;
          const trailing = item.sub !== undefined && item.sub.length <= 5;
          const body = (
            <>
              <StatIcon
                icon={item.icon}
                size="sm"
                tone={zero ? "muted" : (item.tone ?? "primary")}
              />
              <span className="flex min-w-0 flex-col gap-1">
                <span className="truncate text-base font-bold leading-5 tabular-nums text-foreground">
                  {typeof item.value === "number"
                    ? item.value.toLocaleString()
                    : item.value}
                  {trailing && (
                    <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">
                      {item.sub}
                    </span>
                  )}
                </span>
                <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  {item.label}
                </span>
                {item.sub && !trailing && (
                  <span className="text-[11px] text-muted-foreground">
                    {item.sub}
                  </span>
                )}
              </span>
              {item.hint && !item.onClick && (
                <span className="ml-auto shrink-0 self-start">{item.hint}</span>
              )}
            </>
          );
          const tile = cn(
            TILE_SIZE,
            "flex min-w-0 items-center gap-2.5 bg-card px-3 py-2.5 text-left sm:px-4",
          );
          if (item.href) {
            return (
              <Link
                key={item.label}
                href={item.href}
                className={cn(
                  tile,
                  "transition-colors hover:bg-muted/40 focus-visible:ring-inset",
                  focus.ring,
                )}
              >
                {body}
              </Link>
            );
          }
          return item.onClick ? (
            <button
              key={item.label}
              type="button"
              onClick={item.onClick}
              aria-pressed={item.active}
              className={cn(
                tile,
                "transition-colors hover:bg-muted/40 focus-visible:ring-inset",
                focus.ring,
                item.active && "shadow-[inset_0_-2px_0_0_hsl(var(--primary))]",
              )}
            >
              {body}
            </button>
          ) : (
            <div key={item.label} className={tile}>
              {body}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Several strips under their own headings, stacked. */
export function StatStrips({
  groups,
  className,
}: {
  groups: StatStripGroup[];
  className?: string;
}) {
  return (
    <div className={cn("space-y-4", className)}>
      {groups.map((g, i) => (
        <StatStrip key={g.heading ?? i} heading={g.heading} items={g.items} />
      ))}
    </div>
  );
}

/** A tile's static words. `note` marks a number that carries a short trailing
 *  note ("40%"), which makes that line a little taller. */
export type StatSkeletonItem = { label: string; sub?: string; note?: boolean };

/**
 * Loading placeholder for StatStrip, beside the real thing so the two cannot
 * drift: the same container and tile sizes, a 28px icon square, a 16px number
 * line and a 16px label line. `groups` is the tile count of each strip, with
 * a heading line over the strips that have one.
 */
export function StatStripSkeleton({
  cells = 5,
  groups,
  headings = false,
  subLine = false,
  items,
  headingText,
  className,
}: {
  /** The tiles' own static words, one list or one per strip, drawn as bones so
   *  a label wraps where the loaded one does. Overrides `cells` and `groups`. */
  items?: StatSkeletonItem[] | StatSkeletonItem[][];
  /** The strips' real headings, per strip. */
  headingText?: string[];
  cells?: number;
  /** Tile counts of a page with several strips. Overrides `cells`. */
  groups?: number[];
  /** Reserves the heading line over every strip. */
  headings?: boolean;
  /** Reserves the third line a long `sub` adds to a tile. */
  subLine?: boolean;
  className?: string;
}) {
  const strips =
    items &&
    (Array.isArray(items[0])
      ? (items as StatSkeletonItem[][])
      : [items as StatSkeletonItem[]]);
  const sizes = strips?.map((s) => s.length) ?? groups ?? [cells];
  return (
    <div className={cn("space-y-4", className)} aria-hidden>
      {sizes.map((count, g) => (
        <div key={g}>
          {headingText ? (
            <Heading>{headingText[g]}</Heading>
          ) : (
            headings && (
              <SkeletonBlock width={96} height={16} className="mb-1.5" />
            )
          )}
          <div className={CONTAINER} style={colsStyle(count)}>
            {Array.from({ length: count }).map((_, i) => (
              <div
                key={i}
                className={cn(
                  TILE_SIZE,
                  "flex min-w-0 items-center gap-2.5 bg-card px-3 py-2.5 sm:px-4",
                )}
              >
                <SkeletonBlock width={28} height={28} className="rounded-md" />
                {strips ? (
                  <div className="flex min-w-0 flex-col gap-1">
                    {strips[g][i].note ? (
                      <span className="self-start text-base font-bold leading-5">
                        <SkeletonText>
                          00
                          <span className="ml-1.5 text-[11px] font-normal">
                            0%
                          </span>
                        </SkeletonText>
                      </span>
                    ) : (
                      <SkeletonBlock width={40} height={20} />
                    )}
                    <span className="text-[11px] font-medium uppercase tracking-wider">
                      <SkeletonText>{strips[g][i].label}</SkeletonText>
                    </span>
                    {strips[g][i].sub && (
                      <span className="text-[11px]">
                        <SkeletonText>{strips[g][i].sub}</SkeletonText>
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col gap-1">
                    <SkeletonBlock width={40} height={16} />
                    <SkeletonBlock width={64} height={16} />
                    {subLine && <SkeletonBlock width={96} height={16} />}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
