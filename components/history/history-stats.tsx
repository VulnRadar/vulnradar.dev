"use client";

import { Bug, Globe, ShieldAlert, ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { getDomain, scanRowState, type ScanRecord } from "./history-types";
import { StatStrip } from "@/components/shared/stat-strip";

interface HistoryStatsProps {
  scans: ScanRecord[];
  /** True when the list endpoint capped the rows, so these counts describe the
   *  loaded window rather than the account. */
  capped?: boolean;
}

/**
 * What the loaded scans add up to, as the shared strip of tiles. These are
 * three different units (hosts, scans, findings), so they are not a bar and its
 * legend: "9 hosts scanned" beside "136 had findings" read as a sum that did
 * not add up.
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

  return (
    <div className="flex flex-col gap-2" data-skeleton-section="stats">
      <StatStrip
        items={[
          {
            label: th("statsHosts", { count: hosts }),
            value: hosts,
            icon: Globe,
          },
          {
            label: th("statsClean"),
            value: cleanScans,
            icon: ShieldCheck,
            tone: "success",
          },
          {
            label: th("statsFindings"),
            value: issueScans,
            icon: ShieldAlert,
            tone: "orange",
          },
          {
            label: th("statsFindingsTotal"),
            value: totalIssues,
            icon: Bug,
          },
        ]}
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
