import type { ReactNode } from "react";
import { cn } from "@/lib/ui/utils";

/**
 * The admin overview's grouped totals: titled groups of term and value pairs,
 * three columns on a desktop and one below 900px (the mockups' `.stgrid`).
 *
 * Dense admin sets were a wall of identical stat cells with nothing to say
 * which numbers belonged together. A group title does that, and the value is
 * 18px semibold in the foreground colour, never per-number coloured (ledger
 * 6k17). Each group is a panel INSIDE the page's panel, so it takes the
 * quieter nested tone from CLAUDE.md ("Panel tones").
 *
 * `StatFacts` is its sibling for status facts rather than totals: a row of
 * label and value pairs where a value may carry a status dot and a small
 * second line ("Succeeded 10 hours ago" over the exact time).
 */
export interface StatGroupItem {
  term: string;
  value: ReactNode;
  /** A small trailing qualifier, such as the percentage beside a count. */
  note?: ReactNode;
}

export interface StatGroup {
  title: string;
  items: StatGroupItem[];
}

export function StatGroupGrid({
  groups,
  label,
  className,
}: {
  groups: StatGroup[];
  /** The accessible name of the whole set, "Totals". */
  label: string;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        // 900px is the mockup's step, and the grid is a one-column list
        // below it so a group never squeezes under ~280px.
        "grid grid-cols-1 gap-3 min-[900px]:grid-cols-3",
        className,
      )}
    >
      {groups.map((group) => (
        <section
          key={group.title}
          className="min-w-0 rounded-xl border border-border/50 bg-card/50 px-4 py-3.5"
        >
          <h3 className="mb-2.5 text-xs font-semibold tracking-wide text-muted-foreground">
            {group.title}
          </h3>
          <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-3">
            {group.items.map((item) => (
              <div key={item.term} className="min-w-0">
                <dt className="text-[12.5px] leading-tight text-muted-foreground">
                  {item.term}
                </dt>
                <dd className="m-0 mt-0.5 text-lg font-semibold tabular-nums text-foreground">
                  {item.value}
                  {item.note != null && (
                    <small className="ml-1 text-[12.5px] font-normal text-muted-foreground">
                      {item.note}
                    </small>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}

export type StatFactDot = "success" | "warning" | "destructive" | "muted";

const DOT: Record<StatFactDot, string> = {
  success: "bg-[hsl(var(--success))]",
  warning: "bg-[hsl(var(--warning))]",
  destructive: "bg-destructive",
  muted: "bg-muted-foreground",
};

export interface StatFact {
  term: string;
  value: ReactNode;
  /** A status dot before the value. */
  dot?: StatFactDot;
  /** A small second line under the value. */
  note?: ReactNode;
}

export function StatFacts({
  facts,
  bordered = true,
  className,
}: {
  facts: StatFact[];
  bordered?: boolean;
  className?: string;
}) {
  return (
    <dl
      className={cn(
        "m-0 grid grid-cols-2 gap-x-5 gap-y-3 px-1 pb-4 pt-3.5 sm:grid-cols-[repeat(4,minmax(0,auto))] sm:justify-start sm:gap-x-10",
        bordered && "border-b border-border",
        className,
      )}
    >
      {facts.map((fact, i) => (
        <div
          key={fact.term}
          // The first fact is the headline one ("Last run"): it takes the
          // whole first row on a phone so its sentence is not squeezed.
          className={cn("min-w-0", i === 0 && "col-span-2 sm:col-span-1")}
        >
          <dt className="text-[12.5px] leading-tight text-muted-foreground">
            {fact.term}
          </dt>
          <dd className="m-0 mt-0.5 text-[15px] font-semibold text-foreground">
            {fact.dot && (
              <span
                aria-hidden
                className={cn(
                  "mr-1.5 inline-block size-2 rounded-full align-[1px]",
                  DOT[fact.dot],
                )}
              />
            )}
            {fact.value}
            {fact.note != null && (
              <small className="block text-[12.5px] font-normal text-muted-foreground">
                {fact.note}
              </small>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
