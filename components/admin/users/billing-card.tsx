"use client";

import { useId, useState, type ReactNode } from "react";
import { CreditCard } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  EditDialog,
  useEditDialogError,
} from "@/components/shared/edit-dialog";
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
import { API } from "@/lib/config/client-constants";
import { EXTRA_TRIAL_REASON_MAX } from "@/lib/admin/trial-extra-shared";
import type {
  UserBilling,
  UserDetail,
  UserTrial,
} from "@/components/admin/types";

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

/** One line for the account's latest trial: "Core Supporter: trialing until Jan 9, 2027". */
export function trialStatusLine(last: UserTrial["last"]): string {
  if (!last) return "None";
  const on = (date: string | null) => (date ? ` on ${formatDate(date)}` : "");
  const state: Record<string, string> = {
    claimed: "starting",
    trialing: last.trialEnd
      ? `trialing until ${formatDate(last.trialEnd)}`
      : "trialing",
    converted: `converted${on(last.convertedAt)}`,
    canceled: `cancelled${on(last.canceledAt)}`,
    ended: "ended",
    failed: "did not start",
  };
  return `${planName(last.plan)}: ${state[last.state] ?? last.state}`;
}

/** POSTs the grant; the server's sentence on a refusal, nothing on success. */
export async function requestExtraTrial(
  userId: number,
  reason: string,
): Promise<string | undefined> {
  const res = await fetch(API.ADMIN_TRIAL_EXTRA, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId, reason }),
  });
  if (res.ok) return undefined;
  const body = await res.json().catch(() => null);
  return typeof body?.error === "string"
    ? body.error
    : "The extra trial could not be allowed.";
}

function ReasonField({
  reason,
  setReason,
}: {
  reason: string;
  setReason: (value: string) => void;
}) {
  const id = useId();
  const { error, errorId } = useEditDialogError();
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>Reason (required)</Label>
      <Textarea
        id={id}
        name="reason"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        maxLength={EXTRA_TRIAL_REASON_MAX}
        rows={4}
        required
        autoFocus
        aria-invalid={!!error}
        aria-describedby={error ? errorId : undefined}
      />
      <p className="text-xs text-muted-foreground">
        Kept in the audit log. Up to {EXTRA_TRIAL_REASON_MAX} characters.
      </p>
    </div>
  );
}

/**
 * The reason lives here, not in the card, so a refused save leaves the dialog
 * open with what was typed (EditDialog keeps it open on a returned message).
 */
export function ExtraTrialDialog({
  userId,
  onClose,
  onGranted,
}: {
  userId: number;
  onClose: () => void;
  onGranted: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  const trimmed = reason.trim();
  return (
    <EditDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Allow one more trial"
      description="They can start one more free trial of any plan. This can be granted once per person."
      saveLabel="Allow trial"
      dirty={reason !== ""}
      canSave={trimmed !== "" && trimmed.length <= EXTRA_TRIAL_REASON_MAX}
      onSave={async () => {
        const refused = await requestExtraTrial(userId, trimmed);
        if (refused) return refused;
        onGranted(trimmed);
      }}
    >
      <ReasonField reason={reason} setReason={setReason} />
    </EditDialog>
  );
}

function TrialSection({
  userId,
  trial,
  canGrant,
}: {
  userId: number;
  trial: UserTrial;
  canGrant: boolean;
}) {
  const [granting, setGranting] = useState(false);
  // Set by a grant made here, so the card shows it without a reload.
  const [grantedReason, setGrantedReason] = useState<string | null>(null);
  const extra =
    grantedReason === null
      ? trial.extra
      : { reason: grantedReason, used: false };

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-1">
        <p className="text-xs text-muted-foreground">Free trial</p>
        <p className="text-sm font-medium text-foreground">
          {trialStatusLine(trial.last)}
        </p>
        {extra && (
          <p className="break-words text-xs text-muted-foreground">
            {extra.used
              ? "Their one extra trial was used."
              : "One more trial is allowed and not used yet."}
            {extra.reason && <> Reason: {extra.reason}</>}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          Refused trial attempts and their reasons are in the audit log.
        </p>
      </div>
      {canGrant && trial.canGrantExtra && !extra && (
        <Button
          size="sm"
          variant="outline"
          className="shrink-0"
          onClick={() => setGranting(true)}
        >
          Allow one more trial
        </Button>
      )}
      {granting && (
        <ExtraTrialDialog
          userId={userId}
          onClose={() => setGranting(false)}
          onGranted={(reason) => {
            setGrantedReason(reason);
            setGranting(false);
          }}
        />
      )}
    </div>
  );
}

export function BillingCard({
  user,
  billing,
  canGrantTrial = false,
}: {
  user: UserDetail["user"];
  billing: UserBilling;
  /** The viewer holds GRANT_PREMIUM, which the extra trial route asks for. */
  canGrantTrial?: boolean;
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
    <Card id="billing">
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

        <TrialSection
          userId={user.id}
          trial={billing.trial}
          canGrant={canGrantTrial}
        />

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
