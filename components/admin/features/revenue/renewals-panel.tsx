"use client";

import { StatusPill } from "@/components/admin/shared";
import { formatMoney, planName, renewalLabel } from "./revenue-format";
import {
  AccountCell,
  RevenueList,
  RevenuePanel,
  RevenueRow,
  SectionError,
} from "./revenue-parts";
import type { RevenueOverview } from "./types";

export function RenewalsPanel({ data }: { data: RevenueOverview }) {
  const { renewals, currency } = data;

  if (renewals === null) {
    return (
      <RevenuePanel section="renewals" title="Upcoming renewals">
        <SectionError section="upcoming renewals" />
      </RevenuePanel>
    );
  }

  return (
    <RevenuePanel
      section="renewals"
      title="Upcoming renewals"
      hint={
        <>
          Subscriptions that renew in the next 14 days, soonest first. A
          subscription set to cancel at the period end shows as ending instead
          of renewing.
        </>
      }
    >
      {renewals.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted-foreground sm:px-5">
          No renewals in the next 14 days.
        </p>
      ) : (
        <RevenueList>
          {renewals.map((row, index) => (
            <RevenueRow key={`${row.userId ?? "gone"}-${row.at}-${index}`}>
              <div className="min-w-0 space-y-1">
                <AccountCell account={row} />
                <p className="text-xs text-muted-foreground">
                  {planName(row.plan)}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:justify-end">
                <span className="text-sm font-medium tabular-nums text-foreground">
                  {formatMoney(row.amountCents, currency)}
                </span>
                <StatusPill tone={row.ends ? "warn" : "neutral"}>
                  {renewalLabel(row.at, row.ends)}
                </StatusPill>
              </div>
            </RevenueRow>
          ))}
        </RevenueList>
      )}
    </RevenuePanel>
  );
}
