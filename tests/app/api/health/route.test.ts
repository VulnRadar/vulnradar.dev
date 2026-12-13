/**
 * GET /api/health: the per-IP limiter, the cache header, and the degraded
 * answer when the database (the limiter's one write) does not answer. The
 * body itself is pinned in tests/lib/api/health.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockCheckRateLimit = vi.fn();
vi.mock("@/lib/rate-limiting/rate-limit", () => ({
  checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
}));

const mockGetClientIp = vi.fn();
vi.mock("@/lib/api/request-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/request-utils")>()),
  getClientIp: () => mockGetClientIp(),
}));

import { GET } from "@/app/api/health/route";
import {
  HEALTH_MAX_AGE_SECONDS,
  HEALTH_RATE_LIMIT,
  healthBody,
} from "@/lib/api/health";
import { APP_VERSION, ENGINE_VERSION } from "@/lib/config/constants";

beforeEach(() => {
  mockCheckRateLimit.mockReset();
  mockCheckRateLimit.mockResolvedValue({
    allowed: true,
    remaining: 59,
    retryAfterSeconds: 0,
  });
  mockGetClientIp.mockReset();
  mockGetClientIp.mockResolvedValue("203.0.113.7");
});

describe("GET /api/health", () => {
  it("answers 200 with the health body and a short public cache", async () => {
    const res = await GET();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(healthBody(true));
    expect(res.headers.get("cache-control")).toBe(
      `public, max-age=${HEALTH_MAX_AGE_SECONDS}`,
    );
  });

  it("limits each caller by IP, IPv6 by its /64", async () => {
    await GET();
    expect(mockCheckRateLimit).toHaveBeenCalledWith({
      key: "api-health:203.0.113.7",
      ...HEALTH_RATE_LIMIT,
    });

    mockGetClientIp.mockResolvedValue("2001:db8:1:2:aaaa::1");
    await GET();
    expect(mockCheckRateLimit).toHaveBeenLastCalledWith(
      expect.objectContaining({ key: "api-health:20010db800010002::/64" }),
    );
  });

  it("answers 429 with Retry-After once the caller's budget is spent", async () => {
    mockCheckRateLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 42,
    });

    const res = await GET();

    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("42");
    expect((await res.json()).code).toBe("RATE_LIMITED");
  });

  it("says degraded, uncached, when the database does not answer", async () => {
    mockCheckRateLimit.mockRejectedValue(new Error("connect ECONNREFUSED"));

    const res = await GET();
    const text = await res.text();

    expect(res.status).toBe(200);
    expect(JSON.parse(text)).toEqual(healthBody(false));
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(text).not.toContain("ECONNREFUSED");
  });

  it("never names the server's own versions", async () => {
    // Without clients: a client release may share a number with the app.
    const { clients: _clients, ...server } = await (await GET()).json();
    const text = JSON.stringify(server);

    expect(text).not.toContain(APP_VERSION);
    expect(text).not.toContain(ENGINE_VERSION);
  });
});
