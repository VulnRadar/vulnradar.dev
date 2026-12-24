import type { ConfirmRequest } from "@/components/shared/use-confirm";
import type {
  ReferralEventRow,
  ReferralPerson,
  ReferralRow,
  ReferralStaffAction,
} from "@/lib/admin/referrals-shared";
import { isReferralReason, REFERRAL_REASONS } from "@/lib/referrals/states";

export const DELETED_ACCOUNT = "Deleted account";

/** "$5.00": always two decimals, because these are credit amounts and the
 *  confirm copy names the exact sum that moves. */
export function formatCents(cents: number): string {
  return (cents / 100).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
  });
}

export const STATE_LABEL: Record<string, string> = {
  signed_up: "Signed up",
  converted: "Converted",
  pending_payout: "Pending payout",
  paid: "Paid",
  reversed: "Reversed",
  rejected: "Rejected",
};

export function stateLabel(state: string): string {
  return STATE_LABEL[state] ?? state;
}

export function personLabel(person: ReferralPerson): string {
  if (person.id === null) return DELETED_ACCOUNT;
  return person.email ?? `User #${person.id}`;
}

export function personHref(person: ReferralPerson): string | null {
  return person.id === null ? null : `/admin?tab=users&user=${person.id}`;
}

/** A reason code in words, falling back to the code itself for one this
 *  build does not know (a row written by a newer version). */
export function reasonText(code: string | null): string | null {
  if (!code) return null;
  return isReferralReason(code) ? REFERRAL_REASONS[code] : code;
}

function actorText(event: ReferralEventRow): string {
  if (event.actorKind === "stripe") return "Stripe";
  if (event.actorKind === "system") return "VulnRadar";
  return event.actor ? `${personLabel(event.actor)} (staff)` : "Staff";
}

/** One line of the history: what happened, in words, and who did it. */
export function eventSentence(event: ReferralEventRow): string {
  // The reason sentences end in a full stop; here they sit mid-sentence.
  const reason = reasonText(event.reason)?.replace(/\.$/, "") ?? null;
  const amount =
    event.amountCents !== null && event.amountCents > 0
      ? formatCents(event.amountCents)
      : null;
  let what: string;
  if (event.reason === "credit_expired") {
    // The expiry pass records paid to paid, which is not a hold.
    what = amount
      ? `${amount} of unspent credit expired`
      : "Credit expired, none was left to remove";
  } else if (event.fromState !== null && event.fromState === event.toState) {
    // setHold() writes the state it found on both sides, and a release
    // carries the reason hold_released.
    what =
      event.reason === "hold_released"
        ? "Released from hold"
        : reason
          ? `Put on hold: ${reason}`
          : "Put on hold";
  } else {
    switch (event.toState) {
      case "signed_up":
        what = "Signed up with the code";
        break;
      case "converted":
        what = amount ? `Paid a first invoice of ${amount}` : "Converted";
        break;
      case "pending_payout":
        what = amount
          ? `Qualified for ${amount} of credit, waiting out the hold period`
          : "Qualified, waiting out the hold period";
        break;
      case "paid":
        what = amount
          ? `${amount} of credit paid to the referrer`
          : "Credit paid to the referrer";
        break;
      case "reversed":
        what = amount
          ? `Reversed, ${amount} of credit taken back`
          : "Reversed before any credit was paid";
        break;
      case "rejected":
        what = "Rejected";
        break;
      default:
        what = stateLabel(event.toState);
    }
    if (reason && event.toState !== "signed_up") what += `: ${reason}`;
  }
  return `${what}. By ${actorText(event)}.`;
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
): Omit<ConfirmRequest, "onConfirm"> {
  switch (action) {
    case "hold":
      return {
        title: "Hold this referral?",
        description:
          "It will not pay out until someone releases it. The referrer is not told.",
        confirmLabel: "Hold referral",
      };
    case "release":
      return {
        title: "Release this referral?",
        description:
          row.state === "pending_payout"
            ? "It pays out on its due date, or on the next payout pass if that date has passed."
            : "It carries on through the program as it would have without the hold.",
        confirmLabel: "Release referral",
      };
    case "reject":
      return {
        title: "Reject this referral?",
        description:
          "The referrer never gets credit for it. The person who signed up keeps their discount. Neither is emailed. This cannot be undone.",
        confirmLabel: "Reject referral",
        danger: true,
      };
    case "reverse":
      return {
        title: "Reverse this referral?",
        description:
          row.state === "paid"
            ? `${formatCents(unspentReward(row))} of credit comes off the referrer's balance, as much of it as is still unspent, and they get an email about it. This cannot be undone.`
            : `The ${formatCents(row.rewardCents ?? 0)} of credit waiting to pay out is cancelled, so the referrer never gets it. They are not emailed. This cannot be undone.`,
        confirmLabel: "Reverse referral",
        danger: true,
      };
    case "disable_code":
      return {
        title: `Disable code ${row.code}?`,
        description:
          "Links with it stop working and it is never issued again. Referrals already made with it carry on. The owner is not emailed.",
        confirmLabel: "Disable code",
        danger: true,
      };
  }
}

export const ACTION_LABEL: Record<ReferralStaffAction, string> = {
  hold: "Hold",
  release: "Release",
  reject: "Reject",
  reverse: "Reverse",
  disable_code: "Disable code",
};
