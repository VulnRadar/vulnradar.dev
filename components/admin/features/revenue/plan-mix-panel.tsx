"use client";

import { barPercent, formatCount, formatMoney } from "./revenue-format";
import {
  RevenueList,
  RevenuePanel,
  RevenueRow,
  SectionError,
} from "./revenue-parts";
import type { PlanMixRow, RevenueOverview } from "./types";

const COLUMNS: Array<{ key: keyof PlanMixRow; label: string }> = [
  { key: "stripeSubscribers", label: "Stripe" },
  { key: "comped", label: "Comped" },
  { key: "gifted", label: "Gifted" },
  { key: "free", label: "Free" },
];

export function PlanMixPanel({ data }: { data: RevenueOverview }) {
  const { planMix, currency } = data;

  if (planMix === null) {
    return (
      <RevenuePanel section="plan-mix" title="Plan mix">
        <SectionError section="the plan mix" />
      </RevenuePanel>
    );
  }

  const widest = Math.max(0, ...planMix.map((plan) => plan.mrrCents));

  return (
    <RevenuePanel
      section="plan-mix"
      title="Plan mix"
      hint={
        <>
          Accounts per plan, split by where the plan comes from. Comped accounts
          are staff, who always hold at least Pro. Gifted plans are granted by
          an admin and are not billed.
        </>
      }
    >
      {planMix.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted-foreground sm:px-5">
          No plans to show.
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
                {COLUMNS.map((col) => (
                  <div key={col.key} className="min-w-0 sm:text-right">
                    <dt className="text-muted-foreground">{col.label}</dt>
                    <dd className="text-sm font-medium tabular-nums text-foreground">
                      {formatCount(plan[col.key] as number)}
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
