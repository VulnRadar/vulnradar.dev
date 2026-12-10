"use client";

import type { ReactNode } from "react";
import type { Severity } from "@/lib/scanner/types";
import { cn } from "@/lib/ui/utils";
import { SEVERITY_ORDER, SEVERITY_TONE } from "./severity-badge";
import { barSegments } from "./severity-filter";

/**
 * The severity counts of a result, drawn once: a thin proportional bar of
 * everything above info, then a dot, the count and the label for each level.
 * A level with nothing in it recedes to a hollow dot and muted text. With
 * nothing above info the bar is green and says so.
 *
 * This is the "parts of a whole" pattern of ledger 6k17. components/shared/
 * stat-summary.tsx (ui-refresh-patterns) is the shared build of the same
 * pattern; this file is the one place to swap over to it, because the filter
 * behaviour and the five-column phone layout are the only things specific to a
 * result.
 *
 * When `filter` is given the counts are buttons that narrow the findings list
 * below (the list reads the same ?fsev= param); without it they are plain
 * text, which is what a repo scan summary and the public pages without a list
 * need.
 */
export function SeverityStrip({
  counts,
  filter,
  hint,
  className,
  "data-tour": dataTour,
}: {
  "data-tour"?: string;
  counts: Record<Severity, number>;
  filter?: {
    active: ReadonlySet<Severity>;
    onPress: (severity: Severity) => void;
  };
  /** The (i) explainer, drawn at the end of the bar. */
  hint?: ReactNode;
  className?: string;
}) {
  const segments = barSegments(counts);
  const narrowed = filter ? filter.active.size < SEVERITY_ORDER.length : false;

  return (
    <div
      role="group"
      data-tour={dataTour}
      aria-label="Findings by severity"
      className={cn(
        // Five equal columns on a phone with the number over the label; from
        // sm up the five sit left in a row, dot, count and label on one line.
        "grid min-w-0 grid-cols-5 gap-x-2 gap-y-2.5 sm:grid-cols-[repeat(5,auto)] sm:justify-start sm:gap-x-[18px]",
        className,
      )}
    >
      <div className="col-span-full flex items-center gap-2">
        <div
          aria-hidden
          data-severity-bar
          className="flex h-1.5 flex-1 gap-0.5 overflow-hidden rounded-full bg-muted"
        >
          {segments.length > 0 ? (
            segments.map((s) => (
              <span
                key={s.severity}
                data-segment={s.severity}
                className={cn("block h-full", SEVERITY_TONE[s.severity].solid)}
                style={{ flex: s.count }}
              />
            ))
          ) : (
            <span className="block h-full flex-1 bg-[hsl(var(--success))]" />
          )}
        </div>
        {hint}
      </div>

      {segments.length === 0 && (
        <p className="col-span-full text-xs text-[hsl(var(--success))]">
          Nothing above info
        </p>
      )}

      {SEVERITY_ORDER.map((severity) => {
        const count = counts[severity] || 0;
        const tone = SEVERITY_TONE[severity];
        const zero = count === 0;
        const pressed = narrowed && !!filter?.active.has(severity);
        const inner = (
          <>
            <span className="flex items-center gap-1.5">
              <span
                aria-hidden
                data-dot={zero ? "zero" : severity}
                className={cn(
                  "h-[7px] w-[7px] shrink-0 rounded-full sm:h-2 sm:w-2",
                  zero
                    ? "bg-transparent ring-[1.5px] ring-inset ring-muted-foreground/50"
                    : tone.solid,
                )}
              />
              <span
                className={cn(
                  "text-lg font-semibold leading-none tabular-nums sm:text-base",
                  zero ? "text-muted-foreground/60" : "text-foreground",
                )}
              >
                {count}
              </span>
            </span>
            <span
              className={cn(
                "text-xs",
                zero ? "text-muted-foreground/60" : "text-muted-foreground",
              )}
            >
              {tone.label}
            </span>
          </>
        );
        const base =
          "flex min-w-0 flex-col items-start gap-1 whitespace-nowrap sm:flex-row sm:items-baseline sm:gap-1.5";
        if (!filter) {
          return (
            <span key={severity} data-severity={severity} className={base}>
              {inner}
            </span>
          );
        }
        return (
          <button
            key={severity}
            type="button"
            data-severity={severity}
            aria-pressed={pressed}
            onClick={() => filter.onPress(severity)}
            className={cn(
              base,
              "-my-1 min-h-11 rounded-md py-1 text-left transition-colors hover:bg-muted/50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring sm:min-h-6",
              narrowed && !pressed && "opacity-50",
            )}
          >
            {inner}
          </button>
        );
      })}
    </div>
  );
}
