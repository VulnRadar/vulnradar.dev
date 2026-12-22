"use client";

import Link from "next/link";
import { Globe, ChevronRight, AlertTriangle } from "lucide-react";
import { useTranslations } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";
import { useNow } from "@/lib/ui/clock";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import { isComparable } from "@/lib/history/compare-eligibility";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { CompareHostsSkeleton } from "@/components/compare/compare-skeleton";
import { tourAnchor } from "@/lib/tour/anchors";
import { ROUTES } from "@/lib/config/client-constants";
import type { HostGroup } from "./compare-types";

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
  const t = useTranslations("compare");
  const fmt = useFormatters();
  const now = useNow();
  // Same panel and rows as the loaded list, so nothing moves on arrival.
  if (loading) return <CompareHostsSkeleton />;
  if (loadFailed) {
    return (
      <EmptyState
        tone="error"
        icon={AlertTriangle}
        title={t("hostsFailedTitle")}
        description={t("hostsFailedBody")}
      />
    );
  }
  if (hosts.length === 0) {
    return (
      <EmptyState
        icon={Globe}
        title={searchActive ? t("hostsNoMatchTitle") : t("hostsNoneTitle")}
        description={searchActive ? t("hostsNoMatchBody") : t("hostsNoneBody")}
        action={
          searchActive ? undefined : (
            <Button asChild size="sm">
              <Link href={ROUTES.DASHBOARD}>{t("hostsScanAHost")}</Link>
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
                // Named by its own words (the host, its count, the latest
                // scan): a label of "Compare scans for <host>" left out the
                // rest, so a speech user could not say what they saw.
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
                    <span>{t("hostScanCount", { count: scans.length })}</span>
                    <span>
                      {t("hostLatest", {
                        when:
                          fmt.relativeTime(scans[0].scanned_at, now) ??
                          scans[0].scanned_at,
                      })}
                    </span>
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
