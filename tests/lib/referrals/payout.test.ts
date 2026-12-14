import { beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";

/**
 * The money half of the referral ledger: the delayed payout and its caps, the
 * claw-back after a refund or dispute, and the expiry of unspent credit.
 * Stripe is faked throughout; the pool answers by SQL text.
 * tests/integration/referral-payout-concurrency.test.ts proves the locking.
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
  values: {} as Record<string, number>,
}));
vi.mock("@/lib/referrals/program", () => ({
  isReferralProgramOn: async () => true,
  readReferralSettings: async () => settings.values,
}));

const audit = vi.hoisted(() => vi.fn());
vi.mock("@/lib/audit/record", () => ({ emitAuditEvent: audit }));
const logError = vi.hoisted(() => vi.fn());
vi.mock("@/lib/logging/log", () => ({ logError }));

const { runPayoutPass, runExpiryPass, reverseReferralForCharge, PAYOUT_BATCH } =
  await import("@/lib/referrals/payout");

function on(re: RegExp, rows: unknown[] | ((p: unknown[]) => unknown[])) {
  db.rules.unshift([re, typeof rows === "function" ? rows : () => rows]);
}

/** Answers with each list in turn, then with nothing. */
function queue(...answers: unknown[][]) {
  return () => answers.shift() ?? [];
}

function asyncList<T>(items: T[]) {
  return {
    async *[Symbol.asyncIterator]() {
      yield* items;
    },
  };
}

function fakeStripe(
  opts: {
    balance?: number;
    customerMissing?: boolean;
    txns?: Array<{
      id: string;
      amount?: number;
      metadata: Record<string, string>;
    }>;
    invoices?: Array<Record<string, unknown>>;
  } = {},
) {
  return {
    customers: {
      retrieve: vi.fn(async (id: string) => {
        if (opts.customerMissing) {
          throw Object.assign(new Error("No such customer"), {
            code: "resource_missing",
            statusCode: 404,
          });
        }
        return { id, balance: opts.balance ?? 0 };
      }),
      create: vi.fn(async (..._args: unknown[]) => ({ id: "cus_new" })),
      listBalanceTransactions: vi.fn(() => asyncList(opts.txns ?? [])),
      createBalanceTransaction: vi.fn(async (...args: unknown[]) => ({
        id: "cbtxn_new",
        amount: (args[1] as { amount: number }).amount,
      })),
    },
    invoices: { list: vi.fn(() => asyncList(opts.invoices ?? [])) },
  };
}

const DUE_ROW = { id: 7, referrer_user_id: 1, reward_cents: 250 };
const REFERRER = {
  email: "a@example.com",
  name: "A",
  stripe_customer_id: "cus_a",
  disabled_at: null,
};

function moves() {
  return ledger.transition.mock.calls.map((c) => {
    const move = c[2] as { from: string; to: string; reason?: string };
    return `${move.from}>${move.to}${move.reason ? `:${move.reason}` : ""}`;
  });
}

beforeEach(() => {
  db.rules = [];
  db.calls = [];
  settings.values = {
    maxRewardsPerYear: 12,
    lifetimeCapCents: 24_000,
    creditExpiryDays: 365,
  };
  ledger.transition.mockReset();
  ledger.transition.mockResolvedValue("moved");
  ledger.setHold.mockReset();
  audit.mockReset();
  logError.mockReset();
  on(/FROM users WHERE id = \$1/, [REFERRER]);
  on(/AS year_count/, [{ year_count: 0, lifetime_cents: 0 }]);
});

describe("runPayoutPass", () => {
  it("claims only due rows that are not on hold, one at a time", async () => {
    await runPayoutPass(fakeStripe() as unknown as Stripe);
    const claim = db.calls.find((c) => /state = 'pending_payout'/.test(c.sql));
    expect(claim?.sql).toMatch(/NOT on_hold/);
    expect(claim?.sql).toMatch(/payout_due_at <= now\(\)/);
    expect(claim?.sql).toMatch(/FOR UPDATE SKIP LOCKED/);
  });

  it("pays the reward as a negative balance transaction, keyed and tagged with the referral", async () => {
    on(/state = 'pending_payout'/, queue([DUE_ROW]));
    const stripe = fakeStripe();
    const stats = await runPayoutPass(stripe as unknown as Stripe);

    expect(stats).toEqual({ paid: 1, held: 0, rejected: 0, failed: 0 });
    expect(stripe.customers.createBalanceTransaction).toHaveBeenCalledWith(
      "cus_a",
      {
        amount: -250,
        currency: "usd",
        description: "VulnRadar referral credit",
        metadata: { referral_id: "7", referral_action: "payout" },
      },
      { idempotencyKey: "referral-payout-7" },
    );
    expect(moves()).toEqual(["pending_payout>paid"]);
    const stored = db.calls.find((c) =>
      /stripe_balance_txn_id = \$3/.test(c.sql),
    );
    expect(stored?.params).toEqual([7, "cus_a", "cbtxn_new", 365]);
    expect(db.calls.some((c) => /pg_advisory_xact_lock/.test(c.sql))).toBe(
      true,
    );
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "referral.payout_paid",
        targetUserId: 1,
        metadata: {
          referralId: 7,
          amountCents: 250,
          balanceTransactionId: "cbtxn_new",
        },
      }),
    );
  });

  it("never credits twice: an existing transaction for the referral is reused", async () => {
    on(/state = 'pending_payout'/, queue([DUE_ROW]));
    const stripe = fakeStripe({
      txns: [
        {
          id: "cbtxn_other",
          metadata: { referral_id: "8", referral_action: "payout" },
        },
        {
          id: "cbtxn_old",
          metadata: { referral_id: "7", referral_action: "payout" },
        },
      ],
    });
    await runPayoutPass(stripe as unknown as Stripe);
    expect(stripe.customers.createBalanceTransaction).not.toHaveBeenCalled();
    const stored = db.calls.find((c) =>
      /stripe_balance_txn_id = \$3/.test(c.sql),
    );
    expect(stored?.params[2]).toBe("cbtxn_old");
    expect(moves()).toEqual(["pending_payout>paid"]);
  });

  it("creates a Stripe customer for a free referrer the way checkout does", async () => {
    on(/state = 'pending_payout'/, queue([DUE_ROW]));
    on(/FROM users WHERE id = \$1/, [
      { ...REFERRER, stripe_customer_id: null },
    ]);
    const stripe = fakeStripe();
    await runPayoutPass(stripe as unknown as Stripe);
    expect(stripe.customers.create).toHaveBeenCalledWith(
      { email: "a@example.com", name: "A", metadata: { userId: "1" } },
      { idempotencyKey: "referral-customer-1-none" },
    );
    const saved = db.calls.find((c) =>
      /UPDATE users SET stripe_customer_id/.test(c.sql),
    );
    expect(saved?.params).toEqual(["cus_new", 1]);
    expect(stripe.customers.createBalanceTransaction.mock.calls[0][0]).toBe(
      "cus_new",
    );
  });

  it("replaces a customer Stripe no longer has", async () => {
    on(/state = 'pending_payout'/, queue([DUE_ROW]));
    const stripe = fakeStripe({ customerMissing: true });
    await runPayoutPass(stripe as unknown as Stripe);
    expect(stripe.customers.create).toHaveBeenCalledTimes(1);
  });

  it("holds the row when the referrer is disabled, and pays nothing", async () => {
    on(/state = 'pending_payout'/, queue([DUE_ROW]));
    on(/FROM users WHERE id = \$1/, [{ ...REFERRER, disabled_at: new Date() }]);
    const stripe = fakeStripe();
    const stats = await runPayoutPass(stripe as unknown as Stripe);
    expect(stats.held).toBe(1);
    expect(ledger.setHold).toHaveBeenCalledWith(
      expect.anything(),
      7,
      true,
      "referrer_disabled",
      { kind: "system" },
    );
    expect(stripe.customers.createBalanceTransaction).not.toHaveBeenCalled();
  });

  it("rejects the row when the referrer is gone", async () => {
    on(
      /state = 'pending_payout'/,
      queue([{ ...DUE_ROW, referrer_user_id: null }]),
    );
    await runPayoutPass(fakeStripe() as unknown as Stripe);
    expect(moves()).toEqual(["pending_payout>rejected:referrer_deleted"]);
  });

  it("rejects the thirteenth reward in a year as cap_reached", async () => {
    on(/state = 'pending_payout'/, queue([DUE_ROW]));
    on(/AS year_count/, [{ year_count: 12, lifetime_cents: 3_000 }]);
    const stripe = fakeStripe();
    const stats = await runPayoutPass(stripe as unknown as Stripe);
    expect(stats.rejected).toBe(1);
    expect(moves()).toEqual(["pending_payout>rejected:cap_reached"]);
    expect(stripe.customers.createBalanceTransaction).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "referral.rejected",
        metadata: { referralId: 7, reason: "cap_reached" },
      }),
    );
  });

  it("rejects a reward that would pass the $240 lifetime cap, and pays one that reaches it", async () => {
    on(/state = 'pending_payout'/, queue([DUE_ROW], [{ ...DUE_ROW, id: 8 }]));
    on(
      /AS year_count/,
      queue(
        [{ year_count: 3, lifetime_cents: 23_800 }],
        [{ year_count: 3, lifetime_cents: 23_750 }],
      ),
    );
    await runPayoutPass(fakeStripe() as unknown as Stripe);
    expect(moves()).toEqual([
      "pending_payout>rejected:cap_reached",
      "pending_payout>paid",
    ]);
  });

  it("stops at the batch size", async () => {
    let next = 100;
    on(/state = 'pending_payout'/, () => [{ ...DUE_ROW, id: next++ }]);
    const stats = await runPayoutPass(fakeStripe() as unknown as Stripe);
    expect(stats.paid).toBe(PAYOUT_BATCH);
  });

  it("rolls back a row that fails and moves on to the next", async () => {
    on(/state = 'pending_payout'/, queue([DUE_ROW], [{ ...DUE_ROW, id: 8 }]));
    const stripe = fakeStripe();
    stripe.customers.createBalanceTransaction.mockRejectedValueOnce(
      new Error("stripe down"),
    );
    const stats = await runPayoutPass(stripe as unknown as Stripe);
    expect(stats).toMatchObject({ paid: 1, failed: 1 });
    expect(db.calls.map((c) => c.sql)).toContain("ROLLBACK");
    expect(logError).toHaveBeenCalledWith(
      "referrals",
      "a referral payout failed",
      expect.any(Error),
      { referralId: 7 },
    );
    // The failed row is not claimed again in the same pass.
    const claims = db.calls.filter((c) =>
      /state = 'pending_payout'/.test(c.sql),
    );
    expect(claims.at(-1)?.params).toEqual([[7, 8]]);
  });
});

