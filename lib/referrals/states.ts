/**
 * The referral program's vocabulary: the states a referral moves through,
 * which moves are allowed, the reason codes recorded with a rejection, a hold
 * or a reversal, the program terms version, and the code format.
 *
 * No server import, so the admin Referrals tab and the member's own section
 * can read the same words the ledger writes. lib/database/schema/
 * 06-referrals.mjs holds the state list as the CHECK; tests/lib/referrals/
 * states.test.ts keeps the two equal.
 */

export const REFERRAL_STATES = [
  "signed_up",
  "converted",
  "pending_payout",
  "paid",
  "reversed",
  "rejected",
] as const;

export type ReferralState = (typeof REFERRAL_STATES)[number];

/**
 * Every move the ledger allows. reversed and rejected are final. A paid
 * reward can still be reversed (a refund or dispute after payout claws back
 * what is unspent), but never rejected: rejecting is for a reward that was
 * never paid.
 */
export const REFERRAL_TRANSITIONS: Readonly<
  Record<ReferralState, readonly ReferralState[]>
> = {
  signed_up: ["converted", "rejected"],
  converted: ["pending_payout", "rejected"],
  pending_payout: ["paid", "reversed", "rejected"],
  paid: ["reversed"],
  reversed: [],
  rejected: [],
};

export function canTransition(from: ReferralState, to: ReferralState): boolean {
  return REFERRAL_TRANSITIONS[from].includes(to);
}

export function isFinalReferralState(state: ReferralState): boolean {
  return REFERRAL_TRANSITIONS[state].length === 0;
}

export function isReferralState(value: unknown): value is ReferralState {
  return (
    typeof value === "string" &&
    (REFERRAL_STATES as readonly string[]).includes(value)
  );
}

/**
 * Why a referral was rejected, held or reversed, in one plain sentence each.
 * The admin tab shows the sentence next to the row; the member's section shows
 * it for their own rows, which is why none of them names the referee.
 */
export const REFERRAL_REASONS = {
  // Rejected
  same_account: "The referrer and the new account are the same account.",
  same_email: "The new account uses the referrer's own email address.",
  disposable_email: "The new account signed up with a throwaway email address.",
  referee_seen_before:
    "This email address has already been referred once, so it cannot earn a reward again.",
  staff_referee: "Staff accounts cannot be referred.",
  shared_team: "The two accounts are in the same team.",
  same_card: "The first payment used a card the referrer has also used.",
  cap_reached:
    "The referrer has reached the most rewards the program pays. The new account still gets its discount.",
  referrer_deleted:
    "The referrer deleted their account before the reward was paid.",
  staff_rejected: "Staff reviewed this referral and rejected it.",
  window_passed: "The first payment came after the discount window closed.",
  nothing_paid: "The first payment had nothing to earn a reward from.",
  // On hold for staff review
  same_network:
    "The new account signed up from a network the referrer recently used.",
  shared_domain: "Both accounts own the same verified domain.",
  referrer_disabled: "The referrer's account is disabled.",
  signup_burst: "Unusually many sign-ups used this code on one day.",
  staff_hold: "Staff put this referral on hold to review it.",
  hold_released: "Staff reviewed the hold and released it.",
  // Reversed, or clawed back after payout
  refunded: "The first payment was refunded.",
  disputed: "The first payment was disputed.",
  staff_reversed: "Staff reviewed this referral and reversed it.",
  credit_expired: "The credit was not used within its expiry period.",
} as const;

export type ReferralReason = keyof typeof REFERRAL_REASONS;

export function isReferralReason(value: unknown): value is ReferralReason {
  return typeof value === "string" && Object.hasOwn(REFERRAL_REASONS, value);
}

/**
 * The program terms at /legal/referral-program. Joining stores the version
 * accepted on referral_codes.terms_version. Changing the terms means a new
 * version and date here; the main Terms (TERMS_UPDATED_AT) stay untouched,
 * because changing those makes every user accept again.
 */
export const REFERRAL_TERMS_VERSION = "1.2";
export const REFERRAL_TERMS_DATE = "2026-12-25";

/**
 * Issued codes are 8 characters of Crockford base32: digits and capitals without I,
 * L, O and U, so a code read aloud or copied from a screenshot cannot be
 * mistaken for another.
 */
export const REFERRAL_CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const REFERRAL_CODE_LENGTH = 8;
/** What a code may look like: an issued one, or one staff chose for a member
 *  (Admin > Referrals), which can use the whole alphabet. */
export const REFERRAL_CODE_PATTERN = /^[0-9A-Z]{4,16}$/;

/** The sign-up form sends ref=none for a visitor who removed the code, so no
 *  member can have it as theirs. */
const REFERRAL_CODE_NONE = "NONE";

export function isReferralCode(value: unknown): value is string {
  return (
    typeof value === "string" &&
    REFERRAL_CODE_PATTERN.test(value) &&
    value !== REFERRAL_CODE_NONE
  );
}
