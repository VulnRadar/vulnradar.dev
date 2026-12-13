"use client";

import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import { pluralize } from "@/lib/ui/plural";
import { isComparable } from "@/lib/history/compare-eligibility";
import {
  type ScanOption,
  formatDate,
  formatTime,
  getRelativeTime,
  parseUrl,
} from "./compare-types";

interface CompareHostScanPickerProps {
  host: string;
  scans: ScanOption[];
  selectedA: string | null;
  selectedB: string | null;
  onToggle: (id: string) => void;
  onChangeHost: () => void;
  onCompare: () => void;
  loading: boolean;
}

/**
 * Why a scan cannot be picked, or null when it can. A failed or running scan
 * is stored with zero findings, and a scan with an area that never ran has
 * fewer than it should, so diffing either one reports fixes that never
 * happened.
 */
export function unavailableReason(scan: ScanOption): string | null {
  if (isComparable(scan)) return null;
  if (scan.status === "completed") return "Some checks did not run";
  if (scan.status === "failed") return "Scan failed";
  if (scan.status === "cancelled") return "Scan cancelled";
  return "Scan did not finish";
}

/**
 * Step 2: one host's own history as a panel, pick two. Order does not matter:
 * whichever pick is older is labelled Base and the other Against as soon as
 * both are chosen, the same way the comparison result labels them. The
 * Compare button lives in the panel's footer, under the rows it acts on.
 */
export function CompareHostScanPicker({
  host,
  scans,
  selectedA,
  selectedB,
  onToggle,
  onChangeHost,
  onCompare,
  loading,
}: CompareHostScanPickerProps) {
  const selectableCount = scans.filter(isComparable).length;
  const bothPicked = selectedA !== null && selectedB !== null;
  // Look up both scans without a non-null assertion: a cross-host deep link can
  // pick ids that aren't in THIS picker's list, and `scans.find(...)!` would
  // then be undefined and crash on `.scanned_at`.
  const scanA = bothPicked ? scans.find((s) => s.id === selectedA) : undefined;
  const scanB = bothPicked ? scans.find((s) => s.id === selectedB) : undefined;
  const olderId =
    scanA && scanB
      ? new Date(scanA.scanned_at).getTime() <=
        new Date(scanB.scanned_at).getTime()
        ? selectedA
        : selectedB
      : null;

  return (
    <section
      data-skeleton-section="scans"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <header className="flex items-start justify-between gap-3 border-b border-border px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          {/* break-all: a hostname is one unbroken token, so a long one (a deep
              subdomain on a long registrable domain) set this block's min width
              and pushed the page sideways on a phone. */}
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            <span className="break-all font-mono">{host}</span>
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {selectableCount === 2
              ? "Only two finished scans of this host exist, comparing them now."
              : selectableCount === 1
                ? "1 finished scan on record. Compare needs two."
                : `${selectableCount} finished scans on record. Pick two, the older one becomes the base.`}
          </p>
        </div>
        <button
          type="button"
          onClick={onChangeHost}
          className={cn(
            "-my-1.5 shrink-0 whitespace-nowrap rounded-sm py-1.5 text-[13.5px] text-primary hover:underline",
            focus.ring,
          )}
        >
          Change host
        </button>
      </header>

      <ul className="m-0 flex max-h-[480px] list-none flex-col divide-y divide-border/50 overflow-y-auto p-0">
        {scans.map((scan) => {
          const isSelected = selectedA === scan.id || selectedB === scan.id;
          const tag =
            bothPicked && isSelected
              ? scan.id === olderId
                ? "Base"
                : "Against"
              : null;
          const path = parseUrl(scan.url).path;
          const unavailable = unavailableReason(scan);
          const slot =
            selectedA === scan.id ? "A" : selectedB === scan.id ? "B" : null;

          return (
            <li key={scan.id}>
              <button
                type="button"
                onClick={() => onToggle(scan.id)}
                aria-pressed={isSelected}
                disabled={unavailable !== null}
                className={cn(
                  "flex w-full items-center gap-3 px-4 py-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60 sm:px-5",
                  focus.ring,
                  isSelected
                    ? "bg-primary/10"
                    : unavailable === null && "hover:bg-muted/50",
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-mono text-[13.5px] font-semibold">
                      {formatDate(scan.scanned_at)},{" "}
                      {formatTime(scan.scanned_at)}
                    </span>
                    {path && (
                      <span className="truncate font-mono text-xs text-muted-foreground">
                        {path}
                      </span>
                    )}
                  </span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                    <span>{getRelativeTime(scan.scanned_at)}</span>
                    {unavailable ? (
                      <span>{unavailable}</span>
                    ) : (
                      <span className="tabular-nums">
                        {pluralize(scan.findings_count, "finding")}
                      </span>
                    )}
                  </span>
                </span>
                {tag && (
                  <span className="shrink-0 rounded-md border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-[11px] text-primary">
                    {tag}
                  </span>
                )}
                <span
                  aria-hidden
                  className={cn(
                    "grid size-[22px] shrink-0 place-items-center rounded-md border-[1.5px] text-xs font-bold",
                    slot
                      ? "border-transparent bg-primary text-primary-foreground"
                      : "border-muted-foreground/50",
                  )}
                >
                  {slot}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3.5 sm:px-5">
        <p className="m-0 text-[13px] text-muted-foreground">
          Picking a third scan replaces the first pick.
        </p>
        <Button
          onClick={onCompare}
          disabled={!selectedA || !selectedB || loading}
          size="lg"
          data-primary-action
          className="h-11 w-full gap-2 px-6 sm:w-auto"
        >
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          )}
          Compare
        </Button>
      </footer>
    </section>
  );
}
