"use client";

import Link from "next/link";
import { Clock, Lock } from "lucide-react";
import { cn } from "@/lib/ui/utils";
import { ROUTES, SEVERITY_LEVELS } from "@/lib/config/client-constants";
import {
  VERDICT,
  SAFETY_RATING_LABEL,
} from "@/components/public-scans/public-scans-types";
import { SeverityPill } from "@/components/history/severity-pill";
import { formatDateTime } from "@/lib/ui/format-date";
import { formatRelativeTime, type AssetRow } from "./assets-types";

/**
 * The History list for one host: its own scans, private ones included, which
 * is the view an owner can act on.
 */
export function assetHistoryHref(host: string): string {
  return `${ROUTES.HISTORY}?q=${encodeURIComponent(host)}`;
}

/**
 * One host row. On "My scans" the row opens that host's scans in History
 * (/history?q=host), for private and public hosts alike: the public report at
 * /host/[hostname] reads host_reputation, which every private scan is
 * deliberately excluded from, so it was the wrong first stop for a host the
 * caller scanned privately and sent them to an unfiltered list instead. A
 * public latest scan keeps its report as the secondary link. On "All public
 * hosts" the rows are not the caller's scans at all, so the report is the only
 * place there is to go. Same rail/verdict language as
 * components/public-scans/public-scan-row.tsx so "Clean / Caution /
 * Exploitable" reads identically everywhere it appears.
 */
export function AssetRowItem({
  asset,
  scope = "mine",
}: {
  asset: AssetRow;
  scope?: "mine" | "all";
}) {
  const verdict = VERDICT[asset.safetyRating];
  const summary = asset.summary || {};
  const owned = scope === "mine";

  return (
    <div className="group relative isolate flex flex-col gap-2.5 border-l-2 border-transparent py-3.5 pl-4 pr-4 transition-colors hover:bg-muted/30 focus-within:bg-muted/30 sm:grid sm:grid-cols-[1fr_110px_1fr_110px] sm:items-center sm:gap-4">
      <span
        aria-hidden
        className={cn("absolute inset-y-0 left-0 w-[3px]", verdict.rail)}
      />

      {/* Host + scan count. The host name is the row's link and its ::after
          stretches over the whole row; the secondary link lifts itself above
          that with z-10. */}
      <div className="min-w-0">
        <Link
          href={owned ? assetHistoryHref(asset.host) : ROUTES.HOST(asset.host)}
          className="block truncate rounded-sm font-mono text-sm font-medium text-foreground outline-hidden after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
        >
          {asset.host}
        </Link>
        <p className="flex items-center gap-2 text-[11px] text-muted-foreground">
          <span>
            {asset.scanCount} {asset.scanCount === 1 ? "scan" : "scans"}
          </span>
          {!asset.isPublic && (
            <span className="inline-flex items-center gap-0.5">
              <Lock aria-hidden className="h-2.5 w-2.5" />
              {/* The row is one link, so this cannot be a hint button. On My
                  scans the link goes to History, because a private scan has
                  no public host page to open. */}
              {owned ? "private, opens History" : "private"}
            </span>
          )}
          {owned && asset.isPublic && (
            <Link
              href={ROUTES.HOST(asset.host)}
              className="relative z-10 -my-1.5 rounded-sm py-1.5 text-primary underline-offset-2 hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              Public report
            </Link>
          )}
        </p>
      </div>

      {/* Verdict */}
      <div className="flex items-center">
        <span className={cn("text-xs font-medium", verdict.text)}>
          {SAFETY_RATING_LABEL[asset.safetyRating]}
        </span>
      </div>

      {/* Severity counts from the latest scan */}
      <div className="flex flex-wrap items-center gap-1">
        {asset.findingsCount === 0 ? (
          <span className="text-xs text-muted-foreground">0 findings</span>
        ) : (
          <>
            <SeverityPill
              severity={SEVERITY_LEVELS.CRITICAL}
              count={summary.critical || 0}
            />
            <SeverityPill
              severity={SEVERITY_LEVELS.HIGH}
              count={summary.high || 0}
            />
            <SeverityPill
              severity={SEVERITY_LEVELS.MEDIUM}
              count={summary.medium || 0}
            />
            <SeverityPill
              severity={SEVERITY_LEVELS.LOW}
              count={summary.low || 0}
            />
            <SeverityPill
              severity={SEVERITY_LEVELS.INFO}
              count={summary.info || 0}
            />
          </>
        )}
      </div>

      {/* Last scanned */}
      <div
        className="flex items-center gap-1 text-[11px] text-muted-foreground sm:justify-end"
        title={formatDateTime(asset.latestScannedAt)}
      >
        <Clock aria-hidden className="h-3 w-3 shrink-0" />
        {formatRelativeTime(asset.latestScannedAt)}
      </div>
    </div>
  );
}
