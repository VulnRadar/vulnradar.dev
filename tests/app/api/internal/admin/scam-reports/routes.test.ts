/**
 * The staff side of the scam reports: who may use it, what a refusal says and
 * the audit row each decision writes. What the SQL does when two people decide
 * at once is in tests/integration/scam-reports.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { STAFF_PERMISSIONS } from "@/lib/auth/permissions-client";

const m = vi.hoisted(() => ({
  role: "moderator" as string | null,
  impersonatedBy: null as number | null,
  asked: vi.fn(),
  log: vi.fn(),
  paused: vi.fn(),
  access: vi.fn(),
  checkLink: vi.fn(),
  decide: vi.fn(),
  withdraw: vi.fn(),
  reports: vi.fn(),
  decisions: vi.fn(),
  link: vi.fn(),
}));
vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));
vi.mock("@/lib/auth/authorization", async () => {
  const { hasStaffPermission } = await import("@/lib/auth/permissions-client");
  return {
    requirePermission: async (permission: string) => {
      m.asked(permission);
      return m.role && hasStaffPermission(m.role, permission as never)
        ? { id: 7, userId: 7, role: m.role, impersonatedBy: m.impersonatedBy }
        : null;
    },
    logAction: m.log,
  };
});
vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: async () => "203.0.113.9",
}));
vi.mock("@/lib/admin/service-state", () => ({
  scanningPausedResponse: m.paused,
}));
vi.mock("@/lib/scanner/access-rules", () => ({ checkAccessRules: m.access }));
vi.mock("@/lib/scanner/scam/check", () => ({ checkLink: m.checkLink }));
vi.mock("@/lib/scanner/scam/reports", () => ({
  SCAM_REPORT_PAGE_SIZE: 25,
  decideScamReport: m.decide,
  withdrawScamDecision: m.withdraw,
  listScamReports: m.reports,
  listScamDecisions: m.decisions,
  reportedLink: m.link,
}));

const queue = await import("@/app/api/internal/admin/scam-reports/route");
const check = await import("@/app/api/internal/admin/scam-reports/check/route");
const BASE = "http://localhost/api/internal/admin/scam-reports";
const get = (query = "") => queue.GET(new NextRequest(`${BASE}${query}`));
const send = (body: unknown) => ({
  method: "POST",
  body: JSON.stringify(body),
});
const post = (body: unknown) => queue.POST(new NextRequest(BASE, send(body)));
const runCheck = (body: unknown) =>
  check.POST(new NextRequest(`${BASE}/check`, send(body)));

beforeEach(() => {
  for (const f of Object.values(m)) {
    if (typeof f === "function") f.mockReset();
  }
  m.role = "moderator";
  m.impersonatedBy = null;
  m.paused.mockResolvedValue(null);
  m.access.mockResolvedValue({ allowed: true });
  m.reports.mockResolvedValue({ rows: [], total: 0 });
  m.decisions.mockResolvedValue({ rows: [], total: 0 });
  m.link.mockResolvedValue("https://shop.example/a");
  m.checkLink.mockResolvedValue({ verdict: "no-signs" });
  m.decide.mockResolvedValue({
    ok: true,
    kind: "scam",
    target: { scope: "site", target: "shop.example" },
  });
  m.withdraw.mockResolvedValue({ target: "shop.example", verdict: "scam" });
});

describe("who may use it", () => {
  it.each([null, "user", "billing", "support"])(
    "turns %s away on every route, before anything is read",
    async (role) => {
      m.role = role;
      const answers = [
        await get(),
        await post({ action: "confirm", id: 1 }),
        await runCheck({ id: 1 }),
      ];
      expect(answers.map((r) => r.status)).toEqual([403, 403, 403]);
      expect(new Set(m.asked.mock.calls.flat())).toEqual(
        new Set([STAFF_PERMISSIONS.MODERATE_CONTENT]),
      );
      for (const f of [m.reports, m.decide, m.link, m.checkLink]) {
        expect(f).not.toHaveBeenCalled();
      }
    },
  );

  it("does not let staff decide while they act as another account", async () => {
    m.impersonatedBy = 3;
    expect((await post({ action: "clear", id: 1 })).status).toBe(403);
    expect(m.decide).not.toHaveBeenCalled();
  });
});

describe("the lists", () => {
  it("pages the reports, and the decisions with a search", async () => {
    expect(await (await get("?page=3")).json()).toMatchObject({ page: 3 });
    expect(m.reports).toHaveBeenCalledWith(25, 50);
    await get("?view=decisions&q=shop");
    expect(m.decisions).toHaveBeenCalledWith("shop", 25, 0);
  });
});

describe("deciding", () => {
  it.each([
    ["confirm", "scam_report.confirmed"],
    ["clear", "scam_report.cleared"],
  ])("%s is stored and logged with the site", async (action, event) => {
    const res = await post({ action, id: 12, reason: " seen it " });
    expect(res.status).toBe(200);
    expect(m.decide).toHaveBeenCalledWith({
      id: 12,
      action,
      reason: "seen it",
      staffId: 7,
    });
    const [staff, target, name, details, ip] = m.log.mock.calls[0]!;
    expect([staff, target, name, ip]).toEqual([7, null, event, "203.0.113.9"]);
    expect(details).toContain("shop.example");
  });

  it("logs a dismissal without the link, which is deleted sooner", async () => {
    m.decide.mockResolvedValue({ ok: true, kind: "scam", target: null });
    await post({ action: "dismiss", id: 12 });
    expect(m.log.mock.calls[0]!.slice(2, 4)).toEqual([
      "scam_report.dismissed",
      "Dismissed scam report #12",
    ]);
  });

  it("withdraws a decision, and says so when it is gone", async () => {
    expect((await post({ action: "withdraw", id: 4 })).status).toBe(200);
    expect(m.log.mock.calls[0]![2]).toBe("scam_report.withdrawn");
    m.withdraw.mockResolvedValue(null);
    const gone = await post({ action: "withdraw", id: 4 });
    expect(gone.status).toBe(404);
    expect(await gone.json()).toMatchObject({ refusal: "gone" });
    expect(m.log).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["gone", 404],
    ["alreadyDecided", 409],
    ["justDecided", 409],
    ["ownSite", 422],
    ["notOnePage", 422],
  ])("names the reason %s and logs nothing", async (refusal, status) => {
    m.decide.mockResolvedValue({ ok: false, refusal });
    const res = await post({ action: "confirm", id: 1 });
    expect(res.status).toBe(status);
    expect(await res.json()).toMatchObject({ refusal });
    expect(m.log).not.toHaveBeenCalled();
  });

  it.each([
    { action: "delete", id: 1 },
    { action: "confirm" },
    { action: "confirm", id: "1" },
    { action: "confirm", id: 1.5 },
    { action: "confirm", id: -1 },
    { action: "confirm", id: 1, reason: "a".repeat(501) },
    { action: "confirm", id: 1, reason: 5 },
  ])("refuses %j", async (body) => {
    expect((await post(body)).status).toBe(400);
    expect(m.decide).not.toHaveBeenCalled();
  });
});

describe("checking a reported link", () => {
  it("opens the stored link only, behind the block lists", async () => {
    const res = await runCheck({ id: 5, url: "https://elsewhere.example/" });
    expect(res.status).toBe(200);
    expect(m.link).toHaveBeenCalledWith(5);
    const [url, allowed] = m.checkLink.mock.calls[0]!;
    expect(url.href).toBe("https://shop.example/a");
    m.access.mockResolvedValue({ allowed: false });
    expect(await allowed(new URL("https://b.example/"))).toBe(false);
  });

  it("does nothing for a report that is gone or while scanning is paused", async () => {
    m.link.mockResolvedValue(null);
    expect((await runCheck({ id: 5 })).status).toBe(404);
    m.paused.mockResolvedValue(new NextResponse(null, { status: 503 }));
    expect((await runCheck({ id: 5 })).status).toBe(503);
    expect(m.checkLink).not.toHaveBeenCalled();
  });
});
