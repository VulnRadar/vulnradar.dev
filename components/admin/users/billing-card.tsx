"use client";

import { useId, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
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
  planName,
  stripeDashboardUrl,
} from "@/components/admin/features/revenue/revenue-format";
import { DUNNING_POLICY_ATTEMPTS } from "@/lib/admin/revenue/types";
import { useDates } from "./panel-text";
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

/** The word is users.billing.status.<id> in the adminPeople messages. */
export const STATUS_TONES: Record<string, AdminStatusTone> = {
  active: "ok",
  trialing: "info",
  past_due: "crit",
  canceling: "warn",
  canceled: "neutral",
  incomplete: "warn",
  incomplete_expired: "neutral",
  unpaid: "crit",
};

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="text-sm font-medium text-foreground">{children}</div>
    </div>
  );
}

/** One line for the account's latest trial: "Pro: trialing until Jan 9, 2027". */
function useTrialStatusLine(): (last: UserTrial["last"]) => string {
  const t = useTranslations("adminPeople");
  const dates = useDates();
  const tRevenue = useTranslations("adminContent.revenue");
  return (last) => {
    if (!last) return t("users.billing.noTrial");
    const plan = planName(tRevenue, last.plan);
    const line = (key: string, at?: string | null) =>
      t(`users.billing.${key}`, { plan, date: at ? dates.date(at) : "" });
    switch (last.state) {
      case "claimed":
        return line("trialStarting");
      case "trialing":
        return last.trialEnd
          ? line("trialingUntil", last.trialEnd)
          : line("trialing");
      case "converted":
        return last.convertedAt
          ? line("convertedOn", last.convertedAt)
          : line("converted");
      case "canceled":
        return last.canceledAt
          ? line("canceledOn", last.canceledAt)
          : line("canceled");
      case "ended":
      case "failed":
        return line(last.state);
      default:
        return t("users.billing.otherState", { plan, state: last.state });
    }
  };
}

/** POSTs the grant; the server's sentence on a refusal, nothing on success. */
export async function requestExtraTrial(
  userId: number,
  reason: string,
  fallback = "The extra trial could not be allowed.",
): Promise<string | undefined> {
  const res = await fetch(API.ADMIN_TRIAL_EXTRA, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId, reason }),
  });
  if (res.ok) return undefined;
  const body = await res.json().catch(() => null);
  return typeof body?.error === "string" ? body.error : fallback;
}

