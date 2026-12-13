"use client";

import Link from "next/link";
import { Globe, ChevronRight, AlertTriangle } from "lucide-react";
import { cn } from "@/lib/ui/utils";
import { pluralize } from "@/lib/ui/plural";
import { focus } from "@/lib/ui/animations";
import { isComparable } from "@/lib/history/compare-eligibility";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { SkeletonRegion, SkeletonRow } from "@/components/shared/skeleton";
import { tourAnchor } from "@/lib/tour/anchors";
import { ROUTES } from "@/lib/config/client-constants";
import { type HostGroup, getRelativeTime } from "./compare-types";

const ROW_COUNT = 5;

interface CompareHostPickerProps {
  hosts: HostGroup[];
  loading: boolean;
  searchActive: boolean;
  /** The scan history request failed. Distinct from an empty list: "we could
   *  not load your scans" must never render as "you have no scans". */
  loadFailed?: boolean;
  onSelect: (host: string) => void;
}

/**
 * Step 1: pick which host to compare. Only hosts with 2+ scans are ever
 * passed in, since anything else has nothing to diff against, so there is
 * no dead-end selection possible here.
 */
export function CompareHostPicker({
  hosts,
  loading,
  searchActive,
  loadFailed = false,
  onSelect,
}: CompareHostPickerProps) {
  if (loading) {
    // Same panel, row height and two-line rows as the loaded list, so the
    // hosts arrive without anything moving.
    return (
      <SkeletonRegion label="Loading your hosts">
        <div
          data-skeleton-section="hosts"
          className="divide-y divide-border/50 overflow-hidden rounded-xl border border-border bg-card"
        >
          {Array.from({ length: ROW_COUNT }).map((_, i) => (
            <SkeletonRow
              key={i}
              lineHeight={16}
              lines={["10rem", "7rem"]}
              lineGap={6}
              trailing={[16]}
              className="px-4 py-3.5"
            />
          ))}
        </div>
      </SkeletonRegion>
    );
  }
  if (loadFailed) {
    return (
      <EmptyState
        tone="error"
        icon={AlertTriangle}
        title="Your scan history could not be loaded"
        description="This is a problem on our side, not an empty history. Refresh the page to try again."
      />
    );
  }
  if (hosts.length === 0) {
    return (
      <EmptyState
        icon={Globe}
        title={
          searchActive
            ? "No hosts match that filter"
            : "No hosts to compare yet"
        }
        description={
          searchActive
            ? "Try a different search, or clear it to see every host with more than one scan."
            : "Compare needs two finished scans of the same URL. Run one now, and another after your next deploy."
        }
        action={
          searchActive ? undefined : (
            <Button asChild size="sm">
              <Link href={ROUTES.DASHBOARD}>Scan a host</Link>
            </Button>
          )
        }
      />
    );
  }
  return (
    <div
      data-skeleton-section="hosts"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <ul className="m-0 flex max-h-[480px] list-none flex-col divide-y divide-border/50 overflow-y-auto p-0">
        {hosts.map(({ host, scans: all }) => {
          const scans = all.filter(isComparable);
          return (
            <li key={host}>
              <button
                type="button"
                onClick={() => onSelect(host)}
                aria-label={`Compare scans for ${host}`}
                // Every row, not just the first: the tour resolves an anchor
                // to the first copy with a real box, and the row it lands on
                // is whichever the host filter has left on screen. Its absence
                // is also the signal the tour needs, since an account with
                // nothing scanned twice renders this list empty and the step
                // asking for a host to be clicked cannot be satisfied.
                {...tourAnchor("compareHostRow")}
                className={cn(
                  "flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-muted/50",
                  focus.ring,
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-sm font-medium">
                    {host}
                  </span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                    <span>{pluralize(scans.length, "scan")}</span>
                    <span>latest {getRelativeTime(scans[0].scanned_at)}</span>
                  </span>
                </span>
                <ChevronRight
                  className="h-4 w-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
