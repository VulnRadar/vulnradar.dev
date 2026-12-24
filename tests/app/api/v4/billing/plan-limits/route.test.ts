import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const checkRateLimit = vi.hoisted(() => vi.fn());
vi.mock("@/lib/rate-limiting/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limiting/rate-limit")>()),
  checkRateLimit,
}));
vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));
vi.mock("@/lib/api/request-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/request-utils")>()),
  getClientIp: async () => "203.0.113.7",
}));

const getAllPlanLimits = vi.hoisted(() => vi.fn());
vi.mock("@/lib/billing/plan-limits", () => ({ getAllPlanLimits }));

import { expectSchema, inSpace } from "../../_contract";
import { GET } from "@/app/api/v4/billing/plan-limits/route";
import { PLANS } from "@/lib/billing/catalog";

const LIMITS = Object.fromEntries(PLANS.map((p) => [p.id, { ...p.limits }]));
const request = () =>
  new NextRequest("http://localhost/api/v4/billing/plan-limits");

const BUDGET = {
  allowed: true,
  remaining: 59,
  retryAfterSeconds: 0,
  limit: 60,
  windowSeconds: 60,
  resetSeconds: 42,
};

beforeEach(() => {
  checkRateLimit.mockResolvedValue(BUDGET);
});

describe("GET /billing/plan-limits", () => {
  it("is limited per address, and says what is left", async () => {
    getAllPlanLimits.mockResolvedValue(LIMITS);
    const ok = await GET(await inSpace(request(), "v4"));
    expect(ok.headers.get("ratelimit")).toContain("59");
    checkRateLimit.mockResolvedValue({
      ...BUDGET,
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 42,
    });
    const refused = await GET(await inSpace(request(), "v4"));
    expect(refused.status).toBe(429);
    expect(refused.headers.get("cache-control")).toBe("no-store");
  });

  it("lists every plan under `plans` in v4", async () => {
    getAllPlanLimits.mockResolvedValue(LIMITS);
    const body = await expectSchema(
      await GET(await inSpace(request(), "v4")),
      "PlanLimits",
    );
    expect(body).toEqual({ plans: LIMITS });
  });

  it("spells unlimited null in v4, and keeps 0 as not included", async () => {
    getAllPlanLimits.mockResolvedValue({
      business: { ...LIMITS.business, dailyScans: -1, webhooks: 0 },
    });
    const { plans } = (await expectSchema(
      await GET(await inSpace(request(), "v4")),
      "PlanLimits",
    )) as { plans: Record<string, Record<string, number | null>> };
    expect(plans.business.dailyScans).toBeNull();
    expect(plans.business.webhooks).toBe(0);
  });

  it("answers v3 with the body it always had", async () => {
    getAllPlanLimits.mockResolvedValue(LIMITS);
    const res = await GET(await inSpace(request(), "v3 alias"));
    expect(await res.json()).toEqual(LIMITS);
    expect(res.headers.get("cache-control")).toBe("private, max-age=60");
  });

  it("answers the v4 error when the settings cannot be read", async () => {
    getAllPlanLimits.mockRejectedValue(new Error("db down"));
    const res = await GET(await inSpace(request(), "v4"));
    expect(res.status).toBe(500);
    expect((await res.json()).code).toBe("INTERNAL_ERROR");
  });
});
