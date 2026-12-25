/**
 * What the admin Referrals routes return, which action fits which row, and the
 * list filters. Client-safe (no server import): the route builds these shapes
 * in lib/admin/referrals.ts and the panel in components/admin/features/
 * referrals reads the same ones, so a change to one fails the build in the
 * other.
 */
import { isReferralState } from "@/lib/referrals/states";

/** One window of the program totals. Money is in US cents. */
export interface ReferralTotalsWindow {
  signups: number;
  /** Rows rejected, by reject reason. */
  notQualified: { reason: string; count: number }[];
  conversions: number;
  onHold: number;
  discountCents: number;
  pendingCents: number;
  paidCents: number;
  clawedBackCents: number;
  expiredCents: number;
}

export interface ReferralTotals {
  allTime: ReferralTotalsWindow;
  last30Days: ReferralTotalsWindow;
}

/** A person on a referral row. id null is an account that was deleted. */
export interface ReferralPerson {
  id: number | null;
  email: string | null;
}

export interface ReferralEventRow {
  id: number;
  fromState: string | null;
  toState: string;
  actorKind: "system" | "stripe" | "staff";
  actor: ReferralPerson | null;
  reason: string | null;
  amountCents: number | null;
  at: string;
}

export interface ReferralRow {
  id: number;
  code: string;
  state: string;
  onHold: boolean;
  holdReason: string | null;
  rejectReason: string | null;
  source: string;
  referrer: ReferralPerson;
  referee: ReferralPerson;
  /** Whether the referrer's code is disabled (by staff or by leaving). */
  codeDisabled: boolean;
  plan: string | null;
  billingInterval: string | null;
  discountCents: number | null;
  firstPaidCents: number | null;
  rewardCents: number | null;
  clawbackCents: number;
  expiredCents: number;
  createdAt: string;
  convertedAt: string | null;
  payoutDueAt: string | null;
  paidAt: string | null;
  creditExpiresAt: string | null;
  reversedAt: string | null;
  events: ReferralEventRow[];
}

export interface ReferralsResponse {
  totals: ReferralTotals;
  rows: ReferralRow[];
  page: number;
  limit: number;
  total: number;
  /** Whether the caller may act (GRANT_CREDITS); the panel disables every
   *  action button without it, and the action route refuses anyway. */
  canAct: boolean;
  /** isReferralProgramOn(): off still shows the history, which keeps moving
   *  (conversions, payouts and reversals of rows already recorded). */
  programOn: boolean;
}

/** One member of the program: everyone who ever joined, not only those
 *  somebody signed up with. */
export interface ReferralMember {
  userId: number;
  email: string;
  name: string | null;
  code: string;
  /** Only an active member's code works, and only that one can be changed. */
  status: "active" | "left" | "disabled";
  joinedAt: string;
  signups: number;
  conversions: number;
  earnedCents: number;
}

export interface ReferralMembersResponse {
  rows: ReferralMember[];
  page: number;
  limit: number;
  total: number;
  canAct: boolean;
}

export const REFERRAL_STAFF_ACTIONS = [
  "hold",
  "release",
  "reject",
  "reverse",
  "disable_code",
] as const;
export type ReferralStaffAction = (typeof REFERRAL_STAFF_ACTIONS)[number];

/** The states a hold means something in: a reward can still be paid. The
 *  ledger's setHold() refuses the others. */
const HOLDABLE: readonly string[] = [
  "signed_up",
  "converted",
  "pending_payout",
];

/**
 * Whether a staff action applies to a row in its current state. The route
 * refuses anything this says no to, and the panel uses the same answer to
 * decide which buttons a row gets, so the two cannot disagree. The ledger
 * still enforces the state machine underneath.
 */
export function referralActionAllowed(
  action: ReferralStaffAction,
  row: { state: string; onHold: boolean; codeDisabled: boolean },
): boolean {
  switch (action) {
    case "hold":
      return !row.onHold && HOLDABLE.includes(row.state);
    case "release":
      return row.onHold && HOLDABLE.includes(row.state);
    case "reject":
      return HOLDABLE.includes(row.state);
    case "reverse":
      return row.state === "pending_payout" || row.state === "paid";
    case "disable_code":
      return !row.codeDisabled;
  }
}

export interface ReferralListFilters {
  state: string | null;
  onHold: boolean;
  code: string | null;
}

/** The list's filters from the query string, or the reason they are bad. */
export function parseReferralFilters(
  params: URLSearchParams,
): { ok: true; filters: ReferralListFilters } | { ok: false; error: string } {
  const state = params.get("state");
  if (state !== null && !isReferralState(state)) {
    return { ok: false, error: "Unknown state." };
  }
  const code = params.get("code")?.trim().toUpperCase() || null;
  if (code !== null && !/^[0-9A-Z]{1,16}$/.test(code)) {
    return { ok: false, error: "A code is letters and digits only." };
  }
  return {
    ok: true,
    filters: { state, onHold: params.get("hold") === "1", code },
  };
}
