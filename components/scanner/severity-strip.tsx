"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { useSeverityLabel } from "@/lib/i18n/severity-hooks";
import type { Severity } from "@/lib/scanner/types";
import { StatSummary } from "@/components/shared/stat-summary";
import { SEVERITY_ORDER } from "./severity-badge";

/**
 * The severity counts of a result: StatSummary's strip layout fed with the
 * five levels, so the bar, the hollow dot at zero and the equal phone columns
 * are the shared parts-of-a-whole component's (ledger 6k17) and not a copy.
 * Info is in the legend and out of the bar, and with nothing above info the
 * bar is green and says so.
 *
 * When `filter` is given the counts are buttons that narrow the findings list
 * below (the list reads the same ?fsev= param); without it they are plain
 * text, which is what a repo scan summary and the public pages without a list
 * need. Only a narrowed set marks its members pressed: with every level on,
 * nothing is.
 */
export function SeverityStrip({
  counts,
  filter,
  hint,
  infoInBar = false,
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
  /** Draw info as a segment too. Beside a total findings count, a bar
   *  without it read as if every finding were medium (1 medium, 5 info
   *  filled the bar yellow). */
  infoInBar?: boolean;
  className?: string;
}) {
  const t = useTranslations("result");
  const severityLabel = useSeverityLabel();
  const narrowed = filter ? filter.active.size < SEVERITY_ORDER.length : false;

  return (
    <StatSummary
      layout="strip"
      label={t("findingsBySeverity")}
      data-tour={dataTour}
      hint={hint}
      className={className}
      emptyNote={t("nothingAboveInfo")}
      parts={SEVERITY_ORDER.map((severity) => ({
        key: severity,
        label: severityLabel(severity),
        count: counts[severity] || 0,
        tone: `severity-${severity}` as const,
        inBar: infoInBar || severity !== "info",
        onClick: filter ? () => filter.onPress(severity) : undefined,
        active: filter ? narrowed && filter.active.has(severity) : undefined,
      }))}
    />
  );
}
