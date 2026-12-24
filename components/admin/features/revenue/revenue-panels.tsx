"use client";

import { Info, ExternalLink } from "lucide-react";
import { InlineAlert } from "@/components/shared/inline-alert";
import { AiUsagePanel } from "./ai-usage-panel";
import { AttentionPanel } from "./attention-panel";
import { PaymentsPanel } from "./payments-panel";
import { PlanMixPanel } from "./plan-mix-panel";
import { RenewalsPanel } from "./renewals-panel";
import { RevenueHeadline } from "./revenue-headline";
import { StripeSetupPanel } from "./stripe-setup-panel";
import { TrendPanel } from "./trend-panel";
import type { RevenueOverview } from "./types";

/**
 * Everything under the Revenue heading. Its own component so the loading
 * picture is these panels, drawn blank over what the server already read
 * (components/admin/panel-skeletons.tsx).
 */
export function RevenuePanels({ data }: { data: RevenueOverview }) {
  if (!data.billingEnabled) {
    return (
      <div className="flex items-start gap-3 rounded-lg border border-border/50 bg-muted/20 p-4">
        <div className="shrink-0 rounded-md bg-muted p-2">
          <Info className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        </div>
        <div className="min-w-0 space-y-1">
          <p className="text-sm font-medium text-foreground">
            Billing is off on this deployment
          </p>
          <p className="text-sm text-muted-foreground">
            Every account is unlimited whatever plan is stored on it, so there
            is no revenue to report here.
          </p>
        </div>
      </div>
    );
  }
  return (
    <>
      {!data.hasWebhookHistory && (
        <>
          <InlineAlert tone="info" live="off">
            No Stripe webhook events have been received on this deployment, so
            these figures come from the plan columns and catalog prices.
          </InlineAlert>
          <StripeSetupPanel />
        </>
      )}
      <RevenueHeadline data={data} />
      <AttentionPanel data={data} />
      <TrendPanel data={data} />
      <PaymentsPanel data={data} />
      <RenewalsPanel data={data} />
      <PlanMixPanel data={data} />
      <AiUsagePanel report={data.aiUsage} />
      {data.stripeMode !== "unknown" && (
        <p className="text-xs text-muted-foreground">
          <a
            href={`https://dashboard.stripe.com/${data.stripeMode === "test" ? "test/" : ""}subscriptions`}
            target="_blank"
            rel="noopener noreferrer"
            className="-my-1 inline-flex items-center gap-1 rounded-sm py-1 text-primary hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            Open subscriptions in Stripe
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
            <span className="sr-only">(opens in a new tab)</span>
          </a>{" "}
          for cohort retention, lifetime value and forecasts.
        </p>
      )}
    </>
  );
}
