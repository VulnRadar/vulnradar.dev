import type { useTranslations } from "next-intl";
import type { ConfirmRequest } from "@/components/shared/use-confirm";
import type {
  ReferralEventRow,
  ReferralPerson,
  ReferralRow,
  ReferralStaffAction,
} from "@/lib/admin/referrals-shared";
import { isReferralReason } from "@/lib/referrals/states";

/** The translator for "adminContent.referrals". */
export type ReferralT = ReturnType<typeof useTranslations>;

/** "$5.00": always two decimals, because these are credit amounts and the
 *  confirm copy names the exact sum that moves. */
export function formatCents(cents: number): string {
  return (cents / 100).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
  });
}

export function stateLabel(state: string, t: ReferralT): string {
  return t.has(`state.${state}`) ? t(`state.${state}`) : state;
}

export function personLabel(person: ReferralPerson, t: ReferralT): string {
  if (person.id === null) return t("deletedAccount");
  return person.email ?? t("userNumber", { id: String(person.id) });
}

export function personHref(person: ReferralPerson): string | null {
  return person.id === null ? null : `/admin?tab=users&user=${person.id}`;
}

/** A reason code in words, falling back to the code itself for one this
 *  build does not know (a row written by a newer version). */
export function reasonText(code: string | null, t: ReferralT): string | null {
  if (!code) return null;
  return isReferralReason(code) ? t(`reasons.${code}`) : code;
}

function actorText(event: ReferralEventRow, t: ReferralT): string {
  if (event.actorKind === "stripe") return "Stripe";
  if (event.actorKind === "system") return "VulnRadar";
  return event.actor
    ? t("actor.staffNamed", { name: personLabel(event.actor, t) })
    : t("actor.staff");
}

/** One line of the history: what happened, in words, and who did it. */
export function eventSentence(event: ReferralEventRow, t: ReferralT): string {
  // The reason sentences end in a full stop; here they sit mid-sentence.
  const reason = reasonText(event.reason, t)?.replace(/[.。]$/, "") ?? null;
  const amount =
    event.amountCents !== null && event.amountCents > 0
      ? formatCents(event.amountCents)
      : null;
  let what: string;
  if (event.reason === "credit_expired") {
    // The expiry pass records paid to paid, which is not a hold.
    what = amount
      ? t("event.creditExpiredAmount", { amount })
      : t("event.creditExpiredNone");
  } else if (event.fromState !== null && event.fromState === event.toState) {
    // setHold() writes the state it found on both sides, and a release
    // carries the reason hold_released.
    what =
      event.reason === "hold_released"
        ? t("event.released")
        : reason
          ? t("event.heldReason", { reason })
          : t("event.held");
  } else {
    switch (event.toState) {
      case "signed_up":
        what = t("event.signedUp");
        break;
      case "converted":
        what = amount
          ? t("event.paidInvoice", { amount })
          : t("event.converted");
        break;
      case "pending_payout":
        what = amount
          ? t("event.qualifiedAmount", { amount })
          : t("event.qualified");
        break;
      case "paid":
        what = amount ? t("event.paidAmount", { amount }) : t("event.paid");
        break;
      case "reversed":
        what = amount
          ? t("event.reversedAmount", { amount })
          : t("event.reversedNone");
        break;
      case "rejected":
        what = t("event.rejected");
        break;
      default:
        what = stateLabel(event.toState, t);
    }
    if (reason && event.toState !== "signed_up") {
      what = t("event.withReason", { what, reason });
    }
  }
  return t("event.line", { what, actor: actorText(event, t) });
}

/** Credit the reverse would take back from the referrer, at most: what was
 *  paid less what has already come back or expired. */
export function unspentReward(row: ReferralRow): number {
  return Math.max(
    0,
    (row.rewardCents ?? 0) - row.clawbackCents - row.expiredCents,
  );
}

/**
 * What each action's confirm dialog says. Every one names whose money or
 * whose link it affects, because the person clicking is changing somebody
 * else's account.
 */
export function confirmCopy(
  action: ReferralStaffAction,
  row: ReferralRow,
  t: ReferralT,
): Omit<ConfirmRequest, "onConfirm"> {
  switch (action) {
    case "hold":
      return {
        title: t("confirm.hold.title"),
        description: t("confirm.hold.body"),
        confirmLabel: t("confirm.hold.label"),
      };
    case "release":
      return {
        title: t("confirm.release.title"),
        description:
          row.state === "pending_payout"
            ? t("confirm.release.bodyPending")
            : t("confirm.release.body"),
        confirmLabel: t("confirm.release.label"),
      };
    case "reject":
      return {
        title: t("confirm.reject.title"),
        description: t("confirm.reject.body"),
        confirmLabel: t("confirm.reject.label"),
        danger: true,
      };
    case "reverse":
      return {
        title: t("confirm.reverse.title"),
        description:
          row.state === "paid"
            ? t("confirm.reverse.bodyPaid", {
                amount: formatCents(unspentReward(row)),
              })
            : t("confirm.reverse.bodyPending", {
                amount: formatCents(row.rewardCents ?? 0),
              }),
        confirmLabel: t("confirm.reverse.label"),
        danger: true,
      };
    case "disable_code":
      return {
        title: t("confirm.disable_code.title", { code: row.code }),
        description: t("confirm.disable_code.body"),
        confirmLabel: t("confirm.disable_code.label"),
        danger: true,
      };
  }
}
