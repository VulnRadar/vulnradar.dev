"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/ui/utils";
import type { ScanRecord, TagMutationResult } from "./history-types";
import { HistoryScanRow } from "./history-scan-row";

interface HistoryScanListProps {
  scans: ScanRecord[];
  onViewScan: (scan: ScanRecord) => void;
  onRescan: (scan: ScanRecord) => void;
  onAddTag: (scanId: string | number, tag: string) => TagMutationResult;
  onRemoveTag: (scanId: string | number, tag: string) => TagMutationResult;
  rescanningScanId: string | null;
  /** Select mode: the ids ticked so far, or null when the page is not selecting. */
  selectedIds?: ReadonlySet<string> | null;
  onSelectedChange?: (scan: ScanRecord, selected: boolean) => void;
  /** The select bar, drawn as the top edge of the panel it acts on. */
  selectBar?: ReactNode;
}

export function HistoryScanList({
  scans,
  onViewScan,
  onRescan,
  onAddTag,
  onRemoveTag,
  rescanningScanId,
  selectedIds = null,
  onSelectedChange,
  selectBar,
}: HistoryScanListProps) {
  const th = useTranslations("history");
  const selecting = selectedIds !== null;
  return (
    <div
      data-skeleton-section="list"
      className="rounded-xl border border-border bg-card overflow-hidden"
    >
      {selectBar}
      {/* Table header - desktop only. The type column drops out below lg and Findings
          narrows, so the Target column keeps at least 12rem at 640px
          (tests/components/shared/list-table-breakpoints.test.ts). */}
      <div className="hidden sm:grid sm:grid-cols-[auto_minmax(0,1fr)_auto_auto_48px] lg:grid-cols-[auto_1fr_auto_auto_auto_auto] gap-4 px-4 py-2.5 border-b border-border bg-muted/30 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        {/* The checkbox rides in the first cell beside the icon chip, so the
            spacer grows by the same box and the columns stay lined up. */}
        <span className={cn("w-9", selecting && "w-[3.875rem]")} aria-hidden />
        <span>{th("colTarget")}</span>
        <span className="hidden lg:block text-center w-20">
          {th("typeColumn")}
        </span>
        <span className="text-center w-32 lg:w-40">{th("colFindings")}</span>
        <span className="text-right w-20">{th("colScanned")}</span>
        <span className="w-12" aria-hidden></span>
      </div>

      {/* Table rows */}
      <div data-skeleton-varies="rows" className="divide-y divide-border">
        {scans.map((scan) => (
          <HistoryScanRow
            key={scan.id}
            scan={scan}
            onView={onViewScan}
            onRescan={onRescan}
            onAddTag={onAddTag}
            onRemoveTag={onRemoveTag}
            rescanning={rescanningScanId === scan.id}
            selecting={selecting}
            selected={selectedIds?.has(scan.id) ?? false}
            onSelectedChange={(on) => onSelectedChange?.(scan, on)}
          />
        ))}
      </div>
    </div>
  );
}
