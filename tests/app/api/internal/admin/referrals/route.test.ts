/**
 * GET /api/internal/admin/referrals: who may read Admin > Referrals, and
 * whether the response tells the panel it may act.
 *
 * requirePermission is replaced by a fake that grants a chosen set, so each
 * test says exactly which grant the route asked for. The library is faked
 * too: tests/lib/admin/referrals.test.ts covers it.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  hasStaffPermission,
  STAFF_PERMISSIONS,
} from "@/lib/auth/permissions-client";

// Nothing here reaches the database; the pool module only has to load.
vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));

let granted = new Set<string>();
let role = "billing";
const asked: string[] = [];
vi.mock("@/lib/auth/authorization", () => ({
  requirePermission: async (permission: string) => {
    asked.push(permission);
    return granted.has(permission) ? { id: 7, userId: 7, role } : null;
  },
}));

const mockList = vi.fn();
const mockTotals = vi.fn();
vi.mock("@/lib/admin/referrals", () => ({
  listReferrals: (...args: unknown[]) => mockList(...args),
  readReferralTotals: () => mockTotals(),
}));

const mockProgramOn = vi.fn();
vi.mock("@/lib/referrals/program", () => ({
  isReferralProgramOn: () => mockProgramOn(),
}));

const { GET } = await import("@/app/api/internal/admin/referrals/route");

const get = (query = "") =>
  GET(new NextRequest(`http://localhost/api/internal/admin/referrals${query}`));

beforeEach(() => {
  granted = new Set();
  role = "billing";
  asked.length = 0;
  mockList.mockReset().mockResolvedValue({ rows: [], total: 0 });
  mockTotals.mockReset().mockResolvedValue({ allTime: {}, last30Days: {} });
  mockProgramOn.mockReset().mockResolvedValue(true);
});

describe("GET /api/internal/admin/referrals", () => {
  it("is read with VIEW_BILLING_OVERVIEW", async () => {
    granted.add(STAFF_PERMISSIONS.VIEW_BILLING_OVERVIEW);
    const res = await get();
    expect(res.status).toBe(200);
    expect(asked).toEqual([STAFF_PERMISSIONS.VIEW_BILLING_OVERVIEW]);
  });

  it("refuses a caller without it, GRANT_CREDITS alone included", async () => {
    granted.add(STAFF_PERMISSIONS.GRANT_CREDITS);
    expect((await get()).status).toBe(403);
    expect(mockList).not.toHaveBeenCalled();
  });

  it("gives the support role nothing to read or act on", () => {
    expect(
      hasStaffPermission("support", STAFF_PERMISSIONS.VIEW_BILLING_OVERVIEW),
    ).toBe(false);
    expect(hasStaffPermission("support", STAFF_PERMISSIONS.GRANT_CREDITS)).toBe(
      false,
    );
  });

  it("says canAct from the caller's GRANT_CREDITS", async () => {
    granted.add(STAFF_PERMISSIONS.VIEW_BILLING_OVERVIEW);
    role = "billing";
    expect((await (await get()).json()).canAct).toBe(true);
    role = "moderator";
    const canModeratorAct = hasStaffPermission(
      "moderator",
      STAFF_PERMISSIONS.GRANT_CREDITS,
    );
    expect((await (await get()).json()).canAct).toBe(canModeratorAct);
  });

  it("passes the filters and the page through, and reports the program switch", async () => {
    granted.add(STAFF_PERMISSIONS.VIEW_BILLING_OVERVIEW);
    mockProgramOn.mockResolvedValue(false);
    const res = await get("?state=paid&hold=1&code=abcd2345&page=2");
    expect(mockList).toHaveBeenCalledWith(
      { state: "paid", onHold: true, code: "ABCD2345" },
      25,
      25,
    );
    const body = await res.json();
    expect(body).toMatchObject({ page: 2, limit: 25, programOn: false });
  });

  it("answers 400 for an unknown state, before reading anything", async () => {
    granted.add(STAFF_PERMISSIONS.VIEW_BILLING_OVERVIEW);
    expect((await get("?state=nope")).status).toBe(400);
    expect(mockList).not.toHaveBeenCalled();
  });
});
