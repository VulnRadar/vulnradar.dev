"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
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

type Mode = "mrr" | "cash";

const CAPTION: Record<Mode, string> = {
  mrr: "One point a day, recorded the first time this page is read that day.",
  cash: "Includes payments from deleted accounts, so a month does not shrink when a customer leaves.",
};

export function TrendPanel({ data }: { data: RevenueOverview }) {
  const [mode, setMode] = useState<Mode>("mrr");
  const { trend, payments, currency } = data;

  const sourceMissing = mode === "mrr" ? trend === null : payments === null;
  const mrrPoints = trend ?? [];
  const months = payments?.cashByMonth ?? [];

  const tooFew =
    mode === "mrr" ? mrrPoints.length < MIN_TREND_POINTS : months.length === 0;
  const summary =
    mode === "mrr"
      ? mrrTrendSummary(mrrPoints, currency)
      : cashTrendSummary(months, currency);

  return (
    <RevenuePanel
      section="trend"
      title="MRR and cash"
      hint={
        <>
          MRR is the monthly recurring figure from the headline, recorded once a
          day. Cash is what was actually received each month, with refunds shown
          beside it. They differ because yearly plans are paid once and credit
          packs are one-off.
        </>
      }
      aside={
        <div
          role="group"
          aria-label="Chart"
          className="flex items-center gap-1"
        >
          {(["mrr", "cash"] as const).map((key) => (
            <Button
              key={key}
              type="button"
              size="sm"
              variant={mode === key ? "secondary" : "ghost"}
              aria-pressed={mode === key}
              className="h-8 px-3"
              onClick={() => setMode(key)}
            >
              {key === "mrr" ? "MRR" : "Cash"}
            </Button>
          ))}
        </div>
      }
    >
      {sourceMissing ? (
        <SectionError
          section={mode === "mrr" ? "the MRR trend" : "cash received"}
        />
      ) : tooFew ? (
        <p className="px-4 py-6 text-sm text-muted-foreground sm:px-5">
          {mode === "mrr"
            ? "Tracking starts today. The chart needs two days of data."
            : "No payments yet."}
        </p>
      ) : (
        <div className="space-y-3 p-4 sm:p-5">
          <div role="img" aria-label={summary}>
            <TrendChart
              mode={mode}
              currency={currency}
              data={
                mode === "mrr" ? mrrChartData(mrrPoints) : cashChartData(months)
              }
            />
          </div>
          <p className="text-xs text-muted-foreground">{CAPTION[mode]}</p>
          <details className="text-xs text-muted-foreground">
            <summary className="-my-1 w-fit cursor-pointer rounded-sm py-1 hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
              Show the numbers
            </summary>
            <div className="mt-2 max-h-56 overflow-auto">
              <table className="w-full text-left tabular-nums">
                <thead>
                  <tr>
                    <th scope="col" className="py-1 pr-3 font-medium">
                      {mode === "mrr" ? "Date" : "Month"}
                    </th>
                    {mode === "mrr" ? (
                      <>
                        <th scope="col" className="py-1 pr-3 font-medium">
                          MRR
                        </th>
                        <th scope="col" className="py-1 font-medium">
                          Subscribers
                        </th>
                      </>
                    ) : (
                      <>
                        <th scope="col" className="py-1 pr-3 font-medium">
                          Paid
                        </th>
                        <th scope="col" className="py-1 font-medium">
                          Refunded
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
