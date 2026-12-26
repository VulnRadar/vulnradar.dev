"use client";

import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Check } from "lucide-react";
import { StatusPill } from "@/components/admin/shared";
import {
  day,
  formatMoney,
  dunningHeadline,
  nextRetryLabel,
  planName,
  stripeDashboardUrl,
  type RevenueT,
} from "./revenue-format";
import {
  AccountCell,
  RevenueList,
  RevenuePanel,
  RevenueRow,
  SectionError,
  StripeLink,
} from "./revenue-parts";
import type {
  Anomaly,
  AttentionItem,
  CancelledAccount,
  DunningAccount,
  RevenueOverview,
} from "./types";

type Extra = Exclude<
  AttentionItem,
  { kind: "past_due" } | { kind: "past_due_beyond_policy" }
>;

/** Past-due accounts are drawn from the dunning list, which carries their
 *  attempt facts, so the attention items of those kinds are not drawn twice. */
function extraItems(items: AttentionItem[]): Extra[] {
  return items.filter(
    (item): item is Extra =>
      item.kind !== "past_due" && item.kind !== "past_due_beyond_policy",
  );
}

function anomalyMessage(t: RevenueT, anomaly: Anomaly): string {
  const plan = planName(t, anomaly.plan);
  if (anomaly.kind === "paid_plan_without_subscription") {
    return t("attention.onPlanNoSubscription", { plan });
  }
  return anomaly.subscriptionStatus
    ? t("attention.liveSubscription", {
        status: anomaly.subscriptionStatus,
        plan,
      })
    : t("attention.liveSubscriptionUnknown", { plan });
}

const num = (chunks: ReactNode) => (
  <span className="tabular-nums">{chunks}</span>
);

function DunningRow({
  account,
  policyAttempts,
  mode,
  currency,
}: {
  account: DunningAccount;
  policyAttempts: number;
  mode: RevenueOverview["stripeMode"];
  currency: string;
}) {
  const t = useTranslations("adminContent.revenue");
  const locale = useLocale();
  return (
    <RevenueRow tone={account.pastLimit ? "crit" : undefined}>
      <div className="min-w-0 space-y-1">
        <AccountCell account={account} />
        <p className="text-xs text-muted-foreground">
          <span className="font-medium text-foreground">
            {planName(t, account.plan)}
          </span>{" "}
          {account.amountDueCents !== null && (
            <span className="tabular-nums">
              {formatMoney(
                account.amountDueCents,
                account.currency ?? currency,
              )}
            </span>
          )}
        </p>
        <p className="text-xs text-muted-foreground">
          {t("attention.statusSentences", {
            headline: dunningHeadline(t, locale, account, policyAttempts),
            retry: nextRetryLabel(t, locale, account.nextAttemptAt),
          })}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:justify-end">
        {account.pastLimit ? (
          <StatusPill tone="crit" className="whitespace-normal">
            {t("attention.pastLimit")}
          </StatusPill>
        ) : (
          account.cancelsOnNextFailure && (
            <StatusPill tone="warn" className="whitespace-normal">
              {t("attention.nextFailureCancels", {
                attempts: policyAttempts,
              })}
            </StatusPill>
          )
        )}
        <StripeLink
          href={stripeDashboardUrl(mode, "invoices", account.stripeInvoiceId)}
        >
          {t("invoice")}
        </StripeLink>
      </div>
    </RevenueRow>
  );
}