function ReasonField({
  reason,
  setReason,
}: {
  reason: string;
  setReason: (value: string) => void;
}) {
  const t = useTranslations("adminPeople");
  const id = useId();
  const { error, errorId } = useEditDialogError();
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{t("users.billing.reasonRequired")}</Label>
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
        {t("users.billing.reasonHint", { max: EXTRA_TRIAL_REASON_MAX })}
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
  const t = useTranslations("adminPeople");
  const [reason, setReason] = useState("");
  const trimmed = reason.trim();
  return (
    <EditDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("users.billing.allowOneMore")}
      description={t("users.billing.allowDescription")}
      saveLabel={t("users.billing.allowSave")}
      dirty={reason !== ""}
      canSave={trimmed !== "" && trimmed.length <= EXTRA_TRIAL_REASON_MAX}
      onSave={async () => {
        const refused = await requestExtraTrial(
          userId,
          trimmed,
          t("users.billing.extraFailed"),
        );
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
  const t = useTranslations("adminPeople");
  const trialStatusLine = useTrialStatusLine();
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
        <p className="text-xs text-muted-foreground">
          {t("users.billing.freeTrial")}
        </p>
        <p className="text-sm font-medium text-foreground">
          {trialStatusLine(trial.last)}
        </p>
        {extra && (
          <p className="break-words text-xs text-muted-foreground">
            {extra.used
              ? t("users.billing.extraUsed")
              : t("users.billing.extraUnused")}
            {extra.reason && (
              <> {t("users.billing.reason", { reason: extra.reason })}</>
            )}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          {t("users.billing.refusedInLog")}
        </p>
      </div>
      {canGrant && trial.canGrantExtra && !extra && (
        <Button
          size="sm"
          variant="outline"
          className="shrink-0"
          onClick={() => setGranting(true)}
        >
          {t("users.billing.allowOneMore")}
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
  const t = useTranslations("adminPeople");
  const dates = useDates();
  const leaving = billingChipLabel(user) === "Leaving";
  const statusId = leaving ? "canceling" : user.subscription_status;
  const status = user.subscription_status
    ? STATUS_TONES[statusId!]
      ? {
          label: t(`users.billing.status.${statusId}`),
          tone: STATUS_TONES[statusId!],
        }
      : { label: user.subscription_status, tone: "neutral" as const }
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
  const locale = useLocale();
  const tRevenue = useTranslations("adminContent.revenue");
  const headline = () =>
    dunningHeadline(
      tRevenue,
      locale,
      {
        attemptCount: attempts,
        lastFailedAt: dunning?.lastFailedAt ?? null,
      },
      DUNNING_POLICY_ATTEMPTS,
    );

  return (
    <Card id="billing">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CreditCard className="h-4 w-4 text-primary" aria-hidden="true" />
            <p className="text-sm font-medium">{t("users.billing.title")}</p>
            {status && (
              <StatusPill tone={status.tone}>{status.label}</StatusPill>
            )}
          </div>
          <StripeLink href={customerHref}>
            {t("users.billing.stripeCustomer")}
          </StripeLink>
        </div>
      </CardHeader>
      <CardContent className="p-4 pt-0 space-y-4">
        {!live ? (
          <p className="text-sm text-muted-foreground">
            {t("users.billing.noLive")}
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Fact label={t("users.billing.plan")}>
              {planName(tRevenue, user.plan)}
            </Fact>
            <Fact label={t("users.billing.billed")}>
              {billing.amountCents === null ? (
                <span className="text-muted-foreground">
                  {t("users.billing.notRecordedYet")}
                </span>
              ) : (
                <span className="tabular-nums">
                  {interval
                    ? t("users.billing.amountPer", {
                        amount: formatMoney(billing.amountCents),
                        interval,
                      })
                    : formatMoney(billing.amountCents)}
                </span>
              )}
            </Fact>
            <Fact
              label={t(leaving ? "users.billing.ends" : "users.billing.renews")}
            >
              {user.current_period_end ? (
                dates.date(user.current_period_end)
              ) : (
                <span className="text-muted-foreground">
                  {t("users.billing.notRecorded")}
                </span>
              )}
            </Fact>
          </div>
        )}

        {pastDue && (
          <div className="flex flex-col gap-2 rounded-lg border border-border/50 bg-card/50 p-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted-foreground">
              {dunning
                ? t("users.billing.headlineWithRetry", {
                    headline: headline(),
                    retry: nextRetryLabel(
                      tRevenue,
                      locale,
                      dunning.nextAttemptAt,
                    ),
                  })
                : headline()}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {attempts !== null && attempts >= DUNNING_POLICY_ATTEMPTS ? (
                <StatusPill tone="crit" className="whitespace-normal">
                  {t("users.billing.pastLimit")}
                </StatusPill>
              ) : (
                attempts === DUNNING_POLICY_ATTEMPTS - 1 && (
                  <StatusPill tone="warn" className="whitespace-normal">
                    {t("users.billing.nextFailureCancels", {
                      limit: DUNNING_POLICY_ATTEMPTS,
                    })}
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
                {t("users.billing.invoice")}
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
          <p className="mb-2 text-xs text-muted-foreground">
            {t("users.billing.lastPayments")}
          </p>
          {billing.payments.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("users.billing.noPayments")}
            </p>
          ) : (
            <ul className="divide-y divide-border/50">
              {billing.payments.map((p, i) => (
                <li
                  key={p.stripeInvoiceId ?? `${p.at}-${i}`}
                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                >
                  <span className="text-muted-foreground">
                    {dates.date(p.at)}
                  </span>
                  <span className="text-foreground">
                    {planName(tRevenue, p.plan)}
                  </span>
                  <span className="tabular-nums font-medium text-foreground">
                    {p.amountCents === null
                      ? t("users.billing.amountNotRecorded")
                      : formatMoney(p.amountCents, p.currency ?? undefined)}
                  </span>
                  <StripeLink
                    href={stripeDashboardUrl(
                      billing.stripeMode,
                      "invoices",
                      p.stripeInvoiceId,
                    )}
                  >
                    {t("users.billing.invoice")}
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
