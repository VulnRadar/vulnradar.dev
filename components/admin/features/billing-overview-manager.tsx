"use client";

import { useState, useEffect, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { RefreshCw, AlertTriangle } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";
import { InlineAlert } from "@/components/shared/inline-alert";
import { StatusPill } from "@/components/admin/shared";
import {
  RevenueSkeleton,
  RevenueSubtitleBone,
} from "@/components/admin/panel-skeletons";
import { cn } from "@/lib/ui/utils";
import { formatTime } from "@/lib/ui/format-date";
import { API } from "@/lib/config/client-constants";
import { RevenuePanels } from "./revenue/revenue-panels";
import type { RevenueOverview } from "./revenue/types";

const LOAD_FAILED = "Couldn't load revenue";

/**
 * Admin > Revenue. A composition of the panels in ./revenue: the headline
 * strip, what needs attention, the MRR and cash chart, recent payments,
 * upcoming renewals, the plan mix and, collapsed, the AI cost side. The
 * numbers come from GET /api/internal/admin/billing-overview, which reads the
 * local database and never calls Stripe on page load.
 */
export function BillingOverviewManager() {
  const [data, setData] = useState<RevenueOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchOverview = useCallback(async (isInitial = false) => {
    if (isInitial) setLoading(true);
    else setRefreshing(true);
    setError(null);
    try {
      const res = await fetch(`${API.ADMIN}/billing-overview`);
      if (res.ok) {
        setData(await res.json());
      } else {
        const body = await res.json().catch(() => ({}));
        setError(body.error || LOAD_FAILED);
      }
    } catch {
      setError(LOAD_FAILED);
    }
    setLoading(false);
    setRefreshing(false);
  }, []);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-mount: setState only fires after the request resolves, not synchronously in this effect
    fetchOverview(true);
  }, [fetchOverview]);

  const failedWithoutData = !loading && !data && error !== null;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold tracking-tight text-foreground">
              Revenue
            </h2>
            {data?.stripeMode === "test" && (
              <StatusPill tone="warn">Stripe test mode</StatusPill>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            {loading ? (
              <RevenueSubtitleBone />
            ) : data ? (
              `As of ${formatTime(data.generatedAt)}. Read from this app's own records, with no Stripe call.`
            ) : (
              "Subscriptions, payments and what needs a look."
            )}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="h-9 shrink-0 gap-2 px-3 border-border/40"
          onClick={() => fetchOverview(false)}
          disabled={loading || refreshing}
          aria-label="Refresh revenue"
        >
          <RefreshCw
            className={cn("h-4 w-4", refreshing && "animate-spin")}
            aria-hidden="true"
          />
          <span>Refresh</span>
        </Button>
      </div>

      {loading ? (
        <RevenueSkeleton />
      ) : failedWithoutData ? (
        // A failed request is not an empty page: nothing here may read as
        // "no account is past due" when the truth is that nothing loaded.
        <EmptyState
          tone="error"
          icon={AlertTriangle}
          title={LOAD_FAILED}
          description="The request failed, so there are no figures to show. Use Retry to ask again."
          action={
            <Button
              variant="outline"
              size="sm"
              className="h-9 gap-2"
              onClick={() => fetchOverview(false)}
              disabled={refreshing}
            >
              Retry
            </Button>
          }
        />
      ) : (
        data && (
          <>
            {error && (
              <InlineAlert tone="error" title="Couldn't refresh">
                {error}. The figures below are from{" "}
                {formatTime(data.generatedAt)}.
              </InlineAlert>
            )}
            <RevenuePanels data={data} />
          </>
        )
      )}
    </div>
  );
}
