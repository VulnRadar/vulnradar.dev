/**
 * Route-level tests for POST (heartbeat) at /api/v3/admin/activity. Auth is
 * the shared requireStaff helper (staff hierarchy >= support, honoring
 * ENFORCE_STAFF_2FA). Only getSession and the database are mocked.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: vi.fn(async () => "127.0.0.1"),
}));

const { POST } = await import("@/app/api/internal/admin/activity/route");

// requireStaff does its own SELECT role, totp_enabled FROM users WHERE id=$1.
// totp_enabled: true so passesTwoFactorEnforcement short-circuits before
// ever calling getSetting("ENFORCE_STAFF_2FA").
function queueRole(role: string | null) {
  mockQuery.mockResolvedValueOnce({
    rows: role ? [{ role, totp_enabled: true }] : [],
  });
}

function postRequest(body?: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v3/admin/activity", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({ userId: 1 });
});

describe("POST /api/v3/admin/activity (heartbeat)", () => {
  it("requires authentication", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await POST(postRequest({ section: "dashboard" }));
    expect(res.status).toBe(403);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects when the session's user no longer exists", async () => {
    queueRole(null);
    const res = await POST(postRequest({ section: "dashboard" }));
    expect(res.status).toBe(403);
  });

  it("rejects a plain user (below support tier)", async () => {
    queueRole("user");
    const res = await POST(postRequest({ section: "dashboard" }));
    expect(res.status).toBe(403);
  });

  it("accepts a support-tier heartbeat and upserts staff_activity", async () => {
    queueRole("support");
    mockQuery.mockResolvedValueOnce({
      rows: [{ user_id: 1, last_heartbeat: "now", current_section: "users" }],
    });
    const res = await POST(postRequest({ section: "users" }));
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.activity.is_active).toBe(true);
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it("falls back to the default section when the body is missing/invalid JSON", async () => {
    queueRole("moderator");
    mockQuery.mockResolvedValueOnce({
      rows: [
        { user_id: 1, last_heartbeat: "now", current_section: "dashboard" },
      ],
    });
    const req = new NextRequest("http://localhost/api/v3/admin/activity", {
      method: "POST",
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    const upsertParams = mockQuery.mock.calls[1][1] as unknown[];
    expect(upsertParams[1]).toBe("dashboard");
  });
});
