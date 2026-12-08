"use client";

import { AlertTriangle, CreditCard, LogOut, Users, Wallet } from "lucide-react";
import { StatBar } from "@/components/admin/shared";
import { InfoHint } from "@/components/shared/info-hint";
import { pluralize } from "@/lib/ui/plural";
import {
  formatCount,
  formatMoney,
  movementLabel,
  ordinalWord,
} from "./revenue-format";
import type { RevenueOverview } from "./types";

/**
 * The five numbers the owner opens this page for, then the one line of
 * context under them. At risk and Leaving carry the count with the money
 * ("$10 (1)"): at this size a single account is the story, not a percentage.
 */
export function RevenueHeadline({ data }: { data: RevenueOverview }) {
  const { mrr, payments, currency } = data;
  const movement = movementLabel(mrr.movement30d, currency);
  const cancelRule = data.dunning
    ? `A ${ordinalWord(data.dunning.policyAttempts)} failed attempt cancels the plan automatically.`
    : "Repeated failed attempts cancel the plan automatically.";

  return (
    <div className="space-y-2">
      <StatBar
        items={[
          {
            label: "MRR",
            value: formatMoney(mrr.cents, currency),
            icon: Wallet,
            tone: "primary",
          },
          {
            label: "Subscribers",
            value: mrr.subscribers,
            icon: Users,
            tone: "success",
          },
          {
            label: "At risk",
            value: `${formatMoney(mrr.atRiskCents, currency)} (${formatCount(mrr.atRiskCount)})`,
            icon: AlertTriangle,
            tone: mrr.atRiskCents > 0 ? "destructive" : "muted",
          },
          {
            label: "Leaving",
            value: `${formatMoney(mrr.leavingCents, currency)} (${formatCount(mrr.leavingCount)})`,
            icon: LogOut,
            tone: mrr.leavingCents > 0 ? "severity-medium" : "muted",
          },
          {
            label: "Net, 30 days",
            value: payments
              ? formatMoney(payments.last30d.netCents, currency)
              : "Unavailable",
            icon: CreditCard,
            tone: "primary",
          },
        ]}
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {movement && (
          <span className="font-medium tabular-nums text-foreground">
            MRR {movement}
          </span>
        )}
        <span className="inline-flex items-center">
          What counts as MRR
          <InfoHint label="About MRR" size="lg" align="start">
            Monthly recurring revenue: active, past due and cancel-at-period-end
            subscriptions at the amount Stripe bills each month, before tax,
            with a yearly plan counted as one twelfth. Trials, staff accounts
            and gifted plans are not counted. This follows Stripe&apos;s own
            definition, so it should match the Stripe dashboard.
          </InfoHint>
        </span>
        <span className="inline-flex items-center">
          At risk
          <InfoHint label="About at risk" size="lg" align="start">
            Subscriptions whose last renewal payment failed. They still count in
            MRR until the plan is cancelled. {cancelRule}
          </InfoHint>
        </span>
        <span className="inline-flex items-center">
          Leaving
          <InfoHint label="About leaving" size="lg" align="start">
            Subscriptions set to cancel at the end of the current period. They
            are paid until then.
          </InfoHint>
        </span>
        {mrr.estimatedRows > 0 && (
          <span className="inline-flex items-center">
            {pluralize(mrr.estimatedRows, "subscription")} priced from the
            catalog
            <InfoHint label="About catalog pricing" size="lg" align="start">
              {mrr.estimatedRows}{" "}
              {mrr.estimatedRows === 1
                ? "subscription is"
                : "subscriptions are"}{" "}
              priced from the catalog because no billed amount has been recorded
              for {mrr.estimatedRows === 1 ? "it" : "them"} yet.{" "}
              {mrr.estimatedRows === 1 ? "It fills" : "They fill"} in at{" "}
              {mrr.estimatedRows === 1 ? "its" : "their"} next renewal.
            </InfoHint>
          </span>
        )}
      </div>
    </div>
  );
}
