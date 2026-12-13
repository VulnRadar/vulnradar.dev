import type { ReactNode } from "react";
import Link from "next/link";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import { SkeletonBlock } from "@/components/shared/skeleton";

/**
 * Stats as cards on a fixed grid, for the whole app and the admin panel.
 *
 * The owner on the old wrapping lines of numbers: "numbers should NEVER look
 * like that.. stat rows should be organized.. and I prefer them in a card".
 * A card has room for few numbers, so the rule is: at most four cards per row
 * (two on a phone, three when there are exactly three), and everything past
 * the first four goes into ONE aligned details list under them, label left,
 * number right. Nothing here wraps as a line.
 *
 * Neutral on purpose. A big individually coloured number or an icon in a
 * coloured square reads as an alarm panel even when nothing is wrong
 * (tests/repo/no-coloured-stat-rows.test.ts), so there is no tone prop.
 *
 * An item with `onClick` is a real button with `aria-pressed`, used to filter
 * the table below it. An item with `href` is a link to where its rows are
 * listed. Numbers are locale-formatted; anything else prints as given.
 */
export interface StatCardItem {
  label: string;
  value: ReactNode;
  /** One muted line under the label, such as "96% of signups". */
  sub?: string;
  onClick?: () => void;
  /** Pressed state for an `onClick` item. */
  active?: boolean;
  /** Makes the card a link to where its rows are listed. */
  href?: string;
  /** An InfoHint explaining the number, pinned to the card's top-right
   *  corner like the grade tile's. Cards only, not detail rows. */
  hint?: ReactNode;
}

export interface StatDetailGroup {
  /** Small heading over the group, a <p> and never an H2. */
  heading?: string;
  rows: StatCardItem[];
}

/** The most cards one row holds. */
export const MAX_CARDS_PER_ROW = 4;

/** Whole class strings: Tailwind only emits what it can read. */
function gridClass(count: number): string {
  if (count === 3) return "grid-cols-2 sm:grid-cols-3";
  if (count <= 2) return "grid-cols-2";
  return "grid-cols-2 sm:grid-cols-4";
}

function cardTone(nested: boolean): string {
  return nested
    ? "rounded-lg border border-border/50 bg-card/50"
    : "rounded-lg border border-border bg-card";
}

function format(value: ReactNode): ReactNode {
  return typeof value === "number" ? value.toLocaleString() : value;
}

function Card({ item, nested }: { item: StatCardItem; nested: boolean }) {
  const body = (
    <>
      <span className="block min-w-0 break-words text-2xl font-semibold tabular-nums text-foreground">
        {format(item.value)}
      </span>
      <span className="mt-1 block text-xs text-muted-foreground">
        {item.label}
      </span>
      {item.sub && (
        <span className="mt-0.5 block text-xs text-muted-foreground">
          {item.sub}
        </span>
      )}
    </>
  );
  const base = cn(
    "h-full min-w-0 p-4 text-left",
    item.hint && "pr-10",
    cardTone(nested),
  );
  const card = item.href ? (
    <Link
      href={item.href}
      className={cn(
        base,
        "block transition-colors hover:bg-muted/40",
        focus.ring,
      )}
    >
      {body}
    </Link>
  ) : item.onClick ? (
    <button
      type="button"
      onClick={item.onClick}
      aria-pressed={item.active}
      className={cn(
        base,
        "transition-colors hover:bg-muted/40",
        focus.ring,
        item.active && "bg-muted/60",
      )}
    >
      {body}
    </button>
  ) : (
    <div className={base}>{body}</div>
  );
  if (!item.hint) return card;
  // A sibling of the card, never inside it, so a button card does not end up
  // holding a second button.
  return (
    <div className="relative min-w-0">
      {card}
      <span className="absolute right-2 top-2 flex flex-col items-end">
        {item.hint}
      </span>
    </div>
  );
}

const ROW =
  "flex w-full items-baseline justify-between gap-4 border-b border-border/50 py-2 text-left text-sm last:border-b-0";

