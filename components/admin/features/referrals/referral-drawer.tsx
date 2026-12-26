"use client";

import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useTranslations } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";
import { Button } from "@/components/ui/button";
import { AdminLink, StatusPill } from "@/components/admin/shared";
import { getPlanById } from "@/lib/billing/catalog";
import {
  REFERRAL_STAFF_ACTIONS,
  referralActionAllowed,
  type ReferralPerson,
  type ReferralRow,
  type ReferralStaffAction,
} from "@/lib/admin/referrals-shared";
import {
  eventSentence,
  formatCents,
  personHref,
  personLabel,
  reasonText,
  stateLabel,
} from "./referral-format";

function Person({ person }: { person: ReferralPerson }) {
  const t = useTranslations("adminContent.referrals");
  const href = personHref(person);
  const label = personLabel(person, t);
  if (!href) return <span className="text-muted-foreground">{label}</span>;
  return (
    <AdminLink
      href={href}
      className="-my-1 inline-block wrap-anywhere rounded-sm py-1 text-primary hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
    >
      {label}
    </AdminLink>
  );
}

function Fact({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-x-3 py-1.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-foreground">{children}</dd>
    </div>
  );
}

/**
 * One referral in full: who, the money, the dates and every event in plain
 * words, with the staff actions at the bottom. A sheet from the right on a
 * desktop and from the bottom on a phone, the way the audit drawer opens.
 */
export function ReferralDrawer({
  row,
  canAct,
  onClose,
  onAction,
}: {
  row: ReferralRow | null;
  canAct: boolean;
  onClose: () => void;
  onAction: (action: ReferralStaffAction, row: ReferralRow) => void;
}) {
  return (
    <Sheet open={row !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="right"
        className="w-full md:max-w-xl max-sm:inset-x-0 max-sm:inset-y-auto max-sm:bottom-0 max-sm:h-[92dvh] max-sm:rounded-t-xl max-sm:border-l-0 max-sm:border-t"
      >
        {row && (
          <DrawerBody
            row={row}
            canAct={canAct}
            onAction={(action) => onAction(action, row)}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

function DrawerBody({
  row,
  canAct,
  onAction,
}: {
  row: ReferralRow;
  canAct: boolean;
  onAction: (action: ReferralStaffAction) => void;
}) {
  const t = useTranslations("adminContent.referrals");
  const fmt = useFormatters();
  const reason = reasonText(row.rejectReason, t);
  const holdReason = reasonText(row.holdReason, t);
  const dateTime = (iso: string) => fmt.dateTime(iso) ?? t("unknownDate");
  const when = (iso: string | null) => (iso ? dateTime(iso) : null);
  const planName = row.plan ? (getPlanById(row.plan)?.name ?? row.plan) : null;
  const interval =
    row.billingInterval === "month"
      ? t("drawer.monthly")
      : row.billingInterval === "year"
        ? t("drawer.yearly")
        : row.billingInterval;
  const facts: [string, React.ReactNode][] = [
    [t("drawer.referrer"), <Person key="r" person={row.referrer} />],
    [t("drawer.signedUp"), <Person key="e" person={row.referee} />],
    [
      t("drawer.code"),
      <span key="c" className="font-mono">
        {row.codeDisabled
          ? t("drawer.codeDisabled", { code: row.code })
          : row.code}
      </span>,
    ],
    [
      t("drawer.cameFrom"),
      row.source === "link" ? t("drawer.sourceLink") : t("drawer.sourceForm"),
    ],
    [
      t("drawer.plan"),
      planName && interval
        ? t("drawer.planInterval", { plan: planName, interval })
        : planName,
    ],
    [
      t("drawer.discount"),
      row.discountCents !== null ? formatCents(row.discountCents) : null,
    ],
    [
      t("drawer.firstPayment"),
      row.firstPaidCents !== null ? formatCents(row.firstPaidCents) : null,
    ],
    [
      t("drawer.reward"),
      row.rewardCents !== null ? formatCents(row.rewardCents) : null,
    ],
    [
      t("drawer.clawedBack"),
      row.clawbackCents > 0 ? formatCents(row.clawbackCents) : null,
    ],
    [
      t("drawer.expired"),
      row.expiredCents > 0 ? formatCents(row.expiredCents) : null,
    ],
    [t("drawer.created"), when(row.createdAt)],
    [t("drawer.converted"), when(row.convertedAt)],
    [
      t("drawer.payoutDue"),
      row.state === "pending_payout" ? when(row.payoutDueAt) : null,
    ],
    [t("drawer.paid"), when(row.paidAt)],
    [
      t("drawer.creditExpires"),
      row.state === "paid" ? when(row.creditExpiresAt) : null,
    ],
    [t("drawer.reversed"), when(row.reversedAt)],
  ];
  const actions = REFERRAL_STAFF_ACTIONS.filter((a) =>
    referralActionAllowed(a, row),
  );

  return (
    <>
      <SheetHeader>
        <div className="flex flex-wrap items-center gap-2">
          <SheetTitle>{t("drawer.title", { id: String(row.id) })}</SheetTitle>
          <StatusPill
            tone={
              row.state === "rejected" || row.state === "reversed"
                ? "neutral"
                : "info"
            }
          >
            {stateLabel(row.state, t)}
          </StatusPill>
          {row.onHold && <StatusPill tone="warn">{t("onHold")}</StatusPill>}
        </div>
        <SheetDescription>
          {reason
            ? t("drawer.rejectedBecause", { reason })
            : row.onHold && holdReason
              ? t("drawer.heldBecause", { reason: holdReason })
              : t("drawer.subtitle", {
                  code: row.code,
                  date: dateTime(row.createdAt),
                })}
        </SheetDescription>
      </SheetHeader>

      <SheetBody className="space-y-5">
        <dl className="divide-y divide-border/50">
          {facts
            .filter(([, value]) => value !== null)
            .map(([label, value]) => (
              <Fact key={label} label={label}>
                {value}
              </Fact>
            ))}
        </dl>

        <section
          aria-labelledby="referral-history-heading"
          className="space-y-2"
        >
          <h3
            id="referral-history-heading"
            className="text-sm font-semibold tracking-tight text-foreground"
          >
            {t("drawer.history")}
          </h3>
          {row.events.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("drawer.noEvents")}
            </p>
          ) : (
            <ol className="space-y-2.5 border-l border-border/60 pl-4">
              {row.events.map((event) => (
                <li key={event.id} className="text-sm">
                  <p className="text-foreground">{eventSentence(event, t)}</p>
                  <p className="text-xs text-muted-foreground">
                    {dateTime(event.at)}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </section>
      </SheetBody>

      <SheetFooter className="flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-start">
        {actions.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("drawer.final")}</p>
        ) : (
          actions.map((action) => (
            <Button
              key={action}
              type="button"
              size="sm"
              data-qa={`referral-${action}`}
              // One red button: the action that moves money. The others
              // still confirm, in red where they cannot be undone.
              variant={action === "reverse" ? "destructive" : "outline"}
              className="h-11 w-full sm:h-9 sm:w-auto"
              disabled={!canAct}
              title={canAct ? undefined : t("drawer.needsPermissionTitle")}
              onClick={() => onAction(action)}
            >
              {t(`action.${action}`)}
            </Button>
          ))
        )}
        {actions.length > 0 && !canAct && (
          <p className="text-xs text-muted-foreground sm:basis-full">
            {t("drawer.needsPermission")}
          </p>
        )}
      </SheetFooter>
    </>
  );
}
