/**
 * POST /api/internal/admin/trials/extra: only GRANT_PREMIUM allows another
 * trial, never from an impersonation session, the body is checked, a refusal
 * (a second extra) passes through unaudited, and a grant is audited with its
 * reason.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { STAFF_PERMISSIONS } from "@/lib/auth/permissions-client";
import { EXTRA_TRIAL_REASON_MAX } from "@/lib/admin/trial-extra-shared";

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

const mockGrant = vi.fn();
vi.mock("@/lib/admin/trial-extra", () => ({
  grantExtraTrial: (...args: unknown[]) => mockGrant(...args),
}));

const { POST } = await import("@/app/api/internal/admin/trials/extra/route");

const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/internal/admin/trials/extra", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  granted = new Set([STAFF_PERMISSIONS.GRANT_PREMIUM]);
  impersonatedBy = undefined;
  asked.length = 0;
  mockLogAction.mockReset().mockResolvedValue(undefined);
  mockGrant.mockReset().mockResolvedValue({ ok: true });
});

describe("POST /api/internal/admin/trials/extra", () => {
  it("allows the extra with GRANT_PREMIUM and audits it with the reason", async () => {
    const res = await post({ userId: 3, reason: "  Card was declined  " });
    expect(res.status).toBe(200);
    expect(asked).toEqual([STAFF_PERMISSIONS.GRANT_PREMIUM]);
    expect(mockGrant).toHaveBeenCalledWith({
      userId: 3,
      staffId: 7,
      reason: "Card was declined",
    });
    expect(mockLogAction).toHaveBeenCalledWith(
      7,
      3,
      "trial.extra_granted",
      "Allowed one more free trial. Reason: Card was declined",
      "127.0.0.1",
    );
  });

  it("refuses support, which does not hold GRANT_PREMIUM", async () => {
    granted = new Set([
      STAFF_PERMISSIONS.VIEW_USERS,
      STAFF_PERMISSIONS.VIEW_BILLING_OVERVIEW,
    ]);
    expect((await post({ userId: 3, reason: "why" })).status).toBe(403);
    expect(mockGrant).not.toHaveBeenCalled();
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("refuses an impersonation session", async () => {
    impersonatedBy = 1;
    const res = await post({ userId: 3, reason: "why" });
    expect(res.status).toBe(403);
    expect((await res.json()).impersonationBlocked).toBe(true);
    expect(mockGrant).not.toHaveBeenCalled();
  });

  it.each([
    [{ userId: "3", reason: "why" }],
    [{ userId: 0, reason: "why" }],
    [{ userId: 1.5, reason: "why" }],
    [{ reason: "why" }],
    [{ userId: 3 }],
    [{ userId: 3, reason: "   " }],
    [{ userId: 3, reason: 5 }],
    [{ userId: 3, reason: "x".repeat(EXTRA_TRIAL_REASON_MAX + 1) }],
  ])("answers 400 for %o", async (body) => {
    expect((await post(body)).status).toBe(400);
    expect(mockGrant).not.toHaveBeenCalled();
  });

  it("refuses a second extra with the reason and writes no audit row", async () => {
    mockGrant.mockResolvedValue({
      ok: false,
      status: 409,
      error:
        "This person was already allowed one more trial. It can be granted once.",
    });
    const res = await post({ userId: 3, reason: "again" });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/granted once/);
    expect(mockLogAction).not.toHaveBeenCalled();
  });
});
