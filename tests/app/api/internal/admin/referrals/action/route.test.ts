/**
 * POST /api/internal/admin/referrals/action: only GRANT_CREDITS acts, never
 * from an impersonation session, the body is checked, and every action that
 * went through writes its audit row under its own name.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { STAFF_PERMISSIONS } from "@/lib/auth/permissions-client";

// Nothing here reaches the database; the pool module only has to load.
vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));

let granted = new Set<string>();
let impersonatedBy: number | undefined;
const asked: string[] = [];
const mockLogAction = vi.fn();
vi.mock("@/lib/auth/authorization", () => ({
  requirePermission: async (permission: string) => {
    asked.push(permission);
    return granted.has(permission)
      ? { id: 7, userId: 7, role: "billing", impersonatedBy }
      : null;
  },
  logAction: (...args: unknown[]) => mockLogAction(...args),
}));

vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: vi.fn(async () => "127.0.0.1"),
}));

vi.mock("@/lib/billing/stripe", () => ({ getStripe: () => null }));

const mockApply = vi.fn();
vi.mock("@/lib/admin/referrals", () => ({
  applyReferralAction: (...args: unknown[]) => mockApply(...args),
}));

const { POST } =
  await import("@/app/api/internal/admin/referrals/action/route");

const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/internal/admin/referrals/action", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  granted = new Set([STAFF_PERMISSIONS.GRANT_CREDITS]);
  impersonatedBy = undefined;
  asked.length = 0;
  mockLogAction.mockReset().mockResolvedValue(undefined);
  mockApply
    .mockReset()
    .mockResolvedValue({ ok: true, targetUserId: 3, message: "Done." });
});

describe("POST /api/internal/admin/referrals/action", () => {
  it("acts with GRANT_CREDITS", async () => {
    const res = await post({ action: "hold", referralId: 9 });
    expect(res.status).toBe(200);
    expect(asked).toEqual([STAFF_PERMISSIONS.GRANT_CREDITS]);
    expect(mockApply).toHaveBeenCalledWith(
      expect.objectContaining({ action: "hold", referralId: 9, staffId: 7 }),
    );
  });

  it("refuses a reader who only holds VIEW_BILLING_OVERVIEW", async () => {
    granted = new Set([STAFF_PERMISSIONS.VIEW_BILLING_OVERVIEW]);
    expect((await post({ action: "hold", referralId: 9 })).status).toBe(403);
    expect(mockApply).not.toHaveBeenCalled();
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("refuses an impersonation session", async () => {
    impersonatedBy = 1;
    const res = await post({ action: "reverse", referralId: 9 });
    expect(res.status).toBe(403);
    expect((await res.json()).impersonationBlocked).toBe(true);
    expect(mockApply).not.toHaveBeenCalled();
  });

  it.each([
    [{ action: "delete", referralId: 9 }],
    [{ action: "hold", referralId: "9" }],
    [{ action: "hold", referralId: 0 }],
    [{ action: "hold", referralId: 1.5 }],
    [{ action: "hold" }],
  ])("answers 400 for %o", async (body) => {
    expect((await post(body)).status).toBe(400);
    expect(mockApply).not.toHaveBeenCalled();
  });

  it.each([
    ["hold", "referral.hold"],
    ["release", "referral.release"],
    ["reject", "referral.reject"],
    ["reverse", "referral.reverse"],
    ["disable_code", "referral.disable_code"],
  ])("audits %s as %s against the referrer", async (action, name) => {
    const res = await post({ action, referralId: 9 });
    expect(res.status).toBe(200);
    expect(mockLogAction).toHaveBeenCalledWith(
      7,
      3,
      name,
      "Done.",
      "127.0.0.1",
    );
  });

  it("passes a refusal through with its status and writes no audit row", async () => {
    mockApply.mockResolvedValue({
      ok: false,
      status: 409,
      error: "This referral is paid, so it cannot be rejected.",
    });
    const res = await post({ action: "reject", referralId: 9 });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("cannot be rejected");
    expect(mockLogAction).not.toHaveBeenCalled();
  });
});
