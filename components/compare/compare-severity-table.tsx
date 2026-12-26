"use client";

import { useTranslations } from "next-intl";
import { SkeletonText } from "@/components/shared/skeleton";
import { useSeverityLabel } from "@/lib/i18n/severity-hooks";
import { severityRows } from "./compare-diff-view";
import { severityTone } from "@/components/scanner/severity-badge";
import { cn } from "@/lib/ui/utils";
import type { DiffResult } from "./compare-types";

/**
 * Findings by severity, base against newer. The bar is the larger of the two
 * counts and is decoration (aria-hidden): the three numbers are the data. A
 * fall is the good direction, so it is the one drawn green.
 */
export function CompareSeverityTable({
  result,
}: {
  /** Left out by the loading picture: the counts are then bones. */
  result?: DiffResult;
}) {
  const t = useTranslations("compare");
  const severityLabel = useSeverityLabel();
  const rows = severityRows(result?.scanA.summary, result?.scanB.summary);

  return (
    <section
      data-skeleton-section="severity"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <header className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-border px-4 py-3 sm:px-5">
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          {t("severityHeading")}
        </h2>
        <span className="text-xs text-muted-foreground">
          {t("severityColumns")}
        </span>
      </header>
      <table className="w-full border-collapse text-[13.5px]">
        <thead>
          <tr className="text-xs text-muted-foreground">
            <th scope="col" className="sr-only">
              {t("severityColSeverity")}
            </th>
            <th scope="col" className="sr-only">
              {t("severityColBar")}
            </th>
            <th
              scope="col"
              className="w-9 px-1 py-1.5 text-right font-normal sm:w-12"
            >
              A
            </th>
            <th
              scope="col"
              className="w-9 px-1 py-1.5 text-right font-normal sm:w-12"
            >
              B
            </th>
            <th
              scope="col"
              className="w-11 py-1.5 pl-1 pr-4 text-right font-normal sm:w-14 sm:pr-5"
            >
              {t("severityColChange")}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const tone = severityTone(row.severity);
            return (
              <tr key={row.severity} data-severity={row.severity}>
                <th
                  scope="row"
                  className="py-2 pl-4 pr-3 text-left font-normal text-foreground sm:pl-5"
                >
                  <span className="flex items-center gap-2">
                    <span
                      aria-hidden
                      className={cn("size-2 shrink-0 rounded-full", tone.solid)}
                    />
                    {severityLabel(row.severity)}
                  </span>
                </th>
                <td aria-hidden="true" className="w-full py-2 pr-3">
                  <span className="block h-1 overflow-hidden rounded-full bg-muted">
                    <span
                      className={cn("block h-full rounded-full", tone.solid)}
                      style={{ width: `${row.fill}%` }}
                    />
                  </span>
                </td>
                <td className="px-1 py-2 text-right tabular-nums">
                  {result ? row.a : <SkeletonText>0</SkeletonText>}
                </td>
                <td className="px-1 py-2 text-right tabular-nums">
                  {result ? row.b : <SkeletonText>0</SkeletonText>}
                </td>
                <td
                  className={cn(
                    "py-2 pl-1 pr-4 text-right tabular-nums sm:pr-5",
                    row.change < 0 &&
                      "font-semibold text-[hsl(var(--success))]",
                    row.change > 0 && "font-semibold text-destructive",
                    row.change === 0 && "text-muted-foreground",
                  )}
                >
                  {!result ? (
                    <SkeletonText>0</SkeletonText>
                  ) : row.change > 0 ? (
                    `+${row.change}`
                  ) : (
                    row.change
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