function Row({ item }: { item: StatCardItem }) {
  const inner = (
    <>
      <dt className="min-w-0 text-muted-foreground">{item.label}</dt>
      <dd className="m-0 shrink-0 text-right font-medium tabular-nums text-foreground">
        {format(item.value)}
        {item.sub && (
          <span className="ml-1.5 font-normal text-muted-foreground">
            {item.sub}
          </span>
        )}
      </dd>
    </>
  );
  if (item.href) {
    return (
      <Link
        href={item.href}
        className={cn(ROW, "transition-colors hover:bg-muted/40", focus.ring)}
      >
        {inner}
      </Link>
    );
  }
  return item.onClick ? (
    <button
      type="button"
      onClick={item.onClick}
      aria-pressed={item.active}
      className={cn(
        ROW,
        "transition-colors hover:bg-muted/40",
        focus.ring,
        item.active && "bg-muted/60",
      )}
    >
      {inner}
    </button>
  ) : (
    <div className={ROW}>{inner}</div>
  );
}

export function StatCards({
  items,
  details,
  nested = false,
  className,
}: {
  /** Headline stats in order of importance. The first four become cards and
   *  the rest drop into the details list. */
  items: StatCardItem[];
  /** Extra grouped rows for the details list. */
  details?: StatDetailGroup[];
  /** True inside a panel: the quieter tone, per CLAUDE.md "Panel tones". */
  nested?: boolean;
  className?: string;
}) {
  const cards = items.slice(0, MAX_CARDS_PER_ROW);
  const spill = items.slice(MAX_CARDS_PER_ROW);
  const groups: StatDetailGroup[] = [
    ...(spill.length ? [{ rows: spill }] : []),
    ...(details ?? []),
  ];
  return (
    <div className={cn("space-y-3", className)}>
      {cards.length > 0 && (
        <div className={cn("grid gap-3", gridClass(cards.length))}>
          {cards.map((item) => (
            <Card key={item.label} item={item} nested={nested} />
          ))}
        </div>
      )}
      {groups.length > 0 && (
        <div
          className={cn(
            "grid gap-x-10 gap-y-4 px-4 py-3",
            cardTone(nested),
            groups.length > 1 && "lg:grid-cols-2",
          )}
        >
          {groups.map((g, i) => (
            <div key={g.heading ?? i} className="min-w-0">
              {g.heading && (
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {g.heading}
                </p>
              )}
              <dl className="m-0">
                {g.rows.map((r) => (
                  <Row key={r.label} item={r} />
                ))}
              </dl>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Loading placeholder for StatCards, beside the real thing so the two cannot
 * drift. A card is p-4 around a 32px number (text-2xl) and a 16px label;
 * a details row is a 20px line with py-2 and a hairline.
 */
export function StatCardsSkeleton({
  cards = MAX_CARDS_PER_ROW,
  rows = 0,
  sub = false,
  nested = false,
  className,
}: {
  cards?: number;
  /** Reserves the sub line every loaded card has. */
  sub?: boolean;
  /** Rows in the details list. 0 draws none. */
  rows?: number;
  nested?: boolean;
  className?: string;
}): ReactNode {
  return (
    <div className={cn("space-y-3", className)} aria-hidden>
      <div className={cn("grid gap-3", gridClass(cards))}>
        {Array.from({ length: cards }).map((_, i) => (
          <div key={i} className={cn("p-4", cardTone(nested))}>
            <SkeletonBlock width={48} height={32} />
            <SkeletonBlock width={80} height={16} className="mt-1" />
            {sub && (
              <SkeletonBlock width={112} height={16} className="mt-0.5" />
            )}
          </div>
        ))}
      </div>
      {rows > 0 && (
        <div className={cn("px-4 py-3", cardTone(nested))}>
          {Array.from({ length: rows }).map((_, i) => (
            <div
              key={i}
              className="flex items-center justify-between gap-4 border-b border-border/50 py-2 last:border-b-0"
            >
              <SkeletonBlock width={120} height={20} />
              <SkeletonBlock width={32} height={20} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
