import { beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";

/**
 * The referee's first payment: the window, the reward formula and each
 * conversion rule of RF8. The pool answers by SQL text so a test names the
 * facts it depends on (a shared team, a verified domain) rather than the
 * order queries happen to run in. tests/integration proves the SQL itself.
 */

const db = vi.hoisted(() => ({
  rules: [] as Array<[RegExp, (params: unknown[]) => unknown[]]>,
  calls: [] as Array<{ sql: string; params: unknown[] }>,
}));
vi.mock("@/lib/database/db", () => {
  const query = async (sql: string, params: unknown[] = []) => {
    db.calls.push({ sql, params });
    const rule = db.rules.find(([re]) => re.test(sql));
    const rows = rule ? rule[1](params) : [];
    return { rows, rowCount: rows.length };
  };
  return {
    default: { query, connect: async () => ({ query, release: () => {} }) },
  };
});
vi.mock("server-only", () => ({}));

const ledger = vi.hoisted(() => ({
  transition: vi.fn(async (..._args: unknown[]): Promise<string> => "moved"),
  setHold: vi.fn(async (..._args: unknown[]) => {}),
}));
vi.mock("@/lib/referrals/ledger", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/referrals/ledger")>()),
  ...ledger,
}));

const settings = vi.hoisted(() => ({
  on: true,
  values: {
    rewardPercent: 50,
    holdDays: 30,
    discountWindowDays: 90,
  } as Record<string, number>,
}));
vi.mock("@/lib/referrals/program", () => ({
  referralLedgerRuns: async () => settings.on,
  readReferralSettings: async () => settings.values,
}));

const audit = vi.hoisted(() => vi.fn());
vi.mock("@/lib/audit/record", () => ({ emitAuditEvent: audit }));

const { convertReferralForInvoice, referralRewardCents, firstPaidCents } =
  await import("@/lib/referrals/conversion");

const NOW = Math.floor(Date.parse("2026-12-01T12:00:00Z") / 1000);
const SIGNED_UP = new Date("2026-11-20T00:00:00Z");

function on(re: RegExp, rows: unknown[] | ((p: unknown[]) => unknown[])) {
  db.rules.unshift([re, typeof rows === "function" ? rows : () => rows]);
}

function candidate(over: Record<string, unknown> = {}) {
  return {
    id: 7,
    referrer_user_id: 1,
    referee_user_id: 2,
    referee_role: "user",
    referrer_customer_id: "cus_referrer",
    created_at: SIGNED_UP,
    ...over,
  };
}

function invoice(over: Partial<Stripe.Invoice> = {}): Stripe.Invoice {
  return {
    id: "in_1",
    customer: "cus_referee",
    amount_paid: 250,
    total_excluding_tax: 250,
    total_discount_amounts: [{ amount: 250, discount: "di_1" }],
    status_transitions: { paid_at: NOW },
    parent: { subscription_details: { subscription: "sub_1" } },
    payments: {
      data: [{ payment: { type: "payment_intent", payment_intent: "pi_1" } }],
    },
    ...over,
  } as unknown as Stripe.Invoice;
}

const event = { id: "evt_paid", created: NOW } as Stripe.Event;

function fakeStripe(
  opts: {
    productId?: string;
    interval?: string;
    startDate?: number;
    trialEnd?: number;
    payerFingerprint?: string;
    referrerFingerprints?: string[];
  } = {},
) {
  const listPaymentMethods = vi.fn(() => ({
    async *[Symbol.asyncIterator]() {
      for (const fp of opts.referrerFingerprints ?? []) {
        yield { card: { fingerprint: fp } };
      }
    },
  }));
  return {
    subscriptions: {
      retrieve: vi.fn(async () => ({
        id: "sub_1",
        start_date: opts.startDate,
        trial_end: opts.trialEnd,
        metadata: { productId: opts.productId ?? "core_supporter_monthly" },
        items: {
          data: [
            { price: { recurring: { interval: opts.interval ?? "month" } } },
          ],
        },
      })),
    },
    paymentIntents: {
      retrieve: vi.fn(async () => ({
        id: "pi_1",
        latest_charge: {
          id: "ch_1",
          payment_method_details: {
            card: { fingerprint: opts.payerFingerprint ?? "fp_payer" },
          },
        },
      })),
    },
    customers: { listPaymentMethods },
  };
}