describe("runExpiryPass", () => {
  const PAID_ROW = {
    id: 7,
    referrer_user_id: 1,
    remaining: 250,
    stripe_customer_id: "cus_a",
    paid_at: new Date("2025-11-01T00:00:00Z"),
  };

  it("removes unspent credit when no subscription invoice came since payout", async () => {
    on(/r.credit_expires_at <= now\(\)/, queue([PAID_ROW]));
    const stripe = fakeStripe({ balance: -900 });
    const stats = await runExpiryPass(stripe as unknown as Stripe);
    expect(stats.expired).toBe(1);
    expect(stripe.customers.createBalanceTransaction).toHaveBeenCalledWith(
      "cus_a",
      expect.objectContaining({
        amount: 250,
        metadata: { referral_id: "7", referral_action: "expire" },
      }),
      { idempotencyKey: "referral-expire-7" },
    );
    const event = db.calls.find((c) =>
      /INSERT INTO referral_events/.test(c.sql),
    );
    expect(event?.params).toEqual([7, 250]);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "referral.credit_expired",
        metadata: { referralId: 7, amountCents: 250 },
      }),
    );
  });

  it("takes no more than is left on the balance", async () => {
    on(/r.credit_expires_at <= now\(\)/, queue([PAID_ROW]));
    const stripe = fakeStripe({ balance: -100 });
    await runExpiryPass(stripe as unknown as Stripe);
    expect(
      stripe.customers.createBalanceTransaction.mock.calls[0][1],
    ).toMatchObject({ amount: 100 });
  });

  it("writes the event but no Stripe movement when the credit was spent", async () => {
    on(/r.credit_expires_at <= now\(\)/, queue([PAID_ROW]));
    const stripe = fakeStripe({ balance: 0 });
    await runExpiryPass(stripe as unknown as Stripe);
    expect(stripe.customers.createBalanceTransaction).not.toHaveBeenCalled();
    const event = db.calls.find((c) =>
      /INSERT INTO referral_events/.test(c.sql),
    );
    expect(event?.params).toEqual([7, 0]);
  });

  it("keeps the credit when a subscription invoice came since payout", async () => {
    on(/r.credit_expires_at <= now\(\)/, queue([PAID_ROW]));
    const stripe = fakeStripe({
      balance: -900,
      invoices: [
        {
          id: "in_draft",
          status: "draft",
          parent: { subscription_details: { subscription: "sub_1" } },
        },
        {
          id: "in_2",
          status: "paid",
          parent: { subscription_details: { subscription: "sub_1" } },
        },
      ],
    });
    const stats = await runExpiryPass(stripe as unknown as Stripe);
    expect(stats.expired).toBe(0);
    expect(stripe.customers.createBalanceTransaction).not.toHaveBeenCalled();
    expect(
      db.calls.some((c) => /SET credit_expires_at = NULL/.test(c.sql)),
    ).toBe(true);
    expect(stripe.invoices.list).toHaveBeenCalledWith({
      customer: "cus_a",
      created: { gte: Math.floor(PAID_ROW.paid_at.getTime() / 1000) },
      limit: 100,
    });
  });

  it("does not count a one-off invoice as a subscription invoice", async () => {
    on(/r.credit_expires_at <= now\(\)/, queue([PAID_ROW]));
    const stripe = fakeStripe({
      balance: -900,
      invoices: [
        { id: "in_once", status: "paid", parent: null, lines: { data: [] } },
      ],
    });
    expect((await runExpiryPass(stripe as unknown as Stripe)).expired).toBe(1);
  });

  it("leaves a row another pass expired while this one waited for the lock", async () => {
    on(/r.credit_expires_at <= now\(\)/, queue([PAID_ROW]));
    on(/WHERE referral_id = \$1 AND reason = 'credit_expired'/, [
      { "?column?": 1 },
    ]);
    const stripe = fakeStripe({ balance: -900 });
    await runExpiryPass(stripe as unknown as Stripe);
    expect(stripe.customers.createBalanceTransaction).not.toHaveBeenCalled();
    expect(
      db.calls.some((c) => /INSERT INTO referral_events/.test(c.sql)),
    ).toBe(false);
  });
});

