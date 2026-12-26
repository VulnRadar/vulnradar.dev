"use client";

import { useLocale, useTranslations } from "next-intl";
import { StatusPill } from "@/components/admin/shared";
import { createFormatters } from "@/lib/i18n/format";
import {
  formatMoney,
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
  const t = useTranslations("adminContent.revenue");
  const fmt = createFormatters(useLocale());
  const { payments, currency, stripeMode } = data;

  if (payments === null) {
    return (
      <RevenuePanel section="payments" title={t("payments.title")}>
        <SectionError section="payments" />
      </RevenuePanel>
    );
  }

  const { last30d, recent } = payments;

  return (
    <RevenuePanel
      section="payments"
      title={t("payments.title")}
      hint={t("payments.hint")}
      aside={t("payments.in30Days", { count: last30d.count })}
    >
      {recent.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted-foreground sm:px-5">
          {t("payments.none")}
        </p>
      ) : (
        <RevenueList>
          {recent.map((row, index) => (
            <RevenueRow key={row.id}>
              <div className="min-w-0 space-y-1">
                {row.kind === "donation" ? (
                  <span className="text-sm text-foreground">
                    {t("payments.donor")}
                  </span>
                ) : (
                  <AccountCell account={row} />
                )}
                <p className="text-xs text-muted-foreground">
                  {row.plan
                    ? t("payments.planAndDate", {
                        plan: planName(t, row.plan),
                        date: fmt.dateTime(row.at) ?? t("unknownDate"),
                      })
                    : (fmt.dateTime(row.at) ?? t("unknownDate"))}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:justify-end">
                <span className="text-sm font-medium tabular-nums text-foreground">
                  {formatMoney(row.amountCents, row.currency ?? currency)}
                </span>
                <StatusPill tone={PAYMENT_STATUS_TONE[row.kind]}>
                  {t(`payments.status.${row.kind}`)}
                </StatusPill>
                <StripeLink
                  href={stripeDashboardUrl(
                    stripeMode,
                    "invoices",
                    row.stripeInvoiceId,
                  )}
                >
                  {t("invoice")}
                </StripeLink>
              </div>
            </RevenueRow>
          ))}
        </RevenueList>
      )}
    </RevenuePanel>
  );
}
