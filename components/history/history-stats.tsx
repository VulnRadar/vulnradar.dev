"use client";

import { useTranslations } from "next-intl";
import { getDomain, scanRowState, type ScanRecord } from "./history-types";
import {
  StatSummary,
  type StatSummaryPart,
} from "@/components/shared/stat-summary";

interface HistoryStatsProps {
  scans: ScanRecord[];
  /** True when the list endpoint capped the rows, so these counts describe the
   *  loaded window rather than the account. */
  capped?: boolean;
}

/**
 * What the loaded scans add up to. "Came back clean" and "had findings" are
 * parts of one whole, so they are the bar and its legend (ledger 6k10, 6k17):
 * big individually coloured numbers were what the owner turned down twice. The
 * host count is the total beside the bar and the findings total is a legend
 * entry that stays out of it, since it counts findings, not scans.
 */
export function HistoryStats({ scans, capped }: HistoryStatsProps) {
  const th = useTranslations("history");
  const totalScans = scans.length;
  // Same rule the rows use (scanRowState): a pending, abandoned or failed scan
  // has findingsCount 0 because it never produced a result, so counting it as
  // "came back clean" told the account it was safer than it had been told.
  const cleanScans = scans.filter((s) => scanRowState(s) === "clean").length;
  const issueScans = scans.filter((s) => scanRowState(s) === "findings").length;
  const totalIssues = scans.reduce((acc, s) => acc + (s.findingsCount || 0), 0);
  const hosts = new Set(scans.map((s) => getDomain(s.url))).size;

  if (totalScans === 0) return null;

  const parts: StatSummaryPart[] = [
    { key: "clean", label: th("statsClean"), count: cleanScans, tone: "ok" },
    {
      key: "findings",
      label: th("statsFindings"),
      count: issueScans,
      tone: "warn",
    },
    {
      key: "total",
      label: th("statsFindingsTotal"),
      count: totalIssues,
      tone: "severity-medium",
      inBar: false,
    },
  ];

  return (
    <div className="flex flex-col gap-2" data-skeleton-section="stats">
      <StatSummary
        parts={parts}
        total={hosts}
        totalLabel={th("statsHosts", { count: hosts })}
      />
      {/* Only the host and findings numbers were ever fixed for the row cap.
          The heading above states the real account total, so on a capped
          history the reader got numbers over two different denominators with
          nothing saying so. */}
      {capped && (
        <p className="text-xs text-muted-foreground">
          {th("statsCapped", { count: totalScans })}
        </p>
      )}
    </div>
  );
}
