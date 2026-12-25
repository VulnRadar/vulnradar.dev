/**
 * /api/internal/admin/referrals/members: reading needs the Revenue grant,
 * changing a code needs GRANT_CREDITS outside an impersonation session, and a
 * changed code writes its audit row.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { STAFF_PERMISSIONS } from "@/lib/auth/permissions-client";

vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));

let granted = new Set<string>();
let impersonatedBy: number | undefined;
const mockLogAction = vi.fn();
vi.mock("@/lib/auth/authorization", () => ({
  requirePermission: async (permission: string) =>
    granted.has(permission)
      ? { id: 7, userId: 7, role: "billing", impersonatedBy }
      : null,
  logAction: (...args: unknown[]) => mockLogAction(...args),
}));
vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: vi.fn(async () => "127.0.0.1"),
}));

const mockList = vi.fn();
const mockSet = vi.fn();
vi.mock("@/lib/admin/referrals", () => ({
  listReferralMembers: (...args: unknown[]) => mockList(...args),
  setReferralCode: (...args: unknown[]) => mockSet(...args),
}));

const { GET, POST } =
  await import("@/app/api/internal/admin/referrals/members/route");

const URL_ = "http://localhost/api/internal/admin/referrals/members";
const post = (body: unknown) =>
  POST(
    new NextRequest(URL_, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  granted = new Set([
    STAFF_PERMISSIONS.GRANT_CREDITS,
    STAFF_PERMISSIONS.VIEW_BILLING_OVERVIEW,
  ]);
  impersonatedBy = undefined;
  mockLogAction.mockReset().mockResolvedValue(undefined);
  mockList.mockReset().mockResolvedValue({ rows: [], total: 0 });
  mockSet
    .mockReset()
    .mockResolvedValue({ ok: true, targetUserId: 3, message: "Changed." });
});

describe("GET", () => {
  it("searches one page of members", async () => {
    const res = await GET(new NextRequest(`${URL_}?q=%20ana%20&page=2`));
    expect(res.status).toBe(200);
    expect(mockList).toHaveBeenCalledWith("ana", 10, 10);
  });

  it("needs the Revenue grant", async () => {
    granted.clear();
    expect((await GET(new NextRequest(URL_))).status).toBe(403);
    expect(mockList).not.toHaveBeenCalled();
  });
});

describe("POST", () => {
  it("changes the code and writes the audit row", async () => {
    expect((await post({ userId: 3, code: " vip2026 " })).status).toBe(200);
    expect(mockSet).toHaveBeenCalledWith(3, "VIP2026");
    expect(mockLogAction).toHaveBeenCalledWith(
      7,
      3,
      "referral.set_code",
      "Changed.",
      "127.0.0.1",
    );
  });

  it("refuses without GRANT_CREDITS and while impersonating", async () => {
    granted.delete(STAFF_PERMISSIONS.GRANT_CREDITS);
    expect((await post({ userId: 3, code: "VIP2026" })).status).toBe(403);
    granted.add(STAFF_PERMISSIONS.GRANT_CREDITS);
    impersonatedBy = 1;
    expect((await post({ userId: 3, code: "VIP2026" })).status).toBe(403);
    expect(mockSet).not.toHaveBeenCalled();
  });

  it.each([
    [{ userId: 3, code: "a-b" }],
    [{ userId: 3 }],
    [{ userId: "3", code: "VIP2026" }],
  ])("refuses %j", async (body) => {
    expect((await post(body)).status).toBe(400);
    expect(mockSet).not.toHaveBeenCalled();
  });

  it("passes a refusal on and logs nothing", async () => {
    mockSet.mockResolvedValue({ ok: false, status: 409, error: "Taken." });
    const res = await post({ userId: 3, code: "VIP2026" });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "Taken." });
    expect(mockLogAction).not.toHaveBeenCalled();
  });
});
