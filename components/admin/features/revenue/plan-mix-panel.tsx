"use client";

import { useTranslations } from "next-intl";
import { barPercent, formatCount, formatMoney } from "./revenue-format";
import {
  RevenueList,
  RevenuePanel,
  RevenueRow,
  SectionError,
} from "./revenue-parts";
import type { PlanMixRow, RevenueOverview } from "./types";

export const PLAN_MIX_COLUMNS = [
  "stripeSubscribers",
  "comped",
  "gifted",
  "free",
] as const satisfies ReadonlyArray<keyof PlanMixRow>;

export function PlanMixPanel({ data }: { data: RevenueOverview }) {
  const t = useTranslations("adminContent.revenue");
  const { planMix, currency } = data;

  if (planMix === null) {
    return (
      <RevenuePanel section="plan-mix" title={t("planMix.title")}>
        <SectionError section="planMix" />
      </RevenuePanel>
    );
  }

  const widest = Math.max(0, ...planMix.map((plan) => plan.mrrCents));

  return (
    <RevenuePanel
      section="plan-mix"
      title={t("planMix.title")}
      hint={t("planMix.hint")}
    >
      {planMix.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted-foreground sm:px-5">
          {t("planMix.none")}
        </p>
      ) : (
        <RevenueList>
          {planMix.map((plan) => (
            <RevenueRow key={plan.planId}>
              <div className="min-w-0 sm:w-56">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="text-sm font-medium text-foreground">
                    {plan.planName}
                  </p>
                  <p className="text-sm font-medium tabular-nums text-foreground">
                    {formatMoney(plan.mrrCents, currency)}
                  </p>
                </div>
                <div
                  aria-hidden="true"
                  className="mt-1.5 h-1.5 rounded-full bg-muted"
                >
                  <div
                    className="h-full rounded-full bg-primary/70"
                    style={{ width: `${barPercent(plan.mrrCents, widest)}%` }}
                  />
                </div>
              </div>
              <dl className="grid grid-cols-4 gap-3 text-xs sm:flex sm:gap-6">
                {PLAN_MIX_COLUMNS.map((key) => (
                  <div key={key} className="min-w-0 sm:text-right">
                    <dt className="text-muted-foreground">
                      {t(`planMix.column.${key}`)}
                    </dt>
                    <dd className="text-sm font-medium tabular-nums text-foreground">
                      {formatCount(plan[key])}
                    </dd>
                  </div>
                ))}
              </dl>
            </RevenueRow>
          ))}
        </RevenueList>
      )}
    </RevenuePanel>
  );
}
