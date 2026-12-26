"use client";

import { ChevronRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useSeverityWord } from "@/lib/i18n/severity-hooks";
import { StatSummary } from "@/components/shared/stat-summary";
import { cn } from "@/lib/ui/utils";
import { describeChange } from "./compare-diff-view";
import type { DiffResult } from "./compare-types";

/** The base or against scan's finding count, as the tile the verdict opens with. */
function CountTile({ count, label }: { count: number; label: string }) {
  const t = useTranslations("compare");
  return (
    <span
      className="flex h-12 min-w-12 flex-col items-center justify-center rounded-lg border border-border bg-muted/40 px-2"
      aria-label={t("verdictCountLabel", { label, count })}
    >
      <span className="text-lg font-semibold leading-none tabular-nums text-foreground">
        {count}
      </span>
    </span>
  );
}

/**
 * The first panel of a finished comparison: how the finding count moved and
 * what moved underneath it, then the whole diff as parts of one whole.
 *
 * The parts are what the two scans share, so they are a StatSummary (a bar
 * and a legend) and never a row of coloured numbers (ledger 6k17). New and
 * fixed carry the destructive and success tones because they are the two
 * directions of change; severity changed is a warning, and unchanged is the
 * quiet remainder.
 */
export function CompareVerdict({ result }: { result: DiffResult }) {
  const t = useTranslations("compare");
  const locale = useLocale();
  const severityWord = useSeverityWord();
  const { headline, detail } = describeChange(result, {
    t,
    locale,
    severityWord,
  });
  const { added, removed, unchanged, changed } = result.diff.summary;
  const delta = result.scanB.findings_count - result.scanA.findings_count;
  const compared = added + removed + unchanged + changed;

  return (
    <section
      data-skeleton-section="verdict"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4 sm:px-5">
        <span className="flex items-center gap-2.5">
          <CountTile
            count={result.scanA.findings_count}
            label={t("pickerBase")}
          />
          <ChevronRight
            className="h-4 w-4 text-muted-foreground"
            aria-hidden="true"
          />
          <CountTile
            count={result.scanB.findings_count}
            label={t("pickerAgainst")}
          />
        </span>
        {/* As tall as the tiles beside it, so one line or two take the same room. */}
        <div
          data-skeleton-varies="text"
          className="flex min-w-[220px] flex-1 items-center text-[14.5px] leading-snug text-muted-foreground sm:min-h-12"
        >
          <p className="m-0 leading-snug">
            <b
              className={cn(
                "text-base font-semibold",
                delta < 0
                  ? "text-[hsl(var(--success))]"
                  : delta > 0
                    ? "text-destructive"
                    : "text-foreground",
              )}
            >
              {headline}
            </b>{" "}
            {detail}
          </p>
        </div>
      </div>
      <StatSummary
        layout="summary"
        bordered={false}
        total={compared}
        totalLabel={t("verdictCompared", { count: compared })}
        label={t("verdictComparedLabel", { count: compared })}
        className="border-t border-border px-4 pb-3.5 pt-3 sm:px-5"
        parts={[
          {
            key: "new",
            label: t("partNew"),
            count: added,
            tone: "destructive",
          },
          {
            key: "fixed",
            label: t("partFixed"),
            count: removed,
            tone: "success",
          },
          {
            key: "changed",
            label: t("partChanged"),
            count: changed,
            tone: "warning",
          },
          {
            key: "unchanged",
            label: t("partUnchanged"),
            count: unchanged,
            tone: "severity-info",
          },
        ]}
      />
    </section>
  );
}
