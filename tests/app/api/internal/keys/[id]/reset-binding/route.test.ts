/**
 * Route-level tests for POST /api/v3/keys/[id]/reset-binding (tests-2).
 *
 * @/lib/api/api-keys is NOT mocked: resetApiKeyBinding's real SQL scopes the
 * UPDATE to the caller's own live key, and the 404 case asserts the params it
 * sends, so a dropped user_id predicate fails here rather than in production.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

const mockQuery = vi.fn();
// The recipient's saved language, mocked at the lookup so it neither
// consumes a queued query nor hides which language reached the builder.
const mockResolveLocale = vi.hoisted(() => vi.fn(async (_r: unknown) => "de"));
vi.mock("@/lib/i18n/recipient-locale", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/i18n/recipient-locale")>()),
  resolveRecipientLocale: mockResolveLocale,
}));

vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: vi.fn(async () => "127.0.0.1"),
  getUserAgent: vi.fn(async () => "vitest"),
}));

const mockSendNotificationEmail = vi.fn();
vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: (...args: unknown[]) =>
    mockSendNotificationEmail(...args),
}));

const mockEmitAuditEvent = vi.fn();
vi.mock("@/lib/audit/record", () => ({
  emitAuditEvent: (...args: unknown[]) => mockEmitAuditEvent(...args),
}));

const { POST } =
  await import("@/app/api/internal/keys/[id]/reset-binding/route");

function params(id = "42") {
  return { params: Promise.resolve({ id }) };
}

function postRequest() {
  return new NextRequest("http://localhost/api/v3/keys/42/reset-binding", {
    method: "POST",
  });
}

const RESET_SQL =
  "UPDATE api_keys SET bound_ip = NULL WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL RETURNING id, key_prefix, name";

beforeEach(() => {
  mockQuery.mockReset();
  mockEmitAuditEvent.mockReset();
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({ userId: 7, email: "owner@example.com" });
  mockSendNotificationEmail.mockReset();
  mockSendNotificationEmail.mockResolvedValue(true);
});

describe("POST /api/v3/keys/[id]/reset-binding", () => {
  it("rejects an unauthenticated request before touching the database", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await POST(postRequest(), params());
    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it.each(["not-a-number", "12abc", "99999999999"])(
    "rejects the malformed key id %s before touching the database",
    async (id) => {
      const res = await POST(postRequest(), params(id));
      expect(res.status).toBe(400);
      expect(mockQuery).not.toHaveBeenCalled();
    },
  );

  it("answers 404 when the key is not the caller's, and sends nothing", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await POST(postRequest(), params("42"));

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("Key not found or already revoked");
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(mockQuery.mock.calls[0]).toEqual([RESET_SQL, [42, 7]]);
    expect(mockSendNotificationEmail).not.toHaveBeenCalled();
  });

  it("clears the binding and mails the owner a notice naming the key", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 42, key_prefix: "vr_live_ab12", name: "CI runner" }],
    });

    const res = await POST(postRequest(), params("42"));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    await vi.waitFor(() =>
      expect(mockSendNotificationEmail).toHaveBeenCalledTimes(1),
    );
    const call = mockSendNotificationEmail.mock.calls[0][0];
    expect(call.userId).toBe(7);
    expect(call.userEmail).toBe("owner@example.com");
    expect(call.type).toBe("api_keys");
    expect(JSON.stringify(call.emailContent)).toContain("CI runner");
    // In the key owner's saved language, by their id.
    expect(mockResolveLocale).toHaveBeenCalledWith({ userId: 7 });
    expect(call.emailContent.locale).toBe("de");
    // The name comes back from the scoped UPDATE itself: no second read of the
    // key. The email also reads the saved settings, for its support address.
    const keyQueries = mockQuery.mock.calls.filter(([sql]) =>
      String(sql).includes("api_keys"),
    );
    expect(keyQueries).toEqual([[RESET_SQL, [42, 7]]]);
  });

  it("records the reset as the owner's own action on that key", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 42, key_prefix: "vr_live_ab12", name: "CI runner" }],
    });

    await POST(postRequest(), params("42"));

    expect(mockEmitAuditEvent).toHaveBeenCalledTimes(1);
    expect(mockEmitAuditEvent).toHaveBeenCalledWith({
      event: "api_key.binding_reset",
      adminId: 7,
      targetUserId: 7,
      targetRef: 42,
      ip: "127.0.0.1",
      metadata: { keyPrefix: "vr_live_ab12", name: "CI runner" },
    });
  });

  it("records nothing when the key is not the caller's", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    await POST(postRequest(), params("42"));
    expect(mockEmitAuditEvent).not.toHaveBeenCalled();
  });
});
