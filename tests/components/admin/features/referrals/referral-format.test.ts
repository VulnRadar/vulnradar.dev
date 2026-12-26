/**
 * The words Admin > Referrals uses: each confirm names whose money or link
 * changes and by how much, and the history reads as sentences.
 */
import { describe, it, expect } from "vitest";
import { createTranslator } from "next-intl";
import {
  confirmCopy as confirmCopyIn,
  eventSentence as eventSentenceIn,
  formatCents,
  personLabel,
  unspentReward,
  type ReferralT,
} from "@/components/admin/features/referrals/referral-format";
import type {
  ReferralEventRow,
  ReferralRow,
  ReferralStaffAction,
} from "@/lib/admin/referrals-shared";
import { REFERRAL_STAFF_ACTIONS } from "@/lib/admin/referrals-shared";
import { REFERRAL_REASONS, REFERRAL_STATES } from "@/lib/referrals/states";
import { CATALOG } from "@/lib/i18n/messages/catalog";

const t = createTranslator({
  locale: "en",
  messages: CATALOG.en,
  namespace: "adminContent.referrals" as "adminContent",
}) as unknown as ReferralT;

const confirmCopy = (action: ReferralStaffAction, r: ReferralRow) =>
  confirmCopyIn(action, r, t);
const eventSentence = (e: ReferralEventRow) => eventSentenceIn(e, t);

const banned = new RegExp(`[${String.fromCharCode(0x2014, 0x2013, 0xb7)}]`);

function row(over: Partial<ReferralRow> = {}): ReferralRow {
  return {
    id: 9,
    code: "ABCD2345",
    state: "paid",
    onHold: false,
    holdReason: null,
    rejectReason: null,
    source: "link",
    referrer: { id: 3, email: "referrer@example.test" },
    referee: { id: 4, email: "referee@example.test" },
    codeDisabled: false,
    plan: "pro",
    billingInterval: "month",
    discountCents: 500,
    firstPaidCents: 500,
    rewardCents: 500,
    clawbackCents: 0,
    expiredCents: 0,
    createdAt: "2026-11-01T00:00:00.000Z",
    convertedAt: "2026-11-02T00:00:00.000Z",
    payoutDueAt: null,
    paidAt: "2026-12-02T00:00:00.000Z",
    creditExpiresAt: "2027-12-02T00:00:00.000Z",
    reversedAt: null,
    events: [],
    ...over,
  };
}

function event(over: Partial<ReferralEventRow>): ReferralEventRow {
  return {
    id: 1,
    fromState: null,
    toState: "signed_up",
    actorKind: "system",
    actor: null,
    reason: null,
    amountCents: null,
    at: "2026-11-01T00:00:00.000Z",
    ...over,
  };
}

describe("confirmCopy", () => {
  it("says how much credit a paid reversal takes off the referrer, and that it is final", () => {
    const copy = confirmCopy("reverse", row());
    expect(copy.title).toBe("Reverse this referral?");
    expect(copy.description).toBe(
      "$5.00 of credit comes off the referrer's balance, as much of it as is still unspent, and they get an email about it. This cannot be undone.",
    );
    expect(copy.danger).toBe(true);
  });

  it("counts only what is still unspent of a partly clawed-back reward", () => {
    const partly = row({ clawbackCents: 200, expiredCents: 100 });
    expect(unspentReward(partly)).toBe(200);
    expect(confirmCopy("reverse", partly).description).toContain("$2.00");
  });

  it("says a pending reversal cancels credit that was never paid", () => {
    expect(
      confirmCopy("reverse", row({ state: "pending_payout", paidAt: null }))
        .description,
    ).toContain("never gets it");
  });

  it("says a hold stops the payout", () => {
    const copy = confirmCopy("hold", row({ state: "pending_payout" }));
    expect(copy.title).toBe("Hold this referral?");
    expect(copy.description).toMatch(
      /^It will not pay out until someone releases it\./,
    );
    expect(copy.danger).toBeFalsy();
  });

  it("names the code a disable turns off", () => {
    const copy = confirmCopy("disable_code", row());
    expect(copy.title).toBe("Disable code ABCD2345?");
    expect(copy.description).toMatch(
      /^Links with it stop working and it is never issued again\./,
    );
    expect(copy.danger).toBe(true);
  });

  it("uses no dash punctuation in any action's copy", () => {
    for (const action of [
      "hold",
      "release",
      "reject",
      "reverse",
      "disable_code",
    ] as const) {
      const copy = confirmCopy(action, row({ state: "pending_payout" }));
      expect(`${copy.title} ${copy.description}`).not.toMatch(banned);
    }
  });
});