function ExtraRow({
  item,
  mode,
  currency,
}: {
  item: Extra;
  mode: RevenueOverview["stripeMode"];
  currency: string;
}) {
  const t = useTranslations("adminContent.revenue");
  const locale = useLocale();
  switch (item.kind) {
    case "dispute_open": {
      const { dispute } = item;
      return (
        <RevenueRow tone="crit">
          <div className="min-w-0 space-y-1">
            {dispute.userId !== null || dispute.email ? (
              <AccountCell account={dispute} />
            ) : (
              <p className="text-sm text-foreground">
                {t("attention.noMatchingAccount")}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              {dispute.amountCents !== null
                ? t.rich("attention.disputed", {
                    num,
                    amount: formatMoney(
                      dispute.amountCents,
                      dispute.currency ?? currency,
                    ),
                    date: day(t, locale, dispute.openedAt),
                  })
                : t("attention.disputedNoAmount", {
                    date: day(t, locale, dispute.openedAt),
                  })}{" "}
              {dispute.dueBy
                ? t("attention.respondBy", {
                    date: day(t, locale, dispute.dueBy),
                  })
                : t("attention.noDeadline")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:justify-end">
            <StatusPill tone="crit">{t("attention.disputeOpen")}</StatusPill>
            <StripeLink
              href={stripeDashboardUrl(
                mode,
                "payments",
                dispute.stripeChargeId,
              )}
            >
              {t("attention.payment")}
            </StripeLink>
          </div>
        </RevenueRow>
      );
    }
    case "unmatched_payment": {
      const { payment } = item;
      return (
        <RevenueRow tone="crit">
          <div className="min-w-0 space-y-1">
            <p className="text-sm text-foreground">
              {payment.amountCents !== null
                ? t.rich("attention.paidNoAccount", {
                    num,
                    amount: formatMoney(
                      payment.amountCents,
                      payment.currency ?? currency,
                    ),
                  })
                : t("attention.paidNoAccountNoAmount")}
            </p>
            <p className="text-xs text-muted-foreground">
              {day(t, locale, payment.at)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 sm:justify-end">
            <StripeLink
              href={stripeDashboardUrl(
                mode,
                "customers",
                payment.stripeCustomerId,
              )}
            >
              {t("attention.customer")}
            </StripeLink>
            <StripeLink
              href={stripeDashboardUrl(
                mode,
                "invoices",
                payment.stripeInvoiceId,
              )}
            >
              {t("invoice")}
            </StripeLink>
          </div>
        </RevenueRow>
      );
    }
    case "anomaly":
      return (
        <RevenueRow>
          <div className="min-w-0 space-y-1">
            <AccountCell account={item.anomaly} />
            <p className="text-xs text-muted-foreground">
              {anomalyMessage(t, item.anomaly)}
            </p>
          </div>
          <StatusPill tone="warn">{t("attention.disagree")}</StatusPill>
        </RevenueRow>
      );
  }
}

function CancelledRow({
  account,
  currency,
}: {
  account: CancelledAccount;
  currency: string;
}) {
  const t = useTranslations("adminContent.revenue");
  const locale = useLocale();
  const values = {
    plan: planName(t, account.plan),
    date: day(t, locale, account.at),
  };
  return (
    <RevenueRow>
      <div className="min-w-0 space-y-1">
        <AccountCell account={account} />
        <p className="text-xs text-muted-foreground">
          {account.attempts !== null
            ? t("attention.cancelledAttempts", {
                ...values,
                count: account.attempts,
              })
            : t("attention.cancelled", values)}
        </p>
      </div>
      <p className="text-sm font-medium tabular-nums text-foreground sm:text-right">
        {t.rich("attention.mrrLost", {
          amount: formatMoney(Math.abs(account.mrrLostCents), currency),
          muted: (chunks) => (
            <span className="ml-1 text-xs font-normal text-muted-foreground">
              {chunks}
            </span>
          ),
        })}
      </p>
    </RevenueRow>
  );
}

export function AttentionPanel({ data }: { data: RevenueOverview }) {
  const t = useTranslations("adminContent.revenue");
  const { attention, dunning, stripeMode } = data;

  if (attention === null || dunning === null) {
    return (
      <RevenuePanel section="attention" title={t("attention.title")}>
        <SectionError section="attention" />
      </RevenuePanel>
    );
  }

  const extras = extraItems(attention);
  const total = dunning.accounts.length + extras.length;
  const cancelled = dunning.cancelledForNonPayment30d ?? [];

  return (
    <RevenuePanel
      section="attention"
      title={t("attention.title")}
      aside={total > 0 ? t("attention.open", { total }) : undefined}
      hint={t("attention.hint", { attempts: dunning.policyAttempts })}
    >
      {total === 0 ? (
        <p
          role="status"
          className="flex items-center gap-2 px-4 py-3 text-sm text-[hsl(var(--success))] sm:px-5"
        >
          <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
          {t("attention.nothing")}
        </p>
      ) : (
        <RevenueList>
          {dunning.accounts.map((account) => (
            <DunningRow
              key={account.userId}
              account={account}
              policyAttempts={dunning.policyAttempts}
              mode={stripeMode}
              currency={data.currency}
            />
          ))}
          {extras.map((item, index) => (
            <ExtraRow
              key={`${item.kind}-${index}`}
              item={item}
              mode={stripeMode}
              currency={data.currency}
            />
          ))}
        </RevenueList>
      )}
      {cancelled.length > 0 && (
        <div className="border-t border-border/50">
          <p className="px-4 pt-3 text-xs font-medium text-muted-foreground sm:px-5">
            {t("attention.cancelledHeading")}
          </p>
          <RevenueList>
            {cancelled.map((account, index) => (
              <CancelledRow
                key={`${account.userId ?? "gone"}-${account.at}-${index}`}
                account={account}
                currency={data.currency}
              />
            ))}
          </RevenueList>
        </div>
      )}
    </RevenuePanel>
  );
}
