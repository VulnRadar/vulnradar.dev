import { describe, it, expect } from "vitest";
import {
  FEATURE_MIN_PLAN,
  LEGACY_PLAN_IDS,
  PLANS,
  PRODUCTS,
  getApiLimitForPlan,
  getFreePlan,
  getPaidPlans,
  getPlanById,
  getPlanFromProductId,
  isPaidPlan,
  normalizePlanId,
} from "@/lib/billing/catalog";

/**
 * The billing catalog against the owner's pricing spec (2026-12-20). Every
 * number in the spec's limits table is pinned here, so a change to a plan is a
 * change to this file too, made on purpose.
 */

const SPEC = {
  // Free / Pro / Team / Business
  price: [0, 900, 2900, 7900],
  dailyScans: [20, 200, 750, 2_000],
  concurrentScans: [1, 3, 5, 10],
  crawlPages: [25, 100, 250, 500],
  bulkScanUrls: [5, 25, 100, 250],
  scheduledScans: [2, 10, 30, 100],
  // weekly / daily / every 6 hours / hourly
  scheduleMinIntervalHours: [168, 24, 6, 1],
  verifiedDomains: [3, 10, 50, 200],
  apiRequestsPerDay: [100, 5_000, 20_000, 50_000],
  webhooks: [1, 5, 25, 100],
  teamMembers: [1, 1, 10, 50],
  browserbaseMinutesPerMonth: [10, 60, 300, 1_000],
  // 6 months / 2 years / 3 years / 7 years
  historyRetentionDays: [183, 730, 1_095, 2_555],
} as const;

describe("PLANS", () => {
  it("is the four plans of the spec, in order, with no Core or Supporter names", () => {
    expect(PLANS.map((p) => p.id)).toEqual(["free", "pro", "team", "business"]);
    expect(PLANS.map((p) => p.name)).toEqual([
      "Free",
      "Pro",
      "Team",
      "Business",
    ]);
    for (const plan of PLANS) {
      expect(JSON.stringify(plan)).not.toMatch(/supporter|\bcore\b|elite/i);
    }
  });

  it("charges the spec's monthly prices", () => {
    expect(PLANS.map((p) => p.priceInCents)).toEqual(SPEC.price);
  });

  for (const [field, values] of Object.entries(SPEC)) {
    if (field === "price") continue;
    it(`pins ${field} to the spec table`, () => {
      expect(
        PLANS.map((p) => p.limits[field as keyof (typeof PLANS)[0]["limits"]]),
      ).toEqual(values);
    });
  }

  it("has no unlimited (-1) limit on any plan", () => {
    for (const plan of PLANS) {
      for (const [field, value] of Object.entries(plan.limits)) {
        expect(value, `${plan.id}.${field}`).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it("gives Free and Pro no teams, so a seat of 1 is just the account", () => {
    expect(getPlanById("free")!.limits.teams).toBe(0);
    expect(getPlanById("pro")!.limits.teams).toBe(0);
    expect(getPlanById("team")!.limits.teams).toBeGreaterThan(0);
  });

  it("names Monitored sites in every plan's feature list", () => {
    for (const plan of PLANS) {
      expect(plan.features.join(" ")).toMatch(/monitored sites/i);
    }
  });

  it("does not sell a feature that is not built", () => {
    const sold = PLANS.flatMap((p) => p.features).join("\n");
    for (const missing of [
      /\bSSO\b/,
      /audit log/i,
      /Jira/,
      /Linear/,
      /PagerDuty/,
      /white.?label/i,
      /Vanta|Drata/,
      /invoice/i,
      /custom (report )?domain/i,
      /client report/i,
      /shared triage/i,
      /retention control/i,
      /business day/i,
    ]) {
      expect(sold).not.toMatch(missing);
    }
  });
});

describe("PRODUCTS", () => {
  it("has a monthly and a yearly product per paid plan, yearly 20% off", () => {
    expect(PRODUCTS.map((p) => p.id)).toEqual([
      "pro_monthly",
      "pro_yearly",
      "team_monthly",
      "team_yearly",
      "business_monthly",
      "business_yearly",
    ]);
    for (const plan of getPaidPlans()) {
      const yearly = PRODUCTS.find((p) => p.id === `${plan.id}_yearly`)!;
      expect(yearly.priceInCents).toBe(
        Math.round(plan.priceInCents * 12 * 0.8),
      );
      expect(yearly.interval).toBe("year");
    }
  });
});

describe("pre-4.0 plan ids", () => {
  it("map Core and Pro Supporter to Pro and Elite to Team", () => {
    expect(LEGACY_PLAN_IDS).toEqual({
      core_supporter: "pro",
      pro_supporter: "pro",
      elite_supporter: "team",
    });
    expect(normalizePlanId("elite_supporter")).toBe("team");
    expect(normalizePlanId("business")).toBe("business");
    expect(normalizePlanId("nonsense")).toBe("nonsense");
  });

  it("resolve through getPlanById, so a stale row still reads as a plan", () => {
    expect(getPlanById("core_supporter")?.id).toBe("pro");
    expect(getPlanById("elite_supporter")?.id).toBe("team");
    expect(getPlanById("nonsense")).toBeUndefined();
  });

  it("resolve from a Stripe catalog id still billing (the cancelling test subscription)", () => {
    expect(getPlanFromProductId("core_supporter_monthly")).toBe("pro");
    expect(getPlanFromProductId("pro_supporter_yearly")).toBe("pro");
    expect(getPlanFromProductId("elite_supporter_monthly")).toBe("team");
    expect(getPlanFromProductId("team_yearly")).toBe("team");
    expect(getPlanFromProductId("business_monthly")).toBe("business");
    expect(getPlanFromProductId("pro")).toBe("pro");
    expect(getPlanFromProductId("free")).toBe("free");
    expect(getPlanFromProductId("")).toBe("free");
    expect(getPlanFromProductId("unknown_monthly")).toBe("free");
  });
});

describe("lookups", () => {
  it("free plan, paid plans, API limit fallback", () => {
    expect(getFreePlan().id).toBe("free");
    expect(isPaidPlan("free")).toBe(false);
    expect(isPaidPlan("team")).toBe(true);
    expect(getPaidPlans().map((p) => p.id)).toEqual([
      "pro",
      "team",
      "business",
    ]);
    expect(getApiLimitForPlan("business")).toBe(50_000);
    expect(getApiLimitForPlan("nonsense")).toBe(100);
  });

  it("gates every feature at a real plan", () => {
    for (const plan of Object.values(FEATURE_MIN_PLAN)) {
      expect(isPaidPlan(plan)).toBe(true);
    }
  });

  it("keeps the compliance report and share expiry free on every plan", () => {
    expect(FEATURE_MIN_PLAN).not.toHaveProperty("compliance_reports");
    expect(FEATURE_MIN_PLAN).not.toHaveProperty("share_expiry");
  });
});