describe("reverseReferralForCharge", () => {
  const event = { id: "evt_refund" } as Stripe.Event;
  const found = [{ id: 7, referrer_user_id: 1 }];

  function lockedAs(row: Record<string, unknown>) {
    on(/FROM referrals WHERE id = \$1 FOR UPDATE/, [
      {
        remaining: 250,
        stripe_customer_id: "cus_a",
        referrer_user_id: 1,
        ...row,
      },
    ]);
  }

  it("does nothing for a charge that paid no referral", async () => {
    const stripe = fakeStripe();
    await reverseReferralForCharge(stripe as unknown as Stripe, event, {
      chargeId: "ch_x",
      invoiceId: null,
      reason: "refunded",
    });
    expect(ledger.transition).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("does nothing without a charge or invoice id", async () => {
    await reverseReferralForCharge(fakeStripe() as unknown as Stripe, event, {
      chargeId: null,
      invoiceId: null,
      reason: "refunded",
    });
    expect(db.calls).toEqual([]);
  });

  it("reverses a reward before payout without touching Stripe", async () => {
    on(/WHERE \(\$1::text IS NOT NULL AND first_charge_id = \$1\)/, found);
    lockedAs({ state: "pending_payout" });
    const stripe = fakeStripe({ balance: -250 });
    await reverseReferralForCharge(stripe as unknown as Stripe, event, {
      chargeId: "ch_1",
      invoiceId: null,
      reason: "refunded",
    });
    expect(moves()).toEqual(["pending_payout>reversed:refunded"]);
    expect(ledger.transition.mock.calls[0][2]).toMatchObject({
      stripeEventId: "evt_refund",
    });
    expect(stripe.customers.createBalanceTransaction).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "referral.reversed",
        metadata: {
          referralId: 7,
          reason: "refunded",
          clawbackCents: 0,
          stripeEventId: "evt_refund",
        },
      }),
    );
  });

  it("claws back a paid reward after a partial refund, keyed to the referral", async () => {
    on(/WHERE \(\$1::text IS NOT NULL AND first_charge_id = \$1\)/, found);
    lockedAs({ state: "paid" });
    const stripe = fakeStripe({ balance: -900 });
    await reverseReferralForCharge(stripe as unknown as Stripe, event, {
      chargeId: "ch_1",
      invoiceId: null,
      reason: "refunded",
    });
    expect(stripe.customers.createBalanceTransaction).toHaveBeenCalledWith(
      "cus_a",
      expect.objectContaining({
        amount: 250,
        metadata: { referral_id: "7", referral_action: "clawback" },
      }),
      { idempotencyKey: "referral-clawback-7" },
    );
    expect(moves()).toEqual(["paid>reversed:refunded"]);
    expect(ledger.transition.mock.calls[0][2]).toMatchObject({
      amountCents: 250,
    });
    const stored = db.calls.find((c) =>
      /clawback_cents = clawback_cents/.test(c.sql),
    );
    expect(stored?.params).toEqual([7, 250]);
    expect(
      stripe.customers.createBalanceTransaction.mock.calls[0][1],
    ).toMatchObject({ description: "VulnRadar referral credit reversed" });
  });

  it("locks the row before the referrer, the order the payout and expiry use", async () => {
    on(/WHERE \(\$1::text IS NOT NULL AND first_charge_id = \$1\)/, found);
    lockedAs({ state: "paid" });
    await reverseReferralForCharge(
      fakeStripe({ balance: -900 }) as unknown as Stripe,
      event,
      { chargeId: "ch_1", invoiceId: null, reason: "refunded" },
    );
    const sqls = db.calls.map((c) => c.sql);
    const rowLock = sqls.findIndex((q) =>
      /FROM referrals WHERE id = \$1 FOR UPDATE/.test(q),
    );
    const referrerLock = sqls.findIndex((q) => /pg_advisory_xact_lock/.test(q));
    expect(rowLock).toBeGreaterThanOrEqual(0);
    expect(referrerLock).toBeGreaterThan(rowLock);
  });

  it("stops the claw-back at what is left on the balance", async () => {
    on(/WHERE \(\$1::text IS NOT NULL AND first_charge_id = \$1\)/, found);
    lockedAs({ state: "paid", remaining: 250 });
    const stripe = fakeStripe({ balance: -60 });
    await reverseReferralForCharge(stripe as unknown as Stripe, event, {
      chargeId: "ch_1",
      invoiceId: null,
      reason: "disputed",
    });
    expect(
      stripe.customers.createBalanceTransaction.mock.calls[0][1],
    ).toMatchObject({ amount: 60 });
    expect(moves()).toEqual(["paid>reversed:disputed"]);
  });

  it("never creates a debt: a spent credit is reversed with no Stripe movement", async () => {
    on(/WHERE \(\$1::text IS NOT NULL AND first_charge_id = \$1\)/, found);
    lockedAs({ state: "paid" });
    const stripe = fakeStripe({ balance: 500 });
    await reverseReferralForCharge(stripe as unknown as Stripe, event, {
      chargeId: "ch_1",
      invoiceId: null,
      reason: "refunded",
    });
    expect(stripe.customers.createBalanceTransaction).not.toHaveBeenCalled();
    expect(moves()).toEqual(["paid>reversed:refunded"]);
  });

  it("claws back once: a claw-back Stripe already has is not made again", async () => {
    on(/WHERE \(\$1::text IS NOT NULL AND first_charge_id = \$1\)/, found);
    lockedAs({ state: "paid" });
    const stripe = fakeStripe({
      balance: -900,
      txns: [
        {
          id: "cbtxn_c",
          amount: 180,
          metadata: { referral_id: "7", referral_action: "clawback" },
        },
      ],
    });
    await reverseReferralForCharge(stripe as unknown as Stripe, event, {
      chargeId: "ch_1",
      invoiceId: null,
      reason: "refunded",
    });
    expect(stripe.customers.createBalanceTransaction).not.toHaveBeenCalled();
    // What Stripe holds is what was clawed back, not what this retry planned.
    const stored = db.calls.find((c) =>
      /clawback_cents = clawback_cents/.test(c.sql),
    );
    expect(stored?.params).toEqual([7, 180]);
  });

  it("changes nothing when the row is already reversed or rejected", async () => {
    on(/WHERE \(\$1::text IS NOT NULL AND first_charge_id = \$1\)/, found);
    lockedAs({ state: "reversed" });
    await reverseReferralForCharge(fakeStripe() as unknown as Stripe, event, {
      chargeId: "ch_1",
      invoiceId: null,
      reason: "refunded",
    });
    expect(ledger.transition).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("moves no money when the ledger already holds this Stripe event", async () => {
    on(/WHERE \(\$1::text IS NOT NULL AND first_charge_id = \$1\)/, found);
    lockedAs({ state: "paid" });
    ledger.transition.mockResolvedValueOnce("duplicate");
    const stripe = fakeStripe({ balance: -900 });
    await reverseReferralForCharge(stripe as unknown as Stripe, event, {
      chargeId: "ch_1",
      invoiceId: null,
      reason: "refunded",
    });
    expect(stripe.customers.createBalanceTransaction).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });
});
