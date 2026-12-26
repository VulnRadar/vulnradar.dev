import { createTranslator } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import {
  PAYMENT_STATUS_TONE,
  accountHref,
  accountLabel,
  axisLabel,
  barPercent,
  cashChartData,
  cashTrendSummary,
  dunningHeadline,
  formatCount,
  formatMoney,
  formatSignedMoney,
  mrrChartData,
  mrrTrendSummary,
  movementLabel,
  nextRetryLabel,
  planName,
  renewalLabel,
  stripeDashboardUrl,
  type RevenueT,
} from "@/components/admin/features/revenue/revenue-format";
import { PLAN_MIX_COLUMNS } from "@/components/admin/features/revenue/plan-mix-panel";
import { STRIPE_SETUP_URLS } from "@/components/admin/features/revenue/stripe-setup-panel";
import { TREND_MODES } from "@/components/admin/features/revenue/trend-panel";

const t = createTranslator({
  locale: "en",
  messages: CATALOG.en,
  namespace: "adminContent.revenue",
} as Parameters<typeof createTranslator>[0]) as unknown as RevenueT;

afterEach(() => {
  vi.useRealTimers();
});

describe("formatMoney", () => {
  it.each([
    [0, "USD", "$0"],
    [500, "USD", "$5"],
    [886, "USD", "$8.86"],
    [6200, "usd", "$62"],
    [123456, "USD", "$1,234.56"],
    [-300, "USD", "-$3"],
    [2000, "EUR", "€20"],
  ])("%i cents in %s prints %s", (cents, currency, expected) => {
    expect(formatMoney(cents, currency)).toBe(expected);
  });

  it("falls back to the amount and the code for a currency Intl rejects", () => {
    expect(formatMoney(1250, "not-a-code")).toBe("12.50 NOT-A-CODE");
  });

  it("defaults to dollars", () => {
    expect(formatMoney(1000)).toBe("$10");
  });
});

describe("formatSignedMoney", () => {
  it.each([
    [300, "+$3"],
    [-300, "-$3"],
    [0, "$0"],
    [150, "+$1.50"],
  ])("%i cents prints %s", (cents, expected) => {
    expect(formatSignedMoney(cents)).toBe(expected);
  });

  it("never uses a dash glyph for the sign", () => {
    expect(formatSignedMoney(-100)).not.toMatch(/[–—−]/);
  });
});

describe("formatCount", () => {
  it("groups thousands the en-US way", () => {
    expect(formatCount(1234567)).toBe("1,234,567");
  });
});

describe("accountLabel and accountHref", () => {
  it("names a deleted account and does not link it", () => {
    const row = { userId: null, email: null, name: null };
    expect(accountLabel(t, row)).toBe("Deleted account");
    expect(accountHref(row)).toBeNull();
  });

  it("prefers the name, then the email, and links to the Users tab", () => {
    expect(accountLabel(t, { userId: 7, name: "Ada", email: "a@x.dev" })).toBe(
      "Ada",
    );
    expect(accountLabel(t, { userId: 7, name: null, email: "a@x.dev" })).toBe(
      "a@x.dev",
    );
    expect(accountHref({ userId: 7, name: "Ada", email: "a@x.dev" })).toBe(
      "/admin?tab=users&user=7",
    );
  });

  it("keeps a stable label for a live account with no name or email", () => {
    expect(accountLabel(t, { userId: 9, name: null, email: null })).toBe(
      "Unknown account",
    );
  });
});

describe("planName", () => {
  it("reads the catalog name and falls back to the stored id", () => {
    expect(planName(t, "team")).not.toBe("team");
    expect(planName(t, "mystery_plan")).toBe("mystery_plan");
    expect(planName(t, null)).toBe("No plan");
  });
});

describe("stripeDashboardUrl", () => {
  it.each([
    [
      "live",
      "customers",
      "cus_1",
      "https://dashboard.stripe.com/customers/cus_1",
    ],
    [
      "test",
      "invoices",
      "in_1",
      "https://dashboard.stripe.com/test/invoices/in_1",
    ],
    [
      "test",
      "payments",
      "ch_1",
      "https://dashboard.stripe.com/test/payments/ch_1",
    ],
  ] as const)("%s %s %s", (mode, kind, id, expected) => {
    expect(stripeDashboardUrl(mode, kind, id)).toBe(expected);
  });

  it("gives no link when the mode is unknown or the id is missing", () => {
    expect(stripeDashboardUrl("unknown", "customers", "cus_1")).toBeNull();
    expect(stripeDashboardUrl("live", "customers", null)).toBeNull();
    expect(stripeDashboardUrl("live", "customers", "")).toBeNull();
  });

  it("encodes an id that came from a webhook payload", () => {
    expect(stripeDashboardUrl("live", "invoices", "in/../x?y=1")).toBe(
      "https://dashboard.stripe.com/invoices/in%2F..%2Fx%3Fy%3D1",
    );
  });
});

