import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ux-flows-11: keys never expired, so a CI credential made once lived forever
 * unaudited. A key can now be given 30, 90 or 365 days, stored in
 * api_keys.expires_at and refused by validateApiKey once that passes, with
 * the same 401 a revoked key gets.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 6, 12, 0, 0);

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));
vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: vi.fn(async (key: string) =>
    key === "FEATURE_API_KEYS" ? true : 25,
  ),
  getSettings: vi.fn(async () => ({
    TERMS_UPDATED_AT: "2020-01-01T00:00:00Z",
    API_KEY_IP_BINDING_ENABLED: false,
  })),
}));
vi.mock("@/lib/billing/plan-limits", () => ({
  getPlanLimitsForPlan: vi.fn(async () => ({ apiRequestsPerDay: 100 })),
  getUserPlanLimits: vi.fn(async () => null),
}));
vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: vi.fn(async () => true),
}));

const { generateApiKey } = await import("@/lib/api/api-keys");
const { authenticateApiKey } = await import("@/lib/api/api-key-auth");
const { parseApiKeyLifetime, describeKeyExpiry } =
  await import("@/lib/api/api-key-lifetime");

function keyRow(expiresAt: Date | null) {
  return {
    key_id: 4,
    user_id: 9,
    name: "ci",
    revoked_at: null,
    expires_at: expiresAt,
    key_hash: "",
    bound_ip: null,
    scopes: null,
    email: "a@example.com",
    user_name: "A",
    tos_accepted_at: "2026-01-01T00:00:00Z",
    disabled_at: null,
    plan: "free",
    role: "user",
    gifted_plan: null,
  };
}

/** The lookup answers with whatever row is stored under the digest it asks for. */
function storeKey(expiresAt: Date | null) {
  mockQuery.mockImplementation(async (sql: string, params: unknown[] = []) => {
    if (sql.includes("SELECT ak.id as key_id")) {
      return { rows: [{ ...keyRow(expiresAt), key_hash: params[0] }] };
    }
    if (sql.includes("SELECT EXISTS")) return { rows: [{ present: false }] };
    return { rows: [] };
  });
}

function bearer(): Request {
  return new Request("https://x.test/api/v3/history", {
    headers: {
      authorization: "Bearer vr_live_key",
      "x-request-id": "req-abcdef12",
    },
  });
}

beforeEach(() => {
  mockQuery.mockReset();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("parseApiKeyLifetime", () => {
  it("takes the offered lifetimes", () => {
    for (const days of [30, 90, 365]) {
      expect(parseApiKeyLifetime(days)).toBe(days);
    }
  });

  it("reads absent, null and never as a key that never expires", () => {
    for (const value of [undefined, null, "never"]) {
      expect(parseApiKeyLifetime(value)).toBeNull();
    }
  });

  it("refuses anything else rather than making the key immortal", () => {
    for (const value of [0, 7, -30, "30", 30.5, "forever", {}, []]) {
      expect(parseApiKeyLifetime(value)).toBeUndefined();
    }
  });
});

describe("describeKeyExpiry", () => {
  it("counts whole days left", () => {
    expect(describeKeyExpiry(new Date(NOW + 12.5 * DAY_MS), NOW)).toBe(
      "expires in 12 days",
    );
    expect(describeKeyExpiry(new Date(NOW + 1 * DAY_MS), NOW)).toBe(
      "expires in 1 day",
    );
  });

  it("says today inside the last day and expired after it", () => {
    expect(describeKeyExpiry(new Date(NOW + 60_000), NOW)).toBe(
      "expires today",
    );
    expect(describeKeyExpiry(new Date(NOW - 1), NOW)).toBe("expired");
  });
});

describe("generateApiKey", () => {
  it("stores now plus 30 days for expiresInDays 30", async () => {
    mockQuery.mockResolvedValue({ rows: [{ id: 1 }] });
    await generateApiKey(9, "ci", 100, undefined, undefined, 30);

    const [sql, params] = mockQuery.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("expires_at");
    expect(sql).toContain("$10::timestamptz");
    expect(params[9]).toEqual(new Date(NOW + 30 * DAY_MS));
  });

  it("stores NULL when no lifetime is given", async () => {
    mockQuery.mockResolvedValue({ rows: [{ id: 1 }] });
    await generateApiKey(9, "ci", 100);
    const [, params] = mockQuery.mock.calls[0] as [string, unknown[]];
    expect(params[9]).toBeNull();
  });
});

describe("an expired key", () => {
  it("gets the standard 401, the one a revoked key gets", async () => {
    storeKey(new Date(NOW - 1000));
    const result = await authenticateApiKey(bearer());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.response.status).toBe(401);
    expect(await result.response.json()).toMatchObject({
      error: "Invalid or revoked API key.",
      code: "INVALID_API_KEY",
    });
  });

  it("still works until the moment it expires", async () => {
    storeKey(new Date(NOW + 1000));
    expect((await authenticateApiKey(bearer())).ok).toBe(true);
  });

  it("is not a thing for a key with no expiry", async () => {
    storeKey(null);
    expect((await authenticateApiKey(bearer())).ok).toBe(true);
  });
});
