"use client";

import type { ReactNode } from "react";
import { CreditCard } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  StatusPill,
  type AdminStatusTone,
} from "@/components/admin/shared/status-pill";
import { StripeLink } from "@/components/admin/features/revenue/revenue-parts";
import {
  dunningHeadline,
  formatMoney,
  nextRetryLabel,
  ordinalWord,
  planName,
  stripeDashboardUrl,
} from "@/components/admin/features/revenue/revenue-format";
import { DUNNING_POLICY_ATTEMPTS } from "@/lib/admin/revenue/types";
import { formatDate } from "@/lib/ui/format-date";
import { isLiveSubscriptionStatus } from "@/lib/billing/subscription-status";
import { billingChipLabel } from "@/components/admin/users/user-filters";
import type { UserBilling, UserDetail } from "@/components/admin/types";

/**
 * Admin > Users > one account: what Stripe bills them and how that is going.
 *
 * The panel offered a plan dropdown and never showed the subscription behind
 * it, so a paying customer could be moved off the plan Stripe was charging
 * for with nothing on screen saying they paid. This is the same account's row
 * of the Revenue page: status, amount, renewal, the failed renewal if there
 * is one, and the last payments.
 */

const STATUS: Record<string, { label: string; tone: AdminStatusTone }> = {
  active: { label: "Active", tone: "ok" },
  trialing: { label: "Trial", tone: "info" },
  past_due: { label: "Past due", tone: "crit" },
  canceling: { label: "Leaving", tone: "warn" },
  canceled: { label: "Cancelled", tone: "neutral" },
  incomplete: { label: "Incomplete", tone: "warn" },
  incomplete_expired: { label: "Expired before paying", tone: "neutral" },
  unpaid: { label: "Unpaid", tone: "crit" },
};

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="text-sm font-medium text-foreground">{children}</div>
    </div>
  );
}

export function BillingCard({
  user,
  billing,
}: {
  user: UserDetail["user"];
  billing: UserBilling;
}) {
  const leaving = billingChipLabel(user) === "Leaving";
  const status = user.subscription_status
    ? leaving
      ? STATUS.canceling
      : (STATUS[user.subscription_status] ?? {
          label: user.subscription_status,
          tone: "neutral" as const,
        })
    : null;
  const interval = user.billing_interval;
  const live = isLiveSubscriptionStatus(user.subscription_status);
  const customerHref = stripeDashboardUrl(
    billing.stripeMode,
    "customers",
    user.stripe_customer_id,
  );
  const dunning = billing.dunning;
  const pastDue = user.subscription_status === "past_due";
  const attempts = dunning?.attemptCount ?? null;

  return (
    <Card id="billing" className="border-border/50 bg-card/50">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CreditCard className="h-4 w-4 text-primary" aria-hidden="true" />
            <p className="text-sm font-medium">Billing</p>
            {status && (
              <StatusPill tone={status.tone}>{status.label}</StatusPill>
            )}
          </div>
          <StripeLink href={customerHref}>Customer in Stripe</StripeLink>
        </div>
      </CardHeader>
      <CardContent className="p-4 pt-0 space-y-4">
        {!live ? (
          <p className="text-sm text-muted-foreground">
            No live Stripe subscription. The plan is set here, by a gift or by a
            staff role.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Fact label="Plan">{planName(user.plan)}</Fact>
            <Fact label="Billed">
              {billing.amountCents === null ? (
                <span className="text-muted-foreground">Not recorded yet</span>
              ) : (
                <span className="tabular-nums">
                  {formatMoney(billing.amountCents)}
                  {interval && ` per ${interval}`}
                </span>
              )}
            </Fact>
            <Fact label={leaving ? "Ends" : "Renews"}>
              {user.current_period_end ? (
                formatDate(user.current_period_end)
              ) : (
                <span className="text-muted-foreground">Not recorded</span>
              )}
            </Fact>
          </div>
        )}

        {pastDue && (
          <div className="flex flex-col gap-2 rounded-lg border border-border/50 bg-card/50 p-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted-foreground">
              {dunningHeadline(
                {
                  attemptCount: attempts,
                  lastFailedAt: dunning?.lastFailedAt ?? null,
                },
                DUNNING_POLICY_ATTEMPTS,
              )}
              {dunning && <>. {nextRetryLabel(dunning.nextAttemptAt)}.</>}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {attempts !== null && attempts >= DUNNING_POLICY_ATTEMPTS ? (
                <StatusPill tone="crit" className="whitespace-normal">
                  Past the limit
                </StatusPill>
              ) : (
                attempts === DUNNING_POLICY_ATTEMPTS - 1 && (
                  <StatusPill tone="warn" className="whitespace-normal">
                    A {ordinalWord(DUNNING_POLICY_ATTEMPTS)} failure cancels
                    this plan
                  </StatusPill>
                )
              )}
              <StripeLink
                href={stripeDashboardUrl(
                  billing.stripeMode,
                  "invoices",
                  dunning?.stripeInvoiceId,
                )}
              >
                Invoice
              </StripeLink>
            </div>
          </div>
        )}

        <div>
          <p className="mb-2 text-xs text-muted-foreground">Last payments</p>
          {billing.payments.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No payments recorded.
            </p>
          ) : (
            <ul className="divide-y divide-border/50">
              {billing.payments.map((p, i) => (
                <li
                  key={p.stripeInvoiceId ?? `${p.at}-${i}`}
                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                >
                  <span className="text-muted-foreground">
                    {formatDate(p.at)}
                  </span>
                  <span className="text-foreground">{planName(p.plan)}</span>
                  <span className="tabular-nums font-medium text-foreground">
                    {p.amountCents === null
                      ? "Amount not recorded"
                      : formatMoney(p.amountCents, p.currency ?? undefined)}
                  </span>
                  <StripeLink
                    href={stripeDashboardUrl(
                      billing.stripeMode,
                      "invoices",
                      p.stripeInvoiceId,
                    )}
                  >
                    Invoice
                  </StripeLink>
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
