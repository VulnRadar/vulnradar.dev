"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { SkeletonBlock } from "@/components/shared/skeleton";
import {
  cashChartData,
  cashTrendSummary,
  formatMoney,
  MIN_TREND_POINTS,
  mrrChartData,
  mrrTrendSummary,
} from "./revenue-format";
import { RevenuePanel, SectionError } from "./revenue-parts";
import type { RevenueOverview } from "./types";

// `loading` reserves the chart's height. next/dynamic with ssr:false would
// otherwise suspend the nearest boundary, which for an admin tab is the whole
// route skeleton.
const TrendChart = dynamic(
  () => import("./trend-chart").then((m) => ({ default: m.TrendChart })),
  {
    ssr: false,
    loading: () => <SkeletonBlock width="100%" height={160} />,
  },
);

export const TREND_MODES = ["mrr", "cash"] as const;
type Mode = (typeof TREND_MODES)[number];

export function TrendPanel({ data }: { data: RevenueOverview }) {
  const t = useTranslations("adminContent.revenue");
  const locale = useLocale();
  const [mode, setMode] = useState<Mode>("mrr");
  const { trend, payments, currency } = data;

  const sourceMissing = mode === "mrr" ? trend === null : payments === null;
  const mrrPoints = trend ?? [];
  const months = payments?.cashByMonth ?? [];

  const tooFew =
    mode === "mrr" ? mrrPoints.length < MIN_TREND_POINTS : months.length === 0;
  const summary =
    mode === "mrr"
      ? mrrTrendSummary(t, locale, mrrPoints, currency)
      : cashTrendSummary(t, months, currency);

  return (
    <RevenuePanel
      section="trend"
      title={t("trend.title")}
      hint={t("trend.hint")}
      aside={
        <div
          role="group"
          aria-label={t("trend.chart")}
          className="flex items-center gap-1"
        >
          {TREND_MODES.map((key) => (
            <Button
              key={key}
              type="button"
              size="sm"
              variant={mode === key ? "secondary" : "ghost"}
              aria-pressed={mode === key}
              className="h-8 px-3"
              onClick={() => setMode(key)}
            >
              {t(`trend.${key}`)}
            </Button>
          ))}
        </div>
      }
    >
      {sourceMissing ? (
        <SectionError section={mode === "mrr" ? "mrrTrend" : "cash"} />
      ) : tooFew ? (
        <p className="px-4 py-6 text-sm text-muted-foreground sm:px-5">
          {mode === "mrr" ? t("trend.tooShort") : t("payments.none")}
        </p>
      ) : (
        <div className="space-y-3 p-4 sm:p-5">
          <div role="img" aria-label={summary}>
            <TrendChart
              mode={mode}
              currency={currency}
              data={
                mode === "mrr"
                  ? mrrChartData(mrrPoints, locale)
                  : cashChartData(months, locale)
              }
            />
          </div>
          <p className="text-xs text-muted-foreground">
            {t(`trend.caption.${mode}`)}
          </p>
          <details className="text-xs text-muted-foreground">
            <summary className="-my-1 w-fit cursor-pointer rounded-sm py-1 hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
              {t("trend.showNumbers")}
            </summary>
            <div className="mt-2 max-h-56 overflow-auto">
              <table className="w-full text-left tabular-nums">
                <thead>
                  <tr>
                    <th scope="col" className="py-1 pr-3 font-medium">
                      {mode === "mrr" ? t("trend.date") : t("trend.month")}
                    </th>
                    {mode === "mrr" ? (
                      <>
                        <th scope="col" className="py-1 pr-3 font-medium">
                          {t("trend.mrr")}
                        </th>
                        <th scope="col" className="py-1 font-medium">
                          {t("trend.subscribers")}
                        </th>
                      </>
                    ) : (
                      <>
                        <th scope="col" className="py-1 pr-3 font-medium">
                          {t("trend.paid")}
                        </th>
                        <th scope="col" className="py-1 font-medium">
                          {t("trend.refunded")}
                        </th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {mode === "mrr"
                    ? mrrPoints.map((p) => (
                        <tr key={p.date}>
                          <th scope="row" className="py-1 pr-3 font-normal">
                            {p.date}
                          </th>
                          <td className="py-1 pr-3">
                            {formatMoney(p.mrrCents, currency)}
                          </td>
                          <td className="py-1">{p.subscribers}</td>
                        </tr>
                      ))
                    : months.map((m) => (
                        <tr key={m.month}>
                          <th scope="row" className="py-1 pr-3 font-normal">
                            {m.month.slice(0, 7)}
                          </th>
                          <td className="py-1 pr-3">
                            {formatMoney(m.paidCents, currency)}
                          </td>
                          <td className="py-1">
                            {formatMoney(m.refundedCents, currency)}
                          </td>
                        </tr>
                      ))}
                </tbody>
              </table>
            </div>
          </details>
        </div>
      )}
    </RevenuePanel>
  );
}