async function convert(
  stripe = fakeStripe(),
  inv = invoice(),
): Promise<ReturnType<typeof fakeStripe>> {
  await convertReferralForInvoice(stripe as unknown as Stripe, event, inv);
  return stripe;
}

function moves() {
  return ledger.transition.mock.calls.map((c) => {
    const move = c[2] as { from: string; to: string; reason?: string };
    return `${move.from}>${move.to}${move.reason ? `:${move.reason}` : ""}`;
  });
}

beforeEach(() => {
  db.rules = [];
  db.calls = [];
  settings.on = true;
  settings.values = { rewardPercent: 50, holdDays: 30, discountWindowDays: 90 };
  ledger.transition.mockReset();
  ledger.transition.mockResolvedValue("moved");
  ledger.setHold.mockReset();
  audit.mockReset();
  process.env.AUTH_SECRET = "test-secret";
  on(/FROM referrals r\s+JOIN users referee/, [candidate()]);
});

describe("referralRewardCents", () => {
  it.each([
    ["core", 500, 250],
    ["pro", 1000, 500],
    ["elite", 2000, 1000],
  ])(
    "pays half of the %s monthly price whatever the interval",
    (_plan, price, reward) => {
      expect(referralRewardCents(price, 50, 10_000)).toBe(reward);
    },
  );

  it("never pays more than the referee paid", () => {
    expect(referralRewardCents(2000, 50, 400)).toBe(400);
    expect(referralRewardCents(500, 50, 0)).toBe(0);
  });

  it("follows the setting", () => {
    expect(referralRewardCents(1000, 25, 10_000)).toBe(250);
    expect(referralRewardCents(1000, 0, 10_000)).toBe(0);
  });
});

describe("firstPaidCents", () => {
  it("is the total before tax", () => {
    expect(
      firstPaidCents(invoice({ amount_paid: 300, total_excluding_tax: 250 })),
    ).toBe(250);
  });

  it("is the amount paid when tax is not used", () => {
    expect(
      firstPaidCents(invoice({ amount_paid: 250, total_excluding_tax: null })),
    ).toBe(250);
  });

  it("does not count the referee's own balance credit as paid", () => {
    expect(
      firstPaidCents(invoice({ amount_paid: 100, total_excluding_tax: 250 })),
    ).toBe(100);
  });
});

