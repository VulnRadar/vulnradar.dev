/**
 * Admin > Referrals, the library: which staff action applies in which state,
 * the list filters, how each action reaches the ledger (and that reversing a
 * paid row goes through the one claw-back in lib/referrals/payout.ts), and the
 * totals' arithmetic.
 *
 * pool.query is faked and routed by SQL text, so this proves the routing and
 * the mapping, not the SQL: that is tests/integration/admin-referrals.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockTransition = vi.fn();
const mockSetHold = vi.fn();
vi.mock("@/lib/referrals/ledger", () => ({
  transition: (...args: unknown[]) => mockTransition(...args),
  setHold: (...args: unknown[]) => mockSetHold(...args),
}));

const fakeClient = { query: vi.fn() };
vi.mock("@/lib/referrals/conversion", () => ({
  inTransaction: (work: (c: unknown) => unknown) => work(fakeClient),
}));

const mockClawBack = vi.fn();
vi.mock("@/lib/referrals/payout", () => ({
  clawBackReferral: (...args: unknown[]) => mockClawBack(...args),
}));

const { applyReferralAction, readReferralTotals, listReferrals } =
  await import("@/lib/admin/referrals");
const { parseReferralFilters, referralActionAllowed, REFERRAL_STAFF_ACTIONS } =
  await import("@/lib/admin/referrals-shared");

const STATES = [
  "signed_up",
  "converted",
  "pending_payout",
  "paid",
  "reversed",
  "rejected",
] as const;

function dbRow(over: Record<string, unknown> = {}) {
  return {
    id: 9,
    code: "ABCD2345",
    state: "pending_payout",
    on_hold: false,
    hold_reason: null,
    reject_reason: null,
    source: "link",
    plan: "pro",
    billing_interval: "month",
    discount_cents: 500,
    first_paid_cents: 500,
    reward_cents: 500,
    clawback_cents: 0,
    expired_cents: 0,
    created_at: new Date("2026-11-01T00:00:00Z"),
    converted_at: new Date("2026-11-02T00:00:00Z"),
    payout_due_at: new Date("2026-12-02T00:00:00Z"),
    paid_at: null,
    credit_expires_at: null,
    reversed_at: null,
    referrer_user_id: 3,
    referrer_email: "referrer@example.test",
    referee_user_id: 4,
    referee_email: "referee@example.test",
    code_disabled: false,
    ...over,
  };
}

function rowIs(over: Record<string, unknown> = {}) {
  mockQuery.mockImplementation((sql: string) => {
    if (sql.includes("FROM referrals r") && sql.includes("WHERE r.id = $1")) {
      return Promise.resolve({ rows: [dbRow(over)] });
    }
    if (sql.includes("UPDATE referral_codes")) {
      return Promise.resolve({ rows: [{ user_id: 3 }] });
    }
    return Promise.resolve({ rows: [] });
  });
}

const stripe = {} as never;
const act = (action: (typeof REFERRAL_STAFF_ACTIONS)[number]) =>
  applyReferralAction({
    action,
    referralId: 9,
    staffId: 1,
    getStripe: () => stripe,
  });

beforeEach(() => {
  mockQuery.mockReset();
  mockTransition.mockReset().mockResolvedValue("moved");
  mockSetHold.mockReset().mockResolvedValue("moved");
  mockClawBack.mockReset().mockResolvedValue(500);
});

describe("referralActionAllowed", () => {
  const allowed = (
    action: (typeof REFERRAL_STAFF_ACTIONS)[number],
    state: string,
    onHold = false,
  ) => referralActionAllowed(action, { state, onHold, codeDisabled: false });

  it("holds and releases only while a reward can still be paid", () => {
    expect(STATES.filter((s) => allowed("hold", s))).toEqual([
      "signed_up",
      "converted",
      "pending_payout",
    ]);
    expect(STATES.filter((s) => allowed("release", s, true))).toEqual([
      "signed_up",
      "converted",
      "pending_payout",
    ]);
    expect(allowed("hold", "pending_payout", true)).toBe(false);
    expect(allowed("release", "pending_payout", false)).toBe(false);
  });

  it("rejects signed_up, converted and pending_payout only", () => {
    expect(STATES.filter((s) => allowed("reject", s))).toEqual([
      "signed_up",
      "converted",
      "pending_payout",
    ]);
  });

  it("reverses pending_payout and paid only", () => {
    expect(STATES.filter((s) => allowed("reverse", s))).toEqual([
      "pending_payout",
      "paid",
    ]);
  });

  it("disables a code only once", () => {
    expect(
      referralActionAllowed("disable_code", {
        state: "rejected",
        onHold: false,
        codeDisabled: false,
      }),
    ).toBe(true);
    expect(
      referralActionAllowed("disable_code", {
        state: "signed_up",
        onHold: false,
        codeDisabled: true,
      }),
    ).toBe(false);
  });
});

describe("parseReferralFilters", () => {
  it("reads state, hold and an upper-cased code", () => {
    const parsed = parseReferralFilters(
      new URLSearchParams("state=paid&hold=1&code=abcd2345"),
    );
    expect(parsed).toEqual({
      ok: true,
      filters: { state: "paid", onHold: true, code: "ABCD2345" },
    });
  });

  it("refuses an unknown state and a code with punctuation", () => {
    expect(parseReferralFilters(new URLSearchParams("state=gone")).ok).toBe(
      false,
    );
    expect(
      parseReferralFilters(new URLSearchParams("code=AB%27%3B--")).ok,
    ).toBe(false);
  });
});

describe("applyReferralAction", () => {
  it("holds through setHold with a staff actor and the staff_hold reason", async () => {
    rowIs();
    const out = await act("hold");
    expect(out).toMatchObject({ ok: true, targetUserId: 3 });
    expect(mockSetHold).toHaveBeenCalledWith(
      fakeClient,
      9,
      true,
      "staff_hold",
      { kind: "staff", userId: 1 },
    );
  });

  it("releases with the hold_released reason", async () => {
    rowIs({ on_hold: true, hold_reason: "same_network" });
    expect((await act("release")).ok).toBe(true);
    expect(mockSetHold).toHaveBeenCalledWith(
      fakeClient,
      9,
      false,
      "hold_released",
      { kind: "staff", userId: 1 },
    );
  });

  it("rejects from the state it read, as staff_rejected", async () => {
    rowIs({ state: "converted" });
    expect((await act("reject")).ok).toBe(true);
    expect(mockTransition).toHaveBeenCalledWith(fakeClient, 9, {
      from: "converted",
      to: "rejected",
      actor: { kind: "staff", userId: 1 },
      reason: "staff_rejected",
    });
  });

  it("reverses a pending payout in the ledger without touching Stripe", async () => {
    rowIs({ state: "pending_payout" });
    const getStripe = vi.fn(() => stripe);
    const out = await applyReferralAction({
      action: "reverse",
      referralId: 9,
      staffId: 1,
      getStripe,
    });
    expect(out.ok).toBe(true);
    expect(mockTransition).toHaveBeenCalledWith(fakeClient, 9, {
      from: "pending_payout",
      to: "reversed",
      actor: { kind: "staff", userId: 1 },
      reason: "staff_reversed",
    });
    expect(mockClawBack).not.toHaveBeenCalled();
    expect(getStripe).not.toHaveBeenCalled();
  });

  it("reverses a paid row through the one claw-back function", async () => {
    rowIs({ state: "paid", paid_at: new Date() });
    const out = await act("reverse");
    expect(mockClawBack).toHaveBeenCalledTimes(1);
    expect(mockClawBack).toHaveBeenCalledWith(stripe, 9, {
      actor: { kind: "staff", userId: 1 },
      reason: "staff_reversed",
    });
    expect(mockTransition).not.toHaveBeenCalled();
    expect(out).toMatchObject({ ok: true });
    if (out.ok) expect(out.message).toContain("$5.00");
  });

  it("says so when a paid row is already reversed by the time the claw-back runs", async () => {
    rowIs({ state: "paid" });
    mockClawBack.mockResolvedValue(null);
    expect(await act("reverse")).toMatchObject({ ok: false, status: 409 });
  });

  it("refuses to reverse a paid row without Stripe", async () => {
    rowIs({ state: "paid" });
    const out = await applyReferralAction({
      action: "reverse",
      referralId: 9,
      staffId: 1,
      getStripe: () => null,
    });
    expect(out).toMatchObject({ ok: false, status: 503 });
    expect(mockClawBack).not.toHaveBeenCalled();
  });

  it("disables the code the referral was made with", async () => {
    rowIs();
    const out = await act("disable_code");
    expect(out).toMatchObject({ ok: true, targetUserId: 3 });
    const update = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("UPDATE referral_codes"),
    );
    expect(update?.[1]).toEqual(["ABCD2345", 1, "referral_partner"]);
  });

  it.each([
    ["hold", { state: "paid" }],
    ["hold", { on_hold: true }],
    ["release", { on_hold: false }],
    ["reject", { state: "paid" }],
    ["reject", { state: "reversed" }],
    ["reverse", { state: "signed_up" }],
    ["reverse", { state: "rejected" }],
    ["disable_code", { code_disabled: true }],
  ] as const)("refuses %s on %o and changes nothing", async (action, over) => {
    rowIs(over);
    expect(await act(action)).toMatchObject({ ok: false, status: 409 });
    expect(mockTransition).not.toHaveBeenCalled();
    expect(mockSetHold).not.toHaveBeenCalled();
    expect(mockClawBack).not.toHaveBeenCalled();
  });

  it.each([
    ["referrer", { referrer_user_id: 1 }],
    ["referee", { referee_user_id: 1 }],
  ] as const)(
    "refuses staff who are the %s of the referral",
    async (_who, over) => {
      rowIs({ on_hold: true, ...over });
      expect(await act("release")).toMatchObject({ ok: false, status: 403 });
      expect(mockSetHold).not.toHaveBeenCalled();
    },
  );

  it("answers 409 when another writer moved the row first", async () => {
    rowIs({ state: "converted" });
    mockTransition.mockResolvedValue("stale");
    expect(await act("reject")).toMatchObject({ ok: false, status: 409 });
  });

  it("answers 404 for a referral that does not exist", async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    expect(await act("hold")).toMatchObject({ ok: false, status: 404 });
  });
});

describe("readReferralTotals", () => {
  it("maps both windows and the rejection reasons", async () => {
    mockQuery.mockImplementation((sql: string) => {
      if (sql.includes("GROUP BY 1")) {
        return Promise.resolve({
          rows: [
            { reason: "same_card", all_time: 2, recent: 0 },
            { reason: "cap_reached", all_time: 1, recent: 1 },
          ],
        });
      }
      return Promise.resolve({
        rows: [
          {
            signups: 10,
            signups_30: 4,
            conversions: 5,
            conversions_30: 2,
            on_hold: 1,
            on_hold_30: 1,
            discount: "2500",
            discount_30: "1000",
            pending: "1000",
            pending_30: "500",
            paid: "1500",
            paid_30: "0",
            clawed: "250",
            clawed_30: "250",
            expired: "0",
            expired_30: "0",
          },
        ],
      });
    });
    const totals = await readReferralTotals();
    expect(totals.allTime).toEqual({
      signups: 10,
      notQualified: [
        { reason: "same_card", count: 2 },
        { reason: "cap_reached", count: 1 },
      ],
      conversions: 5,
      onHold: 1,
      discountCents: 2500,
      pendingCents: 1000,
      paidCents: 1500,
      clawedBackCents: 250,
      expiredCents: 0,
    });
    expect(totals.last30Days.signups).toBe(4);
    expect(totals.last30Days.notQualified).toEqual([
      { reason: "cap_reached", count: 1 },
    ]);
    expect(totals.last30Days.paidCents).toBe(0);
  });
});

describe("listReferrals", () => {
  it("returns both people and the events of each row, oldest first", async () => {
    mockQuery.mockImplementation((sql: string) => {
      if (sql.includes("COUNT(*)::int AS total")) {
        return Promise.resolve({ rows: [{ total: 1 }] });
      }
      if (sql.includes("FROM referral_events")) {
        return Promise.resolve({
          rows: [
            {
              id: 1,
              referral_id: 9,
              from_state: null,
              to_state: "signed_up",
              actor_kind: "system",
              actor_user_id: null,
              actor_email: null,
              reason: null,
              amount_cents: null,
              created_at: new Date("2026-11-01T00:00:00Z"),
            },
            {
              id: 2,
              referral_id: 9,
              from_state: "signed_up",
              to_state: "signed_up",
              actor_kind: "staff",
              actor_user_id: 1,
              actor_email: "staff@example.test",
              reason: "staff_hold",
              amount_cents: null,
              created_at: new Date("2026-11-02T00:00:00Z"),
            },
          ],
        });
      }
      return Promise.resolve({ rows: [dbRow()] });
    });
    const { rows, total } = await listReferrals(
      { state: null, onHold: false, code: null },
      25,
      0,
    );
    expect(total).toBe(1);
    expect(rows[0].referrer).toEqual({ id: 3, email: "referrer@example.test" });
    expect(rows[0].referee).toEqual({ id: 4, email: "referee@example.test" });
    expect(rows[0].events.map((e) => e.id)).toEqual([1, 2]);
    expect(rows[0].events[0].actor).toBeNull();
    expect(rows[0].events[1].actor).toEqual({
      id: 1,
      email: "staff@example.test",
    });
  });
});
