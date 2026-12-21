import { describe, it, expect, beforeEach, vi } from "vitest";
import { SETTINGS_REGISTRY, type SettingKey } from "@/lib/config/registry";

/**
 * lib/billing/plan-limits.ts against the 4.0 plans and the promise that came
 * with them: nothing an account had is taken away before
 * BILLING_PLAN_CHANGES_EFFECTIVE_DATE. getUserPlan and the settings resolver
 * are faked; every setting not overridden reads its shipped default from the
 * real registry.
 */

const mockGetUserPlan = vi.fn();
vi.mock("@/lib/rate-limiting/daily-limits", () => ({
  getUserPlan: (...args: unknown[]) => mockGetUserPlan(...args),
}));

let overrides: Partial<Record<SettingKey, unknown>> = {};
const read = (key: SettingKey) =>
  key in overrides ? overrides[key] : SETTINGS_REGISTRY[key].default;
vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: async (key: SettingKey) => read(key),
  getSettings: async (keys: SettingKey[]) =>
    Object.fromEntries(keys.map((k) => [k, read(k)])),
}));

const {
  getAllPlanLimits,
  getPlanLimitsForPlan,
  planChangeNotice,
  planMeetsMinimum,
  userHasPlanFeature,
  userMeetsMinimumPlan,
  userMeetsScheduleFrequency,
  visibleHistoryDays,
  withinPlanLimit,
  planLimitMessage,
} = await import("@/lib/billing/plan-limits");

const BEFORE = { BILLING_PLAN_CHANGES_EFFECTIVE_DATE: "2999-01-01" };
const AFTER = { BILLING_PLAN_CHANGES_EFFECTIVE_DATE: "2000-01-01" };

beforeEach(() => {
  mockGetUserPlan.mockReset();
  overrides = { ...AFTER };
});

describe("planMeetsMinimum", () => {
  it("ranks free < pro < team < business", () => {
    expect(planMeetsMinimum("free", "pro")).toBe(false);
    expect(planMeetsMinimum("pro", "team")).toBe(false);
    expect(planMeetsMinimum("team", "business")).toBe(false);
    expect(planMeetsMinimum("business", "business")).toBe(true);
    expect(planMeetsMinimum("team", "pro")).toBe(true);
  });

  it("reads a pre-4.0 id as the plan that replaced it", () => {
    expect(planMeetsMinimum("core_supporter", "pro")).toBe(true);
    expect(planMeetsMinimum("elite_supporter", "team")).toBe(true);
    expect(planMeetsMinimum("elite_supporter", "business")).toBe(false);
  });

  it("an unrecognized plan id never meets any real minimum", () => {
    expect(planMeetsMinimum("some_stale_plan", "free")).toBe(false);
  });
});

describe("getPlanLimitsForPlan", () => {
  it("after the date, is exactly the plan's own limits", async () => {
    const all = await getAllPlanLimits();
    for (const plan of ["free", "pro", "team", "business"] as const) {
      expect(await getPlanLimitsForPlan(plan)).toEqual(all[plan]);
    }
  });

  it("before the date, never drops below what the plan's accounts had in 3.9", async () => {
    overrides = { ...BEFORE };
    const free = (await getPlanLimitsForPlan("free"))!;
    expect(free.dailyScans).toBe(25);
    expect(free.browserbaseMinutesPerMonth).toBe(30);
    expect(free.scheduledScans).toBe(3);
    expect(free.scheduleMinIntervalHours).toBe(24);
    expect(free.verifiedDomains).toBe(-1);
    expect(free.historyRetentionDays).toBe(-1);
    // A field that went up keeps the new value.
    expect(free.apiRequestsPerDay).toBe(100);

    const pro = (await getPlanLimitsForPlan("pro"))!;
    expect(pro.teams).toBe(1);
    expect(pro.teamMembers).toBe(3);
    expect(pro.scheduleMinIntervalHours).toBe(6);
    expect(pro.dailyScans).toBe(200);

    const team = (await getPlanLimitsForPlan("team"))!;
    expect(team.webhooks).toBe(-1);
    expect(team.scheduledScans).toBe(-1);
    expect(team.apiKeys).toBe(-1);
    expect(team.scheduleMinIntervalHours).toBe(1);
    expect(team.browserbaseMinutesPerMonth).toBe(400);

    // Business replaced nothing, so it has no floor.
    expect(await getPlanLimitsForPlan("business")).toEqual(
      (await getAllPlanLimits()).business,
    );
  });

  it("resolves staff to Pro and a stale id to its replacement", async () => {
    expect(await getPlanLimitsForPlan("staff")).toEqual(
      await getPlanLimitsForPlan("pro"),
    );
    expect(await getPlanLimitsForPlan("elite_supporter" as never)).toEqual(
      await getPlanLimitsForPlan("team"),
    );
  });

  it("is null with billing off", async () => {
    overrides.BILLING_ENABLED = false;
    expect(await getPlanLimitsForPlan("free")).toBeNull();
  });
});

