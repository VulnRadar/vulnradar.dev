import { describe, it, expect, beforeEach, vi } from "vitest";
import fixture from "@/tests/fixtures/billing/revenue-users.json";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const { computeMrr, upsertTodaySnapshot } = await import("@/lib/billing/mrr");

/**
 * F1 from the revenue research. What the SQL reads and the snapshot upsert do
 * against a real database is in tests/integration/billing-ledger.test.ts.
 */
describe("computeMrr", () => {
  it("prices the F1 accounts by Stripe's definition, trials and staff left out", () => {
    const result = computeMrr(fixture.users);
    const { byPlan, ...totals } = fixture.expected;
    expect(result).toMatchObject(totals);
    expect(result.byPlan).toEqual(byPlan);
  });

  it("uses the stamped amount over the catalog (F1b, a grandfathered price)", () => {
    const users = fixture.users.map((u) =>
      u.key === fixture.variantF1b.stamp.key
        ? {
            ...u,
            subscription_amount_cents:
              fixture.variantF1b.stamp.subscription_amount_cents,
          }
        : u,
    );
    expect(computeMrr(users)).toMatchObject(fixture.variantF1b.expected);
  });

  it("normalises a stamped yearly amount to a month", () => {
    expect(
      computeMrr([
        {
          plan: "pro_supporter",
          subscription_status: "active",
          billing_interval: "year",
          subscription_amount_cents: 9000,
        },
      ]).mrrCents,
    ).toBe(750);
  });

  it("answers zeros for no subscribers instead of dividing by zero", () => {
    expect(computeMrr([])).toMatchObject({ mrrCents: 0, arpaCents: 0 });
  });
});

describe("upsertTodaySnapshot", () => {
  beforeEach(() => {
    mockQuery.mockReset();
  });

  it("writes today's row from the live subscriptions", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: fixture.users.slice(0, 2) })
      .mockResolvedValueOnce({ rowCount: 1 });

    await expect(upsertTodaySnapshot()).resolves.toBe(true);
    const [sql, params] = mockQuery.mock.calls[1];
    expect(String(sql)).toContain("ON CONFLICT (snapshot_date) DO UPDATE");
    expect(params.slice(0, 2)).toEqual([1000, 2]);
  });

  it("never throws when the read fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockQuery.mockRejectedValueOnce(new Error("connection reset"));
    await expect(upsertTodaySnapshot()).resolves.toBe(false);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });
});
