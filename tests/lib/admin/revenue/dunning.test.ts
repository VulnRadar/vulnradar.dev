import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));

const { toDunningAccount } = await import("@/lib/admin/revenue/dunning");

const row = (attempts: number | null) => ({
  user_id: 6,
  email: "u6@example.test",
  name: null,
  plan: "pro_supporter",
  stripe_customer_id: "cus_6",
  stripe_invoice_id: attempts == null ? null : "in_6",
  attempt_count: attempts,
  next_attempt_at:
    attempts == null ? null : new Date("2026-10-31T10:00:00.000Z"),
  amount_cents: attempts == null ? null : 1000,
  currency: attempts == null ? null : "usd",
  first_failed_at:
    attempts == null ? null : new Date("2026-10-28T10:00:00.000Z"),
  last_failed_at:
    attempts == null ? null : new Date("2026-10-28T10:00:00.000Z"),
});

describe("toDunningAccount (policy: cancel on the second failed attempt)", () => {
  it("marks attempt 1 as the one before the cancel", () => {
    expect(toDunningAccount(row(1))).toMatchObject({
      attemptCount: 1,
      cancelsOnNextFailure: true,
      pastLimit: false,
      nextAttemptAt: "2026-10-31T10:00:00.000Z",
      amountDueCents: 1000,
    });
  });

  it("marks a past-due account at attempt 2 or later as past the limit", () => {
    for (const attempts of [2, 5]) {
      expect(toDunningAccount(row(attempts))).toMatchObject({
        cancelsOnNextFailure: false,
        pastLimit: true,
      });
    }
  });

  it("claims neither when the ledger has no failed renewal for the account", () => {
    expect(toDunningAccount(row(null))).toMatchObject({
      attemptCount: null,
      lastFailedAt: null,
      cancelsOnNextFailure: false,
      pastLimit: false,
    });
  });
});
