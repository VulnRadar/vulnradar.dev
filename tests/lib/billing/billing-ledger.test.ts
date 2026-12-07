import { describe, it, expect, beforeEach, vi } from "vitest";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const { recordBillingEvent, recordMrrSnapshot } =
  await import("@/lib/billing/billing-ledger");
const { BILLING_EVENTS_SQL } =
  await import("@/lib/database/schema/05-billing-ledger.mjs");

/**
 * The unique keys, the backfill and what an account deletion leaves behind are
 * Postgres behaviour and are proven in tests/integration/billing-ledger.test.ts.
 * This covers the part that matters to the Stripe webhook: a ledger write can
 * never throw into it.
 */
describe("recordBillingEvent", () => {
  beforeEach(() => {
    mockQuery.mockReset();
  });

  const event = {
    stripeEventId: "evt_1",
    occurredAt: new Date("2026-10-28T10:00:00Z"),
    kind: "payment_failed" as const,
    userId: 7,
    amountCents: 1000,
    currency: "usd",
    attemptCount: 1,
    detail: { declineCode: "insufficient_funds" },
  };

  it("reports a written row as true and a duplicate as false", async () => {
    mockQuery.mockResolvedValueOnce({ rowCount: 1 });
    await expect(recordBillingEvent(event)).resolves.toBe(true);
    mockQuery.mockResolvedValueOnce({ rowCount: 0 });
    await expect(recordBillingEvent(event)).resolves.toBe(false);

    const [sql, params] = mockQuery.mock.calls[0];
    expect(String(sql)).toContain("ON CONFLICT DO NOTHING");
    expect(params[0]).toBe("evt_1");
    expect(params[18]).toBe('{"declineCode":"insufficient_funds"}');
  });

  it("swallows a failed write and says so with false", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mockQuery.mockRejectedValueOnce(new Error("relation does not exist"));
    await expect(recordBillingEvent(event)).resolves.toBe(false);
    expect(log).toHaveBeenCalled();
  });
});

describe("recordMrrSnapshot", () => {
  it("swallows a failed write", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockQuery.mockRejectedValueOnce(new Error("boom"));
    await expect(
      recordMrrSnapshot({
        mrrCents: 0,
        subscribers: 0,
        pastDue: 0,
        canceling: 0,
        atRiskCents: 0,
        leavingCents: 0,
        byPlan: {},
      }),
    ).resolves.toBe(false);
  });
});

describe("billing_events DDL", () => {
  it("has no column that could hold a name, an email or a raw Stripe payload", () => {
    // The row outlives the account (owner decision D5), and it is only
    // anonymous while nothing like this is in it.
    expect(BILLING_EVENTS_SQL).not.toMatch(
      /\b(email|name|payload|raw|card|last4|brand|message)\b/i,
    );
    expect(BILLING_EVENTS_SQL).toMatch(
      /user_id INTEGER REFERENCES users\(id\) ON DELETE SET NULL/,
    );
  });
});
