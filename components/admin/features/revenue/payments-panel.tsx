"use client";

import { StatusPill } from "@/components/admin/shared";
import { formatDateTime } from "@/lib/ui/format-date";
import { pluralize } from "@/lib/ui/plural";
import {
  formatMoney,
  PAYMENT_STATUS_LABEL,
  PAYMENT_STATUS_TONE,
  planName,
  stripeDashboardUrl,
} from "./revenue-format";
import {
  AccountCell,
  RevenueList,
  RevenuePanel,
  RevenueRow,
  SectionError,
  StripeLink,
} from "./revenue-parts";
import type { RevenueOverview } from "./types";

export function PaymentsPanel({ data }: { data: RevenueOverview }) {
  const { payments, currency, stripeMode } = data;

  if (payments === null) {
    return (
      <RevenuePanel section="payments" title="Recent payments">
        <SectionError section="recent payments" />
      </RevenuePanel>
    );
  }

  const { last30d, recent } = payments;

  return (
    <RevenuePanel
      section="payments"
      title="Recent payments"
      hint={
        <>
          Payments Stripe reported to this app, newest first, including credit
          pack purchases. A refund or dispute changes the status of its row. A
          payment from a deleted account stays here as &quot;Deleted
          account&quot;.
        </>
      }
      aside={`${pluralize(last30d.count, "payment")} in 30 days`}
    >
      {recent.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted-foreground sm:px-5">
          No payments yet.
        </p>
      ) : (
        <RevenueList>
          {recent.map((row, index) => (
            <RevenueRow key={row.id}>
              <div className="min-w-0 space-y-1">
                {row.kind === "donation" ? (
                  <span className="text-sm text-foreground">Donor</span>
                ) : (
                  <AccountCell account={row} />
                )}
                <p className="text-xs text-muted-foreground">
                  {row.plan ? `${planName(row.plan)}, ` : ""}
                  {formatDateTime(row.at)}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:justify-end">
                <span className="text-sm font-medium tabular-nums text-foreground">
                  {formatMoney(row.amountCents, row.currency ?? currency)}
                </span>
                <StatusPill tone={PAYMENT_STATUS_TONE[row.kind]}>
                  {PAYMENT_STATUS_LABEL[row.kind]}
                </StatusPill>
                <StripeLink
                  href={stripeDashboardUrl(
                    stripeMode,
                    "invoices",
                    row.stripeInvoiceId,
                  )}
                >
                  Invoice
                </StripeLink>
              </div>
            </RevenueRow>
          ))}
        </RevenueList>
      )}
    </RevenuePanel>
  );
}
