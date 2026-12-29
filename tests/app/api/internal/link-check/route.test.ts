/**
 * POST /api/internal/link-check is open to anyone, so what stands between a
 * stranger and our outgoing requests is tested here: the pause switch, the
 * visitor and site limits, the bot check and the block lists, in that order.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  turnstile: true,
  paused: vi.fn(),
  limit: vi.fn(),
  targetLimit: vi.fn(),
  verify: vi.fn(),
  access: vi.fn(),
  check: vi.fn(),
}));
vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));
vi.mock("@/lib/admin/service-state", () => ({
  scanningPausedResponse: m.paused,
}));
vi.mock("@/lib/api/request-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/request-utils")>()),
  getClientIp: async () => "192.0.2.7",
}));
vi.mock("@/lib/auth/turnstile", () => ({ verifyTurnstile: m.verify }));
vi.mock("@/lib/config/constants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config/constants")>()),
  get TURNSTILE_ENABLED() {
    return m.turnstile;
  },
}));
vi.mock("@/lib/rate-limiting/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limiting/rate-limit")>()),
  checkRateLimit: m.limit,
}));
vi.mock("@/lib/rate-limiting/target-limits", () => ({
  checkLinkTargetLimit: m.targetLimit,
}));
vi.mock("@/lib/scanner/access-rules", () => ({ checkAccessRules: m.access }));
vi.mock("@/lib/scanner/scam/check", () => ({ checkLink: m.check }));

const { POST } = await import("@/app/api/internal/link-check/route");
const SECRET = "https://shop.example/reset?token=s3cret";
const post = (body: unknown) =>
  POST(
    new NextRequest("http://localhost/api/internal/link-check", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  for (const f of [m.paused, m.limit, m.targetLimit, m.verify, m.access]) {
    f.mockReset();
  }
  m.turnstile = true;
  m.paused.mockResolvedValue(null);
  m.limit.mockResolvedValue({ allowed: true });
  m.targetLimit.mockResolvedValue({ allowed: true });
  m.verify.mockResolvedValue({ ok: true });
  m.access.mockResolvedValue({ allowed: true });
  m.check.mockReset().mockResolvedValue({ verdict: "no-signs" });
});

describe("POST /api/internal/link-check", () => {
  it("checks a link and tells nobody to keep the answer", async () => {
    const res = await post({ url: "shop.example/a", turnstileToken: "t" });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(m.verify).toHaveBeenCalledWith("t", "192.0.2.7");
    expect(m.check.mock.calls[0]![0].href).toBe("https://shop.example/a");
  });

  it("stops at a pause, a spent limit and a failed bot check", async () => {
    m.verify.mockResolvedValue({ ok: false, status: 400, error: "no" });
    expect((await post({ url: SECRET })).status).toBe(400);
    m.limit.mockResolvedValue({ allowed: false, retryAfterSeconds: 60 });
    const limited = await post({ url: SECRET });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("60");
    m.paused.mockResolvedValue(new Response(null, { status: 503 }));
    expect((await post({ url: SECRET })).status).toBe(503);
    expect(m.check).not.toHaveBeenCalled();
  });

  it("stops when one site has been checked too often", async () => {
    m.targetLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 9 });
    expect((await post({ url: SECRET })).status).toBe(429);
    expect(m.check).not.toHaveBeenCalled();
  });

  it.each([
    undefined,
    "",
    "not a link",
    "ftp://shop.example/",
    "javascript:alert(1)",
    "https://user:pass@shop.example/",
    "https://shop.example:22/",
    "http://intranet/",
  ])("refuses %s before anything is asked of it", async (url) => {
    const res = await post({ url });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "INVALID_REQUEST" });
    expect(m.targetLimit).not.toHaveBeenCalled();
    expect(m.check).not.toHaveBeenCalled();
  });

  it("puts the block lists in front of every hop", async () => {
    await post({ url: SECRET });
    const allowed = m.check.mock.calls[0]![1] as (u: URL) => Promise<boolean>;
    m.access.mockResolvedValue({ allowed: false });
    expect(await allowed(new URL("https://b.example/"))).toBe(false);
    expect(m.access).toHaveBeenLastCalledWith("https://b.example/");
  });

  it("does not write the link to the log when the check breaks", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    m.check.mockRejectedValue(new Error("boom"));
    expect((await post({ url: SECRET })).status).toBe(500);
    expect(JSON.stringify(logged.mock.calls)).not.toContain("s3cret");
    logged.mockRestore();
  });
});
