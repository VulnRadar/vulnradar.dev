import { describe, it, expect } from "vitest";
import {
  monthlyNormalizedCents,
  recurringAmountCents,
  subscriptionBillingStamp,
} from "@/lib/billing/subscription-amount";

function item(
  unitAmount: number | null,
  opts: { quantity?: number; interval?: string; count?: number } = {},
) {
  return {
    quantity: opts.quantity ?? 1,
    current_period_end: 1_800_000_000,
    price: {
      unit_amount: unitAmount,
      recurring: {
        interval: opts.interval ?? "month",
        interval_count: opts.count ?? 1,
      },
    },
  };
}

describe("monthlyNormalizedCents", () => {
  it("normalises by interval and interval count", () => {
    expect(monthlyNormalizedCents(500, "month", 1)).toBe(500);
    expect(monthlyNormalizedCents(4800, "year", 1)).toBe(400);
    expect(monthlyNormalizedCents(1500, "month", 3)).toBe(500);
    expect(monthlyNormalizedCents(9600, "year", 2)).toBe(400);
    expect(monthlyNormalizedCents(1200, "week")).toBe(5200);
  });

  it("rounds half up", () => {
    // 1206 / 12 = 100.5
    expect(monthlyNormalizedCents(1206, "year")).toBe(101);
  });

  it("treats a missing or unknown interval as monthly, like the catalog", () => {
    expect(monthlyNormalizedCents(500, null)).toBe(500);
    expect(monthlyNormalizedCents(500, "fortnight")).toBe(500);
  });
});

describe("recurringAmountCents", () => {
  it("sums unit amount times quantity over the items", () => {
    expect(
      recurringAmountCents({
        items: { data: [item(500, { quantity: 2 }), item(1000)] },
      }),
    ).toBe(2000);
  });

  it("is null when any item has no unit amount, rather than a partial sum", () => {
    expect(
      recurringAmountCents({ items: { data: [item(500), item(null)] } }),
    ).toBeNull();
    expect(recurringAmountCents({ items: { data: [] } })).toBeNull();
    expect(recurringAmountCents({})).toBeNull();
  });
});

describe("subscriptionBillingStamp", () => {
  it("stores the amount per one interval, the period end and the cancel flag", () => {
    expect(
      subscriptionBillingStamp({
        items: { data: [item(1500, { count: 3 })] },
        cancel_at_period_end: true,
      }),
    ).toEqual({
      amountCents: 500,
      currentPeriodEnd: new Date(1_800_000_000 * 1000),
      cancelAtPeriodEnd: true,
    });
  });

  it("leaves what it cannot read as null and the flag false", () => {
    expect(subscriptionBillingStamp({})).toEqual({
      amountCents: null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
    });
  });
});
