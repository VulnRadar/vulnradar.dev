"use client";

import { Check } from "lucide-react";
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
  scans: ScanOption[];
  selectedA: string | null;
  selectedB: string | null;
  onToggle: (id: string) => void;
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
 * Step 2: pick two scans from a single host's own history. Order does not
 * matter, whichever of the two picks is older is labeled "base" and the
 * other "against" as soon as both are chosen, the same way the comparison
 * result itself will label them.
 */
export function CompareHostScanPicker({
  scans,
  selectedA,
  selectedB,
  onToggle,
}: CompareHostScanPickerProps) {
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
    <div className="rounded-xl border border-border/50 bg-card/50 overflow-hidden">
      <ul className="flex flex-col max-h-[480px] overflow-y-auto divide-y divide-border/50">
        {scans.map((scan) => {
          const isSelected = selectedA === scan.id || selectedB === scan.id;
          const tag =
            bothPicked && isSelected
              ? scan.id === olderId
                ? "base"
                : "against"
              : null;
          const path = parseUrl(scan.url).path;
          const unavailable = unavailableReason(scan);

          return (
            <li key={scan.id}>
              <button
                type="button"
                onClick={() => onToggle(scan.id)}
                aria-pressed={isSelected}
                disabled={unavailable !== null}
                className={cn(
                  "flex items-center gap-3 px-4 py-3 text-left w-full border-l-2 transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                  focus.ring,
                  isSelected
                    ? "bg-primary/5 border-l-primary"
                    : unavailable === null
                      ? "border-l-transparent hover:bg-muted/50"
                      : "border-l-transparent",
                )}
              >
                <span className="flex-1 min-w-0">
                  <span className="flex items-baseline gap-2 flex-wrap">
                    <span className="text-sm font-medium">
                      {formatDate(scan.scanned_at)} at{" "}
                      {formatTime(scan.scanned_at)}
                    </span>
                    {path && (
                      <span className="font-mono text-xs text-muted-foreground/70 truncate">
                        {path}
                      </span>
                    )}
                  </span>
                  <span className="flex items-center gap-x-3 gap-y-0.5 flex-wrap mt-0.5 text-xs text-muted-foreground">
                    <span>{getRelativeTime(scan.scanned_at)}</span>
                    {unavailable ? (
                      <span>{unavailable}</span>
                    ) : (
                      <span
                        className={cn(
                          "font-medium tabular-nums",
                          scan.findings_count === 0
                            ? "text-[hsl(var(--success))]"
                            : "text-foreground",
                        )}
                      >
                        {pluralize(scan.findings_count, "finding")}
                      </span>
                    )}
                  </span>
                </span>
                {tag && (
                  <span className="font-mono text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded border border-border text-muted-foreground shrink-0">
                    {tag}
                  </span>
                )}
                {isSelected && (
                  <Check
                    className="h-4 w-4 text-primary shrink-0"
                    aria-hidden="true"
                  />
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