describe("movementLabel", () => {
  const base = {
    startCents: 5000,
    newCents: 1500,
    expansionCents: 500,
    contractionCents: 300,
    churnCents: 500,
    endCents: 6200,
    unattributedCents: 0,
  };

  it("signs the gap between the two snapshots", () => {
    expect(movementLabel(t, base, "USD")).toBe("MRR +$12 vs 30 days ago");
    expect(movementLabel(t, { ...base, endCents: 4000 }, "USD")).toBe(
      "MRR -$10 vs 30 days ago",
    );
  });

  it("is null when there is no movement block yet", () => {
    expect(movementLabel(t, null, "USD")).toBeNull();
  });
});

describe("dunning copy", () => {
  it("reads the attempt number from the row and the limit from the policy", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-31T10:00:00Z"));
    expect(
      dunningHeadline(
        t,
        "en",
        { attemptCount: 1, lastFailedAt: "2026-10-28T10:00:00Z" },
        2,
      ),
    ).toBe("Attempt 1 of 2 failed 3d ago");
  });

  it("does not invent an attempt for a past-due account the ledger has no failure for", () => {
    expect(
      dunningHeadline(t, "en", { attemptCount: null, lastFailedAt: null }, 2),
    ).toBe("Past due, no failed renewal recorded");
  });

  it("says plainly when Stripe has no retry booked", () => {
    expect(nextRetryLabel(t, "en", null)).toBe("No retry scheduled");
    expect(nextRetryLabel(t, "en", "2026-10-31T12:00:00Z")).toBe(
      "Stripe retries Oct 31, 2026",
    );
  });

  it.each([
    [1, "first"],
    [2, "second"],
    [3, "third"],
    [9, "9th"],
  ])("the retry limit %i reads as %s", (attempts, word) => {
    expect(t("attention.nextFailureCancels", { attempts })).toBe(
      `A ${word} failure cancels this plan`,
    );
  });
});

describe("renewalLabel", () => {
  it("says ends for a cancelling subscription and renews otherwise", () => {
    expect(renewalLabel(t, "en", "2026-12-09T12:00:00Z", false)).toBe(
      "Renews Dec 9, 2026",
    );
    expect(renewalLabel(t, "en", "2026-12-09T12:00:00Z", true)).toBe(
      "Ends Dec 9, 2026",
    );
  });
});

describe("chart data", () => {
  it("turns cents into dollars and dates into axis labels in UTC", () => {
    expect(
      mrrChartData([
        { date: "2026-10-01", mrrCents: 5000 },
        { date: "2026-10-31", mrrCents: 6200 },
      ]),
    ).toEqual([
      { label: "Oct 1", mrr: 50 },
      { label: "Oct 31", mrr: 62 },
    ]);
    expect(
      cashChartData([
        { month: "2026-09-01", paidCents: 1000, refundedCents: 250 },
      ]),
    ).toEqual([{ label: "Sep", paid: 10, refunded: 2.5 }]);
  });

  it("leaves an unparseable date as it came", () => {
    expect(axisLabel("soon", "day")).toBe("soon");
  });

  it("summarises the series for the accessible name", () => {
    expect(mrrTrendSummary(t, "en", [], "USD")).toBe(
      "MRR chart has no trend yet.",
    );
    expect(
      mrrTrendSummary(
        t,
        "en",
        [
          { date: "2026-10-01", mrrCents: 5000 },
          { date: "2026-10-31", mrrCents: 6200 },
        ],
        "USD",
      ),
    ).toBe("MRR from $50 on Oct 1, 2026 to $62 on Oct 31, 2026.");
    expect(cashTrendSummary(t, [], "USD")).toBe(
      "Cash chart has no payments yet.",
    );
    expect(
      cashTrendSummary(
        t,
        [
          { month: "2026-09-01", paidCents: 1000, refundedCents: 0 },
          { month: "2026-10-01", paidCents: 500, refundedCents: 250 },
        ],
        "USD",
      ),
    ).toBe("Cash received over 2 months: $15 paid, $2.50 refunded.");
  });
});

describe("every stable id has a message", () => {
  const ids = [
    ...Object.keys(PAYMENT_STATUS_TONE).map((k) => `payments.status.${k}`),
    ...PLAN_MIX_COLUMNS.map((k) => `planMix.column.${k}`),
    ...TREND_MODES.flatMap((k) => [`trend.${k}`, `trend.caption.${k}`]),
    ...Object.keys(STRIPE_SETUP_URLS).flatMap((k) =>
      ["button", "title", "description", "failed"].map(
        (part) => `setup.${k}.${part}`,
      ),
    ),
  ];

  it.each(ids)("%s", (id) => {
    expect(t.has(id)).toBe(true);
  });
});

describe("barPercent", () => {
  it.each([
    [0, 100, 0],
    [100, 100, 100],
    [50, 100, 50],
    [1, 1000, 2],
    [10, 0, 0],
  ])("%i of %i is %i%%", (value, max, expected) => {
    expect(barPercent(value, max)).toBe(expected);
  });
});
