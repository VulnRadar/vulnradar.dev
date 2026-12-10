"use client";

import { Check } from "lucide-react";
import { StatusPill } from "@/components/admin/shared";
import { formatDate } from "@/lib/ui/format-date";
import { pluralize } from "@/lib/ui/plural";
import {
  formatMoney,
  dunningHeadline,
  nextRetryLabel,
  ordinalWord,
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

function anomalyMessage(anomaly: Anomaly): string {
  return anomaly.kind === "paid_plan_without_subscription"
    ? `On ${planName(anomaly.plan)} with no live Stripe subscription`
    : `Live Stripe subscription (${anomaly.subscriptionStatus ?? "unknown status"}) on ${planName(anomaly.plan)}`;
}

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
  return (
    <RevenueRow tone={account.pastLimit ? "crit" : undefined}>
      <div className="min-w-0 space-y-1">
        <AccountCell account={account} />
        <p className="text-xs text-muted-foreground">
          <span className="font-medium text-foreground">
            {planName(account.plan)}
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
          {dunningHeadline(account, policyAttempts)}.{" "}
          {nextRetryLabel(account.nextAttemptAt)}.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:justify-end">
        {account.pastLimit ? (
          <StatusPill tone="crit" className="whitespace-normal">
            Past the limit
          </StatusPill>
        ) : (
          account.cancelsOnNextFailure && (
            <StatusPill tone="warn" className="whitespace-normal">
              A {ordinalWord(policyAttempts)} failure cancels this plan
            </StatusPill>
          )
        )}
        <StripeLink
          href={stripeDashboardUrl(mode, "invoices", account.stripeInvoiceId)}
        >
          Invoice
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
  switch (item.kind) {
    case "dispute_open": {
      const { dispute } = item;
      return (
        <RevenueRow tone="crit">
          <div className="min-w-0 space-y-1">
            {dispute.userId !== null || dispute.email ? (
              <AccountCell account={dispute} />
            ) : (
              <p className="text-sm text-foreground">No matching account</p>
            )}
            <p className="text-xs text-muted-foreground">
              {dispute.amountCents !== null && (
                <>
                  <span className="tabular-nums">
                    {formatMoney(
                      dispute.amountCents,
                      dispute.currency ?? currency,
                    )}
                  </span>{" "}
                </>
              )}
              disputed {formatDate(dispute.openedAt)}.{" "}
              {dispute.dueBy
                ? `Respond by ${formatDate(dispute.dueBy)}.`
                : "No response deadline recorded."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:justify-end">
            <StatusPill tone="crit">Dispute open</StatusPill>
            <StripeLink
              href={stripeDashboardUrl(
                mode,
                "payments",
                dispute.stripeChargeId,
              )}
            >
              Payment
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
              Paid{" "}
              {payment.amountCents !== null && (
                <>
                  <span className="tabular-nums">
                    {formatMoney(
                      payment.amountCents,
                      payment.currency ?? currency,
                    )}
                  </span>{" "}
                </>
              )}
              with no matching account
            </p>
            <p className="text-xs text-muted-foreground">
              {formatDate(payment.at)}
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
              Customer
            </StripeLink>
            <StripeLink
              href={stripeDashboardUrl(
                mode,
                "invoices",
                payment.stripeInvoiceId,
              )}
            >
              Invoice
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
              {anomalyMessage(item.anomaly)}
            </p>
          </div>
          <StatusPill tone="warn">Plan and Stripe disagree</StatusPill>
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
  return (
    <RevenueRow>
      <div className="min-w-0 space-y-1">
        <AccountCell account={account} />
        <p className="text-xs text-muted-foreground">
          {planName(account.plan)}, cancelled {formatDate(account.at)}
          {account.attempts !== null &&
            `, ${pluralize(account.attempts, "failed attempt")}`}
        </p>
      </div>
      <p className="text-sm font-medium tabular-nums text-foreground sm:text-right">
        {formatMoney(Math.abs(account.mrrLostCents), currency)}
        <span className="ml-1 text-xs font-normal text-muted-foreground">
          MRR lost
        </span>
      </p>
    </RevenueRow>
  );
}

export function AttentionPanel({ data }: { data: RevenueOverview }) {
  const { attention, dunning, stripeMode } = data;

  if (attention === null || dunning === null) {
    return (
      <RevenuePanel section="attention" title="Needs attention">
        <SectionError section="the attention list" />
      </RevenuePanel>
    );
  }

  const extras = extraItems(attention);
  const total = dunning.accounts.length + extras.length;
  const cancelled = dunning.cancelledForNonPayment30d ?? [];

  return (
    <RevenuePanel
      section="attention"
      title="Needs attention"
      aside={total > 0 ? `${total} open` : undefined}
      hint={
        <>
          Accounts whose renewal payment failed, open disputes, payments that
          matched no account, and plans that do not agree with Stripe. A{" "}
          {ordinalWord(dunning.policyAttempts)} failed attempt cancels the plan
          automatically, so a row marked past the limit means that cancel did
          not happen.
        </>
      }
    >
      {total === 0 ? (
        <p
          role="status"
          className="flex items-center gap-2 px-4 py-3 text-sm text-[hsl(var(--success))] sm:px-5"
        >
          <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
          Nothing needs attention.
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
            Cancelled for non-payment, last 30 days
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
