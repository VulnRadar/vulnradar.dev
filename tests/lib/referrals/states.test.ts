import { describe, it, expect } from "vitest";
import { REFERRAL_STATE_VALUES } from "@/lib/database/schema/06-referrals.mjs";
import {
  REFERRAL_CODE_ALPHABET,
  REFERRAL_CODE_LENGTH,
  REFERRAL_REASONS,
  REFERRAL_STATES,
  REFERRAL_TERMS_DATE,
  REFERRAL_TERMS_VERSION,
  canTransition,
  isFinalReferralState,
  isReferralCode,
  isReferralReason,
  isReferralState,
  type ReferralState,
} from "@/lib/referrals/states";

const LEGAL: [ReferralState, ReferralState][] = [
  ["signed_up", "converted"],
  ["signed_up", "rejected"],
  ["converted", "pending_payout"],
  ["converted", "rejected"],
  ["pending_payout", "paid"],
  ["pending_payout", "reversed"],
  ["pending_payout", "rejected"],
  ["paid", "reversed"],
];

describe("the referral state machine", () => {
  it("is the list the schema's CHECK holds", () => {
    expect([...REFERRAL_STATES]).toEqual([...REFERRAL_STATE_VALUES]);
  });

  it("allows exactly the legal moves and refuses every other pair", () => {
    const legal = new Set(LEGAL.map(([a, b]) => `${a}>${b}`));
    for (const from of REFERRAL_STATES) {
      for (const to of REFERRAL_STATES) {
        expect(canTransition(from, to), `${from} > ${to}`).toBe(
          legal.has(`${from}>${to}`),
        );
      }
    }
  });

  it("makes reversed and rejected final, and nothing else", () => {
    expect(REFERRAL_STATES.filter(isFinalReferralState)).toEqual([
      "reversed",
      "rejected",
    ]);
  });

  it("never rejects a paid reward: that is a reversal", () => {
    expect(canTransition("paid", "rejected")).toBe(false);
  });

  it("recognises its states and nothing else", () => {
    expect(isReferralState("paid")).toBe(true);
    expect(isReferralState("clicked")).toBe(false);
    expect(isReferralState(undefined)).toBe(false);
  });
});

describe("the reason codes", () => {
  const codes = Object.keys(REFERRAL_REASONS);

  it("fit the 40-character reason columns", () => {
    for (const code of codes) expect(code.length, code).toBeLessThanOrEqual(40);
  });

  it("cover every rejection, hold and reversal the program names", () => {
    for (const code of [
      "same_account",
      "same_email",
      "disposable_email",
      "referee_seen_before",
      "staff_referee",
      "shared_team",
      "same_card",
      "cap_reached",
      "referrer_deleted",
      "window_passed",
      "nothing_paid",
      "same_network",
      "shared_domain",
      "referrer_disabled",
      "signup_burst",
      "refunded",
      "disputed",
      "credit_expired",
    ]) {
      expect(isReferralReason(code), code).toBe(true);
    }
    expect(isReferralReason("toString")).toBe(false);
  });

  it("say each in one plain sentence with no long dash and no referee named", () => {
    for (const [code, sentence] of Object.entries(REFERRAL_REASONS)) {
      expect(sentence, code).toMatch(/^[A-Z].*\.$/);
      expect(sentence, code).not.toMatch(/[–—·]/);
      expect(sentence, code).not.toMatch(/\{|email address of/);
    }
  });
});

describe("terms and codes", () => {
  it("versions the program terms apart from the main Terms", () => {
    expect(REFERRAL_TERMS_VERSION.length).toBeLessThanOrEqual(20);
    expect(REFERRAL_TERMS_DATE).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("uses Crockford base32 without I, L, O or U", () => {
    expect(REFERRAL_CODE_ALPHABET).toHaveLength(32);
    expect(REFERRAL_CODE_ALPHABET).not.toMatch(/[ILOU]/);
    expect(REFERRAL_CODE_LENGTH).toBe(8);
  });

  it("accepts a code in that format and nothing else", () => {
    expect(isReferralCode("7K3M9QXR")).toBe(true);
    expect(isReferralCode("7k3m9qxr")).toBe(false);
    // One staff chose: any letter, 4 to 16 of them.
    expect(isReferralCode("WELCOME20")).toBe(true);
    expect(isReferralCode("ABC")).toBe(false);
    // ref=none is how the sign-up form says "no code".
    expect(isReferralCode("NONE")).toBe(false);
    expect(isReferralCode("A".repeat(17))).toBe(false);
    expect(isReferralCode("WEL-COME")).toBe(false);
    expect(isReferralCode(12345678)).toBe(false);
  });
});
