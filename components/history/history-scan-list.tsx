"use client";

import type { ScanRecord, TagMutationResult } from "./history-types";
import { HistoryScanRow } from "./history-scan-row";

interface HistoryScanListProps {
  scans: ScanRecord[];
  onViewScan: (scan: ScanRecord) => void;
  onRescan: (scan: ScanRecord) => void;
  onAddTag: (scanId: string | number, tag: string) => TagMutationResult;
  onRemoveTag: (scanId: string | number, tag: string) => TagMutationResult;
  rescanningScanId: string | null;
}

export function HistoryScanList({
  scans,
  onViewScan,
  onRescan,
  onAddTag,
  onRemoveTag,
  rescanningScanId,
}: HistoryScanListProps) {
  return (
    <div className="rounded-xl border border-border bg-card overflow-hidden">
      {/* Table header - desktop only. Source drops out below lg and Findings
          narrows, so the Target column keeps at least 12rem at 640px
          (tests/components/shared/list-table-breakpoints.test.ts). */}
      <div className="hidden sm:grid sm:grid-cols-[auto_minmax(0,1fr)_auto_auto_48px] lg:grid-cols-[auto_1fr_auto_auto_auto_auto] gap-4 px-4 py-2.5 border-b border-border bg-muted/30 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        <span className="w-9" aria-hidden></span>
        <span>Target</span>
        <span className="hidden lg:block text-center w-20">Source</span>
        <span className="text-center w-32 lg:w-40">Findings</span>
        <span className="text-right w-20">Scanned</span>
        <span className="w-12" aria-hidden></span>
      </div>

      {/* Table rows */}
      <div className="divide-y divide-border">
        {scans.map((scan) => (
          <HistoryScanRow
            key={scan.id}
            scan={scan}
            onView={onViewScan}
            onRescan={onRescan}
            onAddTag={onAddTag}
            onRemoveTag={onRemoveTag}
            rescanning={rescanningScanId === scan.id}
          />
        ))}
      </div>
    </div>
  );
}
