"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Activity, RefreshCw, ServerCrash } from "lucide-react";
import { cn } from "@/lib/ui/utils";
import { HealthListSkeleton, SkeletonRegion } from "@/components/admin/shared";
import { HealthRows } from "./health-rows";
import {
  buildHealthRows,
  formatGeneratedAt,
  type HealthReport,
} from "./health-overview-utils";

/**
 * Admin > Overview. AUDIT-014 qols-02: the panel used to land on the user
 * directory behind two rows of headcount counters, none of which can go red,
 * so nothing anywhere answered "is anything wrong right now". This is one
 * status list, worst first, of the signals that can actually indicate a
 * fault: scanner backlog, engine failures (a user's Cancel or a down target
 * is not one), background workers that are failing or have stopped ticking,
 * schedules that are overdue, backup age against the configured interval,
 * error volume, mail delivery, unresolved alerts, tickets waiting on staff,
 * staff invites that expired unaccepted, and an available update.
 *
 * A divided list rather than another card grid, per design-language.md D4:
 * these rows are one comparison down a single column (which of these is
 * red), which a list answers and a grid of tiles does not.
 */
export function HealthOverview({
  metrics,
  loading,
  refreshing,
  loadFailed,
  updateAvailable,
  onRefresh,
  onNavigate,
}: {
  metrics: HealthReport | null;
  loading: boolean;
  refreshing: boolean;
  loadFailed: boolean;
  updateAvailable: boolean;
  onRefresh: () => void;
  onNavigate: (tab: string) => void;
}) {
  const rows = buildHealthRows(metrics, { updateAvailable });
  // A configuration fault with no tab to send anyone to, so it is not a
  // buildHealthRows row. It still counts: a header saying nothing needs
  // attention above a warning would contradict it.
  const tlsWarning = metrics?.databaseTls?.warning ?? null;
  const rowsWorst = rows.length > 0 ? rows[0].state : "ok";
  const worst = tlsWarning && rowsWorst !== "crit" ? "warn" : rowsWorst;
  const problems =
    rows.filter((r) => r.state === "crit" || r.state === "warn").length +
    (tlsWarning ? 1 : 0);
  const asOf = formatGeneratedAt(metrics?.generatedAt ?? null);

  return (
    <Card data-skeleton-section="health" className="overflow-hidden">
      <CardHeader className="pb-4 pt-5 px-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={cn(
                "p-2 rounded-lg shrink-0",
                worst === "crit"
                  ? "bg-destructive/10"
                  : worst === "warn"
                    ? "bg-[hsl(var(--warning))]/10"
                    : "bg-primary/10",
              )}
            >
              <Activity
                className={cn(
                  "h-4 w-4",
                  worst === "crit"
                    ? "text-destructive"
                    : worst === "warn"
                      ? "text-[hsl(var(--warning))]"
                      : "text-primary",
                )}
                aria-hidden="true"
              />
            </div>
            <div className="min-w-0">
              {/* No truncate: the parent is min-w-0 and the refresh button is
                  shrink-0, so the only thing an ellipsis could ever eat here
                  is the two words we wrote. */}
              <CardTitle className="text-base font-semibold">
                System Health
              </CardTitle>
              <p className="text-xs text-muted-foreground mt-0.5">
                {loading
                  ? "Checking..."
                  : problems === 0
                    ? "Nothing needs attention right now."
                    : `${problems} ${problems === 1 ? "check needs" : "checks need"} attention.`}
                {/* Its own line on a phone, held while loading: the count wrapping
                    after the data landed pushed the list down. */}
                <span className="block sm:inline">
                  {asOf && !loading ? ` Checked ${asOf}.` : "\u00a0"}
                </span>
              </p>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="h-9 px-3 gap-2 border-border/40 shrink-0"
            onClick={onRefresh}
            disabled={loading || refreshing}
            aria-label="Refresh system health"
          >
            <RefreshCw
              className={cn("h-4 w-4", refreshing && "animate-spin")}
              aria-hidden="true"
            />
            <span className="hidden sm:inline">Refresh</span>
          </Button>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {loading && rows.length === 0 ? (
          // The same row shape the list below renders, not a stat strip: this
          // panel stopped being a row of counters when it became the health
          // list, and a strip here made the card change shape twice on load.
          // No row count either: it said six against the eight buildHealthRows
          // emits, so the card grew by two rows as the metrics landed.
          <SkeletonRegion label="Loading health checks">
            <HealthListSkeleton />
          </SkeletonRegion>
        ) : loadFailed && rows.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-5 py-10 text-center">
            <ServerCrash
              className="h-6 w-6 text-destructive"
              aria-hidden="true"
            />
            <p className="text-sm font-medium">
              Couldn&apos;t read the health checks
            </p>
            <p className="max-w-xs text-xs text-muted-foreground">
              The request failed, so this screen cannot tell you whether
              anything is wrong. Retry, then check the error logs.
            </p>
          </div>
        ) : (
          <HealthRows
            rows={rows}
            tlsWarning={tlsWarning}
            onNavigate={onNavigate}
          />
        )}
      </CardContent>
    </Card>
  );
}
