/**
 * The 429 sentence of POST /demo-scan quotes the free plan's daily cap, and
 * leaves the account clause out when billing is off and there is no plan to
 * point at. The limiter is stubbed to refuse, so the route answers before it reads a
 * body or touches the scanner.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/database/db", () => ({
  default: { query: async () => ({ rows: [] }) },
}));
vi.mock("@/lib/admin/service-state", () => ({
  scanningPausedResponse: async () => null,
}));
vi.mock("@/lib/config/runtime-config", () => ({
  getSettings: async () => ({
    FEATURE_DEMO_MODE: true,
    DEMO_SCAN_LIMIT: 5,
    DEMO_WINDOW_HOURS: 1,
    SCAN_FETCH_TIMEOUT_MS: 1000,
    SCAN_ASYNC_CHECKS_TIMEOUT_MS: 1000,
    SCAN_RESPONSE_BODY_MAX_BYTES: 1000,
  }),
}));
vi.mock("@/lib/rate-limiting/rate-limit", () => ({
  checkRateLimit: async () => ({
    allowed: false,
    remaining: 0,
    retryAfterSeconds: 3600,
  }),
}));
vi.mock("@/lib/api/request-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/request-utils")>()),
  getClientIp: async () => "192.0.2.9",
}));

async function refusal(billing: boolean): Promise<string> {
  vi.resetModules();
  if (!billing) {
    vi.doMock("@/lib/config/constants", async (importOriginal) => ({
      ...(await importOriginal<typeof import("@/lib/config/constants")>()),
      BILLING_ENABLED: false,
    }));
  }
  const { POST } = await import("@/app/api/v4/demo-scan/route");
  const res = await POST(
    new NextRequest("http://localhost/api/v3/demo-scan", {
      method: "POST",
      body: "{}",
    }),
  );
  expect(res.status).toBe(429);
  return (await res.json()).error;
}

afterEach(() => vi.doUnmock("@/lib/config/constants"));

describe("demo-scan limit copy", () => {
  it("says hour in the singular for a one-hour window and quotes the free cap", async () => {
    const { BILLING_PLAN_LIMITS } = await import("@/lib/config/constants");
    const error = await refusal(true);
    expect(error).toContain("5 scans per 1 hour)");
    expect(error).toContain("Try again in ~1 hour,");
    expect(error).toContain(String(BILLING_PLAN_LIMITS.free));
    expect(error).not.toContain("unlimited");
  });

  it("leaves the account clause out when billing is off", async () => {
    const error = await refusal(false);
    expect(error).toBe(
      "Demo limit reached (5 scans per 1 hour). Try again in ~1 hour.",
    );
  });
});