describe("convertReferralForInvoice", () => {
  it("does nothing while billing is off", async () => {
    settings.on = false;
    await convert();
    expect(db.calls).toEqual([]);
  });

  it("does nothing for an invoice that charged nothing or has no subscription", async () => {
    await convert(fakeStripe(), invoice({ amount_paid: 0 }));
    await convert(fakeStripe(), invoice({ parent: null, lines: undefined }));
    expect(db.calls).toEqual([]);
  });

  it("does nothing when the payer has no signed_up referral", async () => {
    on(/FROM referrals r\s+JOIN users referee/, []);
    const stripe = await convert();
    expect(ledger.transition).not.toHaveBeenCalled();
    expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled();
  });

  it("converts a Core payment into a pending payout of $2.50, due after the hold", async () => {
    await convert();
    expect(moves()).toEqual([
      "signed_up>converted",
      "converted>pending_payout",
    ]);
    expect(ledger.transition.mock.calls[0][2]).toMatchObject({
      stripeEventId: "evt_paid",
      amountCents: 250,
    });
    // Only the conversion carries the Stripe event id: the ledger keeps one
    // event per Stripe event and referral.
    expect(ledger.transition.mock.calls[1][2]).not.toHaveProperty(
      "stripeEventId",
    );
    expect(ledger.transition.mock.calls[1][2]).toMatchObject({
      amountCents: 250,
    });

    const stored = db.calls.find((c) => /first_invoice_id = \$5/.test(c.sql));
    expect(stored?.params.slice(0, 8)).toEqual([
      7,
      "core_supporter",
      "month",
      250,
      "in_1",
      "ch_1",
      250,
      new Date(NOW * 1000),
    ]);
    expect(stored?.params[8]).toMatch(/^[0-9a-f]{64}$/);
    expect(stored?.params[8]).not.toContain("fp_payer");

    const reward = db.calls.find((c) => /payout_due_at = \$3/.test(c.sql));
    expect(reward?.params).toEqual([7, 250, new Date(NOW * 1000), 30]);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "referral.converted",
        targetUserId: 1,
        metadata: expect.objectContaining({
          referralId: 7,
          plan: "core_supporter",
          rewardCents: 250,
          onHold: false,
        }),
      }),
    );
  });

  it.each([
    ["pro_supporter_yearly", "year", 500],
    ["elite_supporter_monthly", "month", 1000],
  ])("rewards %s by the monthly price", async (productId, interval, cents) => {
    await convert(
      fakeStripe({ productId, interval }),
      invoice({ amount_paid: 9_000, total_excluding_tax: 9_000 }),
    );
    expect(ledger.transition.mock.calls[1][2]).toMatchObject({
      to: "pending_payout",
      amountCents: cents,
    });
  });

  it("stores no unkeyed card digest: without a server key nothing moves", async () => {
    const saved = {
      auth: process.env.AUTH_SECRET,
      key: process.env.API_KEY_ENCRYPTION_KEY,
    };
    delete process.env.AUTH_SECRET;
    delete process.env.API_KEY_ENCRYPTION_KEY;
    try {
      await expect(convert()).rejects.toThrow(/AUTH_SECRET/);
      expect(ledger.transition).not.toHaveBeenCalled();
    } finally {
      if (saved.auth !== undefined) process.env.AUTH_SECRET = saved.auth;
      if (saved.key !== undefined)
        process.env.API_KEY_ENCRYPTION_KEY = saved.key;
    }
  });

  it("rejects a payment outside the discount window as window_passed", async () => {
    on(/FROM referrals r\s+JOIN users referee/, [
      candidate({ created_at: new Date("2026-08-01T00:00:00Z") }),
    ]);
    const stripe = await convert();
    expect(moves()).toEqual(["signed_up>rejected:window_passed"]);
    expect(ledger.transition.mock.calls[0][2]).toMatchObject({
      stripeEventId: "evt_paid",
    });
    expect(stripe.paymentIntents.retrieve).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "referral.rejected",
        metadata: expect.objectContaining({ reason: "window_passed" }),
      }),
    );
  });

  it("measures the window from the subscription's start, so a trial begun inside it converts when it charges after it", async () => {
    // Signed up 2026-08-01 with a 90 day window (ends 2026-10-30); the trial
    // started on day 85, ended 2026-11-30, and its first charge, on
    // 2026-12-01, is past the end.
    on(/FROM referrals r\s+JOIN users referee/, [
      candidate({ created_at: new Date("2026-08-01T00:00:00Z") }),
    ]);
    await convert(
      fakeStripe({
        startDate: Math.floor(Date.parse("2026-10-25T00:00:00Z") / 1000),
        trialEnd: Math.floor(Date.parse("2026-11-30T00:00:00Z") / 1000),
      }),
    );
    expect(moves()).toEqual([
      "signed_up>converted",
      "converted>pending_payout",
    ]);
  });

  it("rejects a subscription started inside the window but first paid weeks after it, with no trial", async () => {
    on(/FROM referrals r\s+JOIN users referee/, [
      candidate({ created_at: new Date("2026-08-01T00:00:00Z") }),
    ]);
    await convert(
      fakeStripe({
        startDate: Math.floor(Date.parse("2026-10-25T00:00:00Z") / 1000),
      }),
    );
    expect(moves()).toEqual(["signed_up>rejected:window_passed"]);
  });

  it("converts a checkout started just before the window closed and paid just after it", async () => {
    // The window ends an hour before the payment; the subscription was created
    // half an hour before that and its card confirmed afterwards.
    on(/FROM referrals r\s+JOIN users referee/, [
      candidate({
        created_at: new Date((NOW - 3600) * 1000 - 90 * 24 * 60 * 60 * 1000),
      }),
    ]);
    await convert(fakeStripe({ startDate: NOW - 5400 }));
    expect(moves()).toEqual([
      "signed_up>converted",
      "converted>pending_payout",
    ]);
  });

  it("rejects a trial's first charge more than a week after the trial ended", async () => {
    on(/FROM referrals r\s+JOIN users referee/, [
      candidate({ created_at: new Date("2026-08-01T00:00:00Z") }),
    ]);
    await convert(
      fakeStripe({
        startDate: Math.floor(Date.parse("2026-10-25T00:00:00Z") / 1000),
        trialEnd: Math.floor(Date.parse("2026-11-23T00:00:00Z") / 1000),
      }),
    );
    expect(moves()).toEqual(["signed_up>rejected:window_passed"]);
  });

  it("still rejects a subscription that started after the window, however it is paid", async () => {
    on(/FROM referrals r\s+JOIN users referee/, [
      candidate({ created_at: new Date("2026-08-01T00:00:00Z") }),
    ]);
    await convert(
      fakeStripe({
        startDate: Math.floor(Date.parse("2026-11-02T00:00:00Z") / 1000),
      }),
    );
    expect(moves()).toEqual(["signed_up>rejected:window_passed"]);
  });

  it("rejects the referrer's own card as same_card", async () => {
    await convert(
      fakeStripe({ referrerFingerprints: ["fp_other", "fp_payer"] }),
    );
    expect(moves()).toEqual([
      "signed_up>converted",
      "converted>rejected:same_card",
    ]);
  });

  it("skips the card check when the referrer has no Stripe customer", async () => {
    on(/FROM referrals r\s+JOIN users referee/, [
      candidate({ referrer_customer_id: null }),
    ]);
    const stripe = await convert();
    expect(stripe.customers.listPaymentMethods).not.toHaveBeenCalled();
    expect(moves()).toContain("converted>pending_payout");
  });

  it("rejects a referee who shares a team with the referrer", async () => {
    on(/FROM team_members x/, [{ "?column?": 1 }]);
    await convert();
    expect(moves()).toEqual([
      "signed_up>converted",
      "converted>rejected:shared_team",
    ]);
  });

  it.each(["admin", "super_admin"])(
    "rejects a %s referee as staff_referee",
    async (role) => {
      on(/FROM referrals r\s+JOIN users referee/, [
        candidate({ referee_role: role }),
      ]);
      await convert();
      expect(moves()).toEqual([
        "signed_up>converted",
        "converted>rejected:staff_referee",
      ]);
    },
  );

  it("leaves the row in signed_up when the subscription's plan is unknown", async () => {
    await expect(
      convert(fakeStripe({ productId: "not_a_plan" })),
    ).rejects.toThrow(/no known plan/);
    expect(ledger.transition).not.toHaveBeenCalled();
  });

  it("rejects a reward of nothing as nothing_paid", async () => {
    settings.values.rewardPercent = 0;
    await convert();
    expect(moves()).toEqual([
      "signed_up>converted",
      "converted>rejected:nothing_paid",
    ]);
  });

  it("holds a referee who shares a verified domain, and still queues the payout", async () => {
    on(/FROM domains x/, [{ "?column?": 1 }]);
    await convert();
    expect(ledger.setHold).toHaveBeenCalledWith(
      expect.anything(),
      7,
      true,
      "shared_domain",
      { kind: "stripe" },
    );
    expect(moves()).toContain("converted>pending_payout");
  });

  it("moves nothing when another delivery converted the row first", async () => {
    ledger.transition.mockResolvedValueOnce("stale");
    await convert();
    expect(ledger.transition).toHaveBeenCalledTimes(1);
    expect(db.calls.some((c) => /first_invoice_id = \$5/.test(c.sql))).toBe(
      false,
    );
    expect(audit).not.toHaveBeenCalled();
  });

  it("writes nothing more when the ledger says the event was already applied", async () => {
    ledger.transition.mockResolvedValueOnce("duplicate");
    await convert();
    expect(ledger.transition).toHaveBeenCalledTimes(1);
    expect(db.calls.some((c) => /first_invoice_id = \$5/.test(c.sql))).toBe(
      false,
    );
    expect(audit).not.toHaveBeenCalled();
  });

  it("rolls back when a later move does not happen, leaving the row in signed_up", async () => {
    ledger.transition
      .mockResolvedValueOnce("moved")
      .mockResolvedValueOnce("stale");
    await expect(convert()).rejects.toThrow(
      "referral 7: converted to pending_payout was stale",
    );
    expect(db.calls.map((c) => c.sql)).toContain("ROLLBACK");
    expect(db.calls.map((c) => c.sql)).not.toContain("COMMIT");
  });
});