describe("userMeetsScheduleFrequency", () => {
  it("holds each plan to its fastest frequency after the date", async () => {
    const cases: [string, number, boolean][] = [
      ["free", 168, true],
      ["free", 24, false],
      ["pro", 24, true],
      ["pro", 6, false],
      ["team", 6, true],
      ["team", 1, false],
      ["business", 1, true],
    ];
    for (const [plan, hours, ok] of cases) {
      mockGetUserPlan.mockResolvedValue(plan);
      expect(
        await userMeetsScheduleFrequency(1, hours),
        `${plan}@${hours}h`,
      ).toBe(ok);
    }
  });

  it("keeps the 3.9 frequencies before the date", async () => {
    overrides = { ...BEFORE };
    mockGetUserPlan.mockResolvedValue("free");
    expect(await userMeetsScheduleFrequency(1, 24)).toBe(true);
    mockGetUserPlan.mockResolvedValue("team");
    expect(await userMeetsScheduleFrequency(1, 1)).toBe(true);
  });

  it("allows everything with billing off", async () => {
    overrides.BILLING_ENABLED = false;
    mockGetUserPlan.mockResolvedValue("free");
    expect(await userMeetsScheduleFrequency(1, 1)).toBe(true);
  });
});

describe("userHasPlanFeature", () => {
  it("gives every plan every gated feature before the date", async () => {
    overrides = { ...BEFORE };
    mockGetUserPlan.mockResolvedValue("free");
    expect(await userHasPlanFeature(1, "chat_alerts")).toBe(true);
    expect(await userHasPlanFeature(1, "github_issues")).toBe(true);
    expect(mockGetUserPlan).not.toHaveBeenCalled();
  });

  it("applies the minimum plan from the date on", async () => {
    mockGetUserPlan.mockResolvedValue("free");
    expect(await userHasPlanFeature(1, "chat_alerts")).toBe(false);
    expect(await userHasPlanFeature(1, "github_issues")).toBe(false);
    mockGetUserPlan.mockResolvedValue("pro");
    expect(await userHasPlanFeature(1, "chat_alerts")).toBe(true);
    expect(await userHasPlanFeature(1, "github_issues")).toBe(true);
    mockGetUserPlan.mockResolvedValue("team");
    expect(await userHasPlanFeature(1, "github_issues")).toBe(true);
  });

  it("reads a date that is not a date as not yet", async () => {
    overrides = { BILLING_PLAN_CHANGES_EFFECTIVE_DATE: "soon" };
    mockGetUserPlan.mockResolvedValue("free");
    expect(await userHasPlanFeature(1, "github_issues")).toBe(true);
  });
});

describe("history retention", () => {
  it("shows everything before the date and with billing off", async () => {
    overrides = { ...BEFORE };
    mockGetUserPlan.mockResolvedValue("free");
    expect(await visibleHistoryDays(1)).toBe(-1);
    overrides = { ...AFTER, BILLING_ENABLED: false };
    expect(await visibleHistoryDays(1)).toBe(-1);
  });

  it("is the plan's window after the date", async () => {
    mockGetUserPlan.mockResolvedValue("free");
    expect(await visibleHistoryDays(1)).toBe(183);
    mockGetUserPlan.mockResolvedValue("business");
    expect(await visibleHistoryDays(1)).toBe(2555);
  });

  it("puts the notice up only before the date, with the plan's own window", async () => {
    overrides = { ...BEFORE };
    expect(await planChangeNotice("pro")).toEqual({
      effectiveDate: "2999-01-01",
      historyRetentionDays: 730,
    });
    overrides = { ...AFTER };
    expect(await planChangeNotice("pro")).toBeNull();
    overrides = { ...BEFORE, BILLING_ENABLED: false };
    expect(await planChangeNotice("pro")).toBeNull();
  });
});

describe("userMeetsMinimumPlan (result-panel refresh gate)", () => {
  it("bypasses the gate with billing off", async () => {
    overrides.BILLING_ENABLED = false;
    expect(await userMeetsMinimumPlan(1, "pro")).toBe(true);
    expect(mockGetUserPlan).not.toHaveBeenCalled();
  });

  it("blocks free, allows pro and up, and treats staff as Pro", async () => {
    mockGetUserPlan.mockResolvedValue("free");
    expect(await userMeetsMinimumPlan(1, "pro")).toBe(false);
    mockGetUserPlan.mockResolvedValue("team");
    expect(await userMeetsMinimumPlan(1, "pro")).toBe(true);
    mockGetUserPlan.mockResolvedValue("staff");
    expect(await userMeetsMinimumPlan(1, "pro")).toBe(true);
    expect(await userMeetsMinimumPlan(1, "team")).toBe(false);
  });
});

describe("withinPlanLimit / planLimitMessage", () => {
  it("-1 (only the pre-4.0 floor produces it) means no cap", () => {
    expect(withinPlanLimit(999999, -1)).toBe(true);
  });

  it("0 means the plan does not include the resource at all", () => {
    expect(withinPlanLimit(0, 0)).toBe(false);
    expect(planLimitMessage("Scheduled scans", 0)).toContain(
      "not available on your plan",
    );
  });

  it("a positive limit compares strictly less-than", () => {
    expect(withinPlanLimit(4, 5)).toBe(true);
    expect(withinPlanLimit(5, 5)).toBe(false);
    expect(planLimitMessage("Scheduled scans", 5)).toContain("up to 5");
  });
});