describe("eventSentence", () => {
  it("names a staff actor by email", () => {
    expect(
      eventSentence(
        event({
          fromState: "converted",
          toState: "rejected",
          actorKind: "staff",
          actor: { id: 1, email: "staff@example.test" },
          reason: "staff_rejected",
        }),
      ),
    ).toBe(
      "Rejected: Staff reviewed this referral and rejected it. By staff@example.test (staff).",
    );
  });

  it("tells a hold from a release", () => {
    expect(
      eventSentence(
        event({
          fromState: "pending_payout",
          toState: "pending_payout",
          reason: "same_network",
        }),
      ),
    ).toMatch(/^Put on hold: The new account signed up from a network/);
    expect(
      eventSentence(
        event({
          fromState: "pending_payout",
          toState: "pending_payout",
          actorKind: "staff",
          reason: "hold_released",
        }),
      ),
    ).toBe("Released from hold. By Staff.");
  });

  it("states the money on a payout and a claw-back", () => {
    expect(
      eventSentence(
        event({
          fromState: "pending_payout",
          toState: "paid",
          amountCents: 500,
        }),
      ),
    ).toBe("$5.00 of credit paid to the referrer. By VulnRadar.");
    expect(
      eventSentence(
        event({
          fromState: "paid",
          toState: "reversed",
          actorKind: "stripe",
          reason: "refunded",
          amountCents: 250,
        }),
      ),
    ).toBe(
      "Reversed, $2.50 of credit taken back: The first payment was refunded. By Stripe.",
    );
  });

  it("reads an expiry as expired credit, not a hold", () => {
    expect(
      eventSentence(
        event({
          fromState: "paid",
          toState: "paid",
          reason: "credit_expired",
          amountCents: 300,
        }),
      ),
    ).toBe("$3.00 of unspent credit expired. By VulnRadar.");
    expect(
      eventSentence(
        event({ fromState: "paid", toState: "paid", reason: "credit_expired" }),
      ),
    ).toBe("Credit expired, none was left to remove. By VulnRadar.");
  });

  it("falls back to the code for a reason this build does not know", () => {
    expect(
      eventSentence(
        event({ fromState: "signed_up", toState: "rejected", reason: "novel" }),
      ),
    ).toBe("Rejected: novel. By VulnRadar.");
  });
});

describe("messages", () => {
  it("has one for every reason, state and action the panel can show", () => {
    for (const [code, english] of Object.entries(REFERRAL_REASONS)) {
      expect(t(`reasons.${code}`)).toBe(english);
    }
    for (const state of REFERRAL_STATES) {
      expect(t.has(`state.${state}`), state).toBe(true);
    }
    for (const action of REFERRAL_STAFF_ACTIONS) {
      expect(t.has(`action.${action}`), action).toBe(true);
    }
  });
});

describe("formatting", () => {
  it("always shows cents", () => {
    expect(formatCents(500)).toBe("$5.00");
    expect(formatCents(250)).toBe("$2.50");
  });

  it("labels a deleted account", () => {
    expect(personLabel({ id: null, email: null }, t)).toBe("Deleted account");
  });
});
