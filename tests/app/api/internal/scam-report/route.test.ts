/**
 * POST /api/internal/scam-report is open to anyone. What a stranger can put in
 * the queue, and what the answer gives away, is tested here; the SQL is in
 * tests/integration/scam-reports.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  turnstile: true,
  limit: vi.fn(),
  verify: vi.fn(),
  session: vi.fn(),
  owned: vi.fn(),
  record: vi.fn(),
}));
vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));
vi.mock("@/lib/api/request-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/request-utils")>()),
  getClientIp: async () => "192.0.2.7",
}));
vi.mock("@/lib/auth", () => ({ getSession: m.session }));
vi.mock("@/lib/auth/turnstile", () => ({ verifyTurnstile: m.verify }));
vi.mock("@/lib/config/constants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config/constants")>()),
  get TURNSTILE_ENABLED() {
    return m.turnstile;
  },
}));
vi.mock("@/lib/domains/scope", () => ({ isUrlOwnedByUser: m.owned }));
vi.mock("@/lib/rate-limiting/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limiting/rate-limit")>()),
  checkRateLimit: m.limit,
}));
vi.mock("@/lib/scanner/scam/reports", () => ({ recordScamReport: m.record }));

const { POST } = await import("@/app/api/internal/scam-report/route");
const post = (body: unknown) =>
  POST(
    new NextRequest("http://localhost/api/internal/scam-report", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );
const SCAM = { kind: "scam", url: "https://shop.example/a", type: "fake-shop" };
const sent = () => m.record.mock.calls[0]![0];

beforeEach(() => {
  for (const f of [m.limit, m.verify, m.session, m.owned, m.record]) {
    f.mockReset();
  }
  m.turnstile = true;
  m.limit.mockResolvedValue({ allowed: true });
  m.verify.mockResolvedValue({ ok: true });
  m.session.mockResolvedValue(null);
  m.owned.mockResolvedValue(true);
});

describe("POST /api/internal/scam-report", () => {
  it("stores a report and says nothing about the queue", async () => {
    const fetched = vi.spyOn(globalThis, "fetch");
    const res = await post({ ...SCAM, note: " Paid. ", turnstileToken: "t" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(m.verify).toHaveBeenCalledWith("t", "192.0.2.7");
    expect(sent()).toMatchObject({
      kind: "scam",
      type: "fake-shop",
      note: "Paid.",
      fromOwner: false,
    });
    expect(sent().url.href).toBe("https://shop.example/a");
    expect(fetched).not.toHaveBeenCalled();
    fetched.mockRestore();
  });

  it("does not hand on who sent it", async () => {
    m.session.mockResolvedValue({ userId: 41, impersonatedBy: null });
    await post({ ...SCAM, email: "sam@example.test" });
    expect(Object.keys(sent()).sort()).toEqual([
      "fromOwner",
      "kind",
      "note",
      "type",
      "url",
    ]);
    expect(sent().fromOwner).toBe(true);
    expect(m.owned).toHaveBeenCalledWith("https://shop.example/a", 41);
  });

  it("does not count staff viewing an account as its owner", async () => {
    m.session.mockResolvedValue({ userId: 41, impersonatedBy: 1 });
    await post(SCAM);
    expect(sent().fromOwner).toBe(false);
  });

  it("stops at a spent limit and a failed bot check", async () => {
    m.verify.mockResolvedValue({ ok: false, status: 400, error: "no" });
    expect((await post(SCAM)).status).toBe(400);
    m.limit.mockResolvedValue({ allowed: false, retryAfterSeconds: 60 });
    expect((await post(SCAM)).status).toBe(429);
    expect(m.record).not.toHaveBeenCalled();
  });

  it("drops a name in front of the @ and the type of a not-scam", async () => {
    await post({
      kind: "not-scam",
      url: "https://bank.example:pw@shop.example/a",
      type: "phishing",
    });
    expect(sent().url.href).toBe("https://shop.example/a");
    expect(sent()).toMatchObject({ kind: "not-scam", type: null, note: null });
  });

  it.each([
    ["no kind", { kind: undefined }],
    ["an unknown kind", { kind: "spam" }],
    ["no type", { type: undefined }],
    ["an unknown type", { type: "constructor" }],
    ["a script link", { url: "javascript:alert(1)" }],
    ["a link that is an object", { url: { href: "https://shop.example/" } }],
    ["a host without a dot", { url: "http://intranet/" }],
    ["a port", { url: "https://shop.example:22/" }],
    ["a long link", { url: `https://shop.example/${"a".repeat(2000)}` }],
    ["a very long link", { url: `https://shop.example/?${"a".repeat(5000)}` }],
    ["a long note", { note: "a".repeat(501) }],
    ["a note that is a list", { note: ["a"] }],
  ])("refuses %s", async (_, change) => {
    const res = await post({ ...SCAM, ...change });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "INVALID_REQUEST" });
    expect(m.record).not.toHaveBeenCalled();
  });

  it("takes a NUL out of the note, which Postgres would refuse", async () => {
    await post({ ...SCAM, note: `a${String.fromCharCode(0)}b` });
    expect(sent().note).toBe("ab");
  });
});
