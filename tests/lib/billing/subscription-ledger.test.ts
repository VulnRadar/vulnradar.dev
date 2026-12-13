import { describe, it, expect, beforeEach, vi } from "vitest";

const mockClientQuery = vi.fn();
const mockRelease = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: {
    connect: async () => ({
      query: (...args: unknown[]) => mockClientQuery(...args),
      release: () => mockRelease(),
    }),
  },
}));

const mockUpsertTodaySnapshot = vi.fn(async () => true);
vi.mock("@/lib/billing/mrr", () => ({
  upsertTodaySnapshot: () => mockUpsertTodaySnapshot(),
}));

const mockLogError = vi.fn();
vi.mock("@/lib/logging/log", () => ({
  logError: (...args: unknown[]) => mockLogError(...args),
}));

const {
  cancellationReason,
  recordSubscriptionMovement,
  subscriptionMovementKind,
} = await import("@/lib/billing/subscription-ledger");

/**
 * The lock, the read of the last row and the insert are Postgres behaviour,
 * proven in tests/integration/stripe-webhook-ledger.test.ts. This covers the
 * decisions: which row an event writes, the delta it carries, and that a
 * failure never reaches the webhook.
 */

const zero = { plan: null, billingInterval: null, mrrCents: 0 };
const core = {
  plan: "core_supporter",
  billingInterval: "month",
  mrrCents: 500,
};
const elite = {
  plan: "elite_supporter",
  billingInterval: "month",
  mrrCents: 2000,
};

describe("subscriptionMovementKind", () => {
  it.each([
    ["a first payment", zero, core, false, "subscription_started"],
    ["an upgrade", core, elite, false, "subscription_changed"],
    ["a downgrade", elite, core, false, "subscription_changed"],
    [
      "a move to yearly at the same monthly figure",
      core,
      { ...core, billingInterval: "year" },
      false,
      "subscription_changed",
    ],
    ["a renewal", core, core, false, null],
    [
      "a price change Stripe bills",
      core,
      { ...core, mrrCents: 450 },
      false,
      "subscription_changed",
    ],
    [
      "the first stamp of a catalog estimate",
      { ...core, estimated: true },
      { ...core, mrrCents: 450 },
      false,
      null,
    ],
    ["a deletion", core, zero, true, "subscription_canceled"],
    ["going unpaid", core, zero, false, "subscription_canceled"],
    ["a second cancellation event", zero, zero, true, null],
    ["an incomplete checkout", zero, zero, false, null],
  ] as const)("%s", (_label, before, after, ended, kind) => {
    expect(subscriptionMovementKind(before, after, ended)).toBe(kind);
  });
});

describe("cancellationReason", () => {
  const ours = "Renewal payment failed twice";

  it.each([
    [{ reason: "cancellation_requested", comment: ours }, "non_payment"],
    [{ reason: "payment_failed" }, "non_payment"],
    [{ reason: "payment_disputed" }, "dispute"],
    [{ reason: "cancellation_requested" }, "customer"],
    [{ reason: null }, "unknown"],
    [null, "unknown"],
  ])("%j is %s", (details, reason) => {
    expect(cancellationReason(details, ours)).toBe(reason);
  });
});

describe("recordSubscriptionMovement", () => {
  const movement = {
    stripeEventId: "evt_1",
    occurredAt: new Date("2026-12-01T00:00:00Z"),
    userId: 7,
    customerId: "cus_1",
    subscriptionId: "sub_1",
    after: elite,
    fallbackBefore: zero,
  };

  function lastRow(row: Record<string, unknown> | null) {
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("SELECT plan, billing_interval, mrr_cents")) {
        return { rows: row ? [row] : [] };
      }
      if (sql.includes("INSERT INTO billing_events")) return { rowCount: 1 };
      return { rows: [] };
    });
  }

  function insertParams() {
    const insert = mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO billing_events"),
    );
    return insert?.[1] as unknown[] | undefined;
  }

  beforeEach(() => {
    mockClientQuery.mockReset();
    mockRelease.mockReset();
    mockUpsertTodaySnapshot.mockClear();
    mockLogError.mockReset();
  });

  it("starts from the fallback when the ledger has nothing for the subscription, under a lock on it", async () => {
    lastRow(null);

    await expect(recordSubscriptionMovement(movement)).resolves.toBe(true);

    const statements = mockClientQuery.mock.calls.map(([sql]) => String(sql));
    expect(statements[0]).toBe("BEGIN");
    expect(statements[1]).toContain("pg_advisory_xact_lock");
    expect(mockClientQuery.mock.calls[1][1]).toEqual([
      "billing-subscription:sub_1",
    ]);
    expect(statements.at(-1)).toBe("COMMIT");
    expect(insertParams()).toEqual([
      "evt_1",
      movement.occurredAt,
      "subscription_started",
      7,
      "cus_1",
      "sub_1",
      "elite_supporter",
      "month",
      2000,
      2000,
      null,
    ]);
    expect(mockRelease).toHaveBeenCalledTimes(1);
    expect(mockUpsertTodaySnapshot).toHaveBeenCalledTimes(1);
  });

  it("measures the change against the subscription's last row, not the fallback", async () => {
    lastRow({
      plan: "core_supporter",
      billing_interval: "month",
      mrr_cents: 500,
    });

    await recordSubscriptionMovement({ ...movement, fallbackBefore: elite });

    expect(insertParams()?.slice(2, 3)).toEqual(["subscription_changed"]);
    expect(insertParams()?.slice(8)).toEqual([2000, 1500, null]);
  });

  it("records a cancellation under the plan that ended, at zero, with its reason", async () => {
    lastRow({
      plan: "core_supporter",
      billing_interval: "year",
      mrr_cents: 400,
    });

    await recordSubscriptionMovement({
      ...movement,
      after: zero,
      ended: true,
      reason: "customer",
    });

    expect(insertParams()?.slice(2)).toEqual([
      "subscription_canceled",
      7,
      "cus_1",
      "sub_1",
      "core_supporter",
      "year",
      0,
      -400,
      "customer",
    ]);
  });

  it("writes no row for a cancellation already recorded, and still refreshes the snapshot", async () => {
    lastRow({
      plan: "core_supporter",
      billing_interval: "month",
      mrr_cents: 0,
    });

    await expect(
      recordSubscriptionMovement({ ...movement, after: zero, ended: true }),
    ).resolves.toBe(false);

    expect(insertParams()).toBeUndefined();
    expect(mockClientQuery.mock.calls.at(-1)?.[0]).toBe("COMMIT");
    expect(mockUpsertTodaySnapshot).toHaveBeenCalledTimes(1);
  });

  it("rolls back, logs and answers false instead of throwing into the webhook", async () => {
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT")) throw new Error("connection reset");
      return { rows: [] };
    });

    await expect(recordSubscriptionMovement(movement)).resolves.toBe(false);

    const statements = mockClientQuery.mock.calls.map(([sql]) => String(sql));
    expect(statements).toContain("ROLLBACK");
    expect(statements).not.toContain("COMMIT");
    expect(mockRelease).toHaveBeenCalledTimes(1);
    expect(mockLogError).toHaveBeenCalledTimes(1);
    expect(mockUpsertTodaySnapshot).not.toHaveBeenCalled();
  });
});
