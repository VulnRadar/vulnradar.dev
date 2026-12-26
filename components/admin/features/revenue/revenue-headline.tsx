"use client";

import { useTranslations } from "next-intl";
import {
  AlertTriangle,
  DollarSign,
  TrendingDown,
  TrendingUp,
  Users,
} from "lucide-react";
import { StatStrip } from "@/components/admin/shared";
import { InfoHint } from "@/components/shared/info-hint";
import { formatCount, formatMoney, movementLabel } from "./revenue-format";
import type { RevenueOverview } from "./types";

/**
 * The five numbers the owner opens this page for, then the one line of
 * context under them. At risk and Leaving carry the count with the money
 * ("$10 (1)"): at this size a single account is the story, not a percentage.
 */
export function RevenueHeadline({ data }: { data: RevenueOverview }) {
  const { mrr, payments, currency } = data;
  const t = useTranslations("adminContent.revenue");
  const movement = movementLabel(t, mrr.movement30d, currency);

  return (
    <div data-skeleton-section="headline" className="space-y-2">
      <StatStrip
        items={[
          {
            label: t("headline.mrr"),
            icon: DollarSign,
            tone: "success",
            value: formatMoney(mrr.cents, currency),
          },
          {
            label: t("headline.subscribers"),
            icon: Users,
            tone: "primary",
            value: mrr.subscribers,
          },
          {
            label: t("headline.atRisk"),
            icon: AlertTriangle,
            tone: "orange",
            value: `${formatMoney(mrr.atRiskCents, currency)} (${formatCount(mrr.pastDue)})`,
          },
          {
            label: t("headline.net30"),
            icon: TrendingUp,
            tone: "primary",
            value: payments
              ? formatMoney(payments.last30d.netCents, currency)
              : t("headline.unavailable"),
          },
          {
            label: t("headline.leaving"),
            icon: TrendingDown,
            tone: "destructive",
            value: `${formatMoney(mrr.leavingCents, currency)} (${formatCount(mrr.canceling)})`,
          },
        ]}
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {movement && (
          <span className="font-medium tabular-nums text-foreground">
            {movement}
          </span>
        )}
        <span className="inline-flex items-center">
          {t("headline.countsAsMrr")}
          <InfoHint label={t("headline.aboutMrr")} size="lg" align="start">
            {t("headline.mrrHint")}
          </InfoHint>
        </span>
        <span className="inline-flex items-center">
          {t("headline.atRisk")}
          <InfoHint label={t("headline.aboutAtRisk")} size="lg" align="start">
            {data.dunning
              ? t("headline.atRiskHint", {
                  attempts: data.dunning.policyAttempts,
                })
              : t("headline.atRiskHintNoPolicy")}
          </InfoHint>
        </span>
        <span className="inline-flex items-center">
          {t("headline.leaving")}
          <InfoHint label={t("headline.aboutLeaving")} size="lg" align="start">
            {t("headline.leavingHint")}
          </InfoHint>
        </span>
        {mrr.estimatedRows > 0 && (
          <span className="inline-flex items-center">
            {t("headline.catalogPriced", { count: mrr.estimatedRows })}
            <InfoHint
              label={t("headline.aboutCatalog")}
              size="lg"
              align="start"
            >
              {t("headline.catalogHint", { count: mrr.estimatedRows })}
            </InfoHint>
          </span>
        )}
      </div>
    </div>
  );
}
