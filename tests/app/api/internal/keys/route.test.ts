/**
 * Route-level tests for GET/POST /api/v3/keys.
 *
 * @/lib/api/api-keys is NOT mocked: generateApiKey and getUserApiKeys are
 * thin wrappers around pool.query sitting at the DB boundary, and the whole
 * point of testing ownership/limits here is to prove the real SQL and the
 * real cap/plan-limit logic run, not a copy of it pasted into the test. Only
 * pool.query, getSession, outbound email, and the Next.js-runtime-only
 * getClientIp/getUserAgent (which need a real request scope this unit test
 * doesn't have) are mocked.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

const mockQuery = vi.fn();
// generateApiKey serializes a CAPPED create behind a per-user advisory lock,
// so that path runs on a pooled client rather than on the pool itself. The
// client forwards the real statement to the same mockQuery every expectation
// here queues against; BEGIN, the lock and COMMIT are transaction plumbing
// with no result worth queueing, so they are answered locally instead of
// consuming a queued row.
const TX_PLUMBING = /^(BEGIN|COMMIT|ROLLBACK)$|pg_advisory_xact_lock/i;
const mockConnect = vi.fn(async () => ({
  query: async (...args: unknown[]) => {
    if (TX_PLUMBING.test(String(args[0] ?? "").trim())) {
      return { rows: [], rowCount: 0 };
    }
    return mockQuery(...(args as [string, unknown[]?]));
  },
  release: vi.fn(),
}));

vi.mock("@/lib/database/db", () => ({
  default: {
    query: (...args: unknown[]) => mockQuery(...args),
    connect: () => mockConnect(),
  },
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

// getUserPlanLimits (lib/billing/plan-limits.ts) is real: only its two DB
// touch points are mocked, matching how the rest of the config-resolver
// wiring in this codebase is tested. Default plan is pro
// (apiKeys: 3), which reproduces every existing test's original flat-3
// assumption without changing them.
const mockGetSetting = vi.fn();
// getSettings resolves from the real registry defaults rather than
// hand-copied numbers, so these tests can't silently drift from what the
// registry actually ships (matching the "prove the real cap logic runs"
// approach this suite already uses for getUserApiKeys/generateApiKey).
async function resolveFromRegistry(keys: string[]) {
  const { SETTINGS_REGISTRY } = await import("@/lib/config/registry");
  return Object.fromEntries(
    keys.map((k) => [
      k,
      SETTINGS_REGISTRY[k as keyof typeof SETTINGS_REGISTRY].default,
    ]),
  );
}
vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: (...args: unknown[]) => mockGetSetting(...args),
  getSettings: (keys: string[]) => resolveFromRegistry(keys),
}));

const mockGetUserPlan = vi.fn();
vi.mock("@/lib/rate-limiting/daily-limits", async (importOriginal) => {
  // Only getUserPlan is replaced. lib/api/api-keys.ts also imports
  // resolveEffectivePlan from here to derive a key's live daily limit, and
  // that is pure policy over a row -- re-implementing it in a mock would be
  // testing a copy of it.
  const actual =
    await importOriginal<typeof import("@/lib/rate-limiting/daily-limits")>();
  return {
    ...actual,
    getUserPlan: (...args: unknown[]) => mockGetUserPlan(...args),
  };
});

// Key creation is rate limited (AUDIT-012#auth-08). Mocked so the limiter's
// own pool.query calls don't consume entries from this suite's ordered queue;
// the limit itself is asserted in its own tests below.
const mockCheckRateLimit = vi.fn();
vi.mock("@/lib/rate-limiting/rate-limit", () => ({
  checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
  RATE_LIMITS: { login: { limit: "login" } },
}));

const mockEmitAuditEvent = vi.fn();
vi.mock("@/lib/audit/record", () => ({
  emitAuditEvent: (...args: unknown[]) => mockEmitAuditEvent(...args),
}));

const { GET, POST } = await import("@/app/api/internal/keys/route");

function postRequest(body: unknown) {
  return new NextRequest("http://localhost/api/v3/keys", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

// Flush the setImmediate the POST handler uses to fire the notification
// email without blocking the response.
async function flushSetImmediate() {
  await new Promise((resolve) => setImmediate(resolve));
}

function existingKeyRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    key_prefix: "vr_live_aaaaaaaa",
    name: "Old key",
    daily_limit: 25,
    created_at: new Date().toISOString(),
    last_used_at: null,
    revoked_at: null,
    usage_today: 0,
    ...overrides,
  };
}

beforeEach(() => {
  mockCheckRateLimit.mockReset();
  mockCheckRateLimit.mockResolvedValue({
    allowed: true,
    remaining: 4,
    retryAfterSeconds: 0,
  });
  mockQuery.mockReset();
  mockEmitAuditEvent.mockReset();
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({ userId: 7, email: "owner@example.com" });
  mockSendNotificationEmail.mockReset();
  mockSendNotificationEmail.mockResolvedValue(undefined);
  mockGetSetting.mockReset();
  // Every feature switch on, and the 4.0 plan-changes date behind us: the
  // numbers below are the new plans' own, not the pre-4.0 floor's.
  mockGetSetting.mockImplementation(async (key: string) =>
    key === "BILLING_PLAN_CHANGES_EFFECTIVE_DATE" ? "2026-01-01" : true,
  );
  mockGetUserPlan.mockReset();
  mockGetUserPlan.mockResolvedValue("pro");
  process.env.API_KEY_ENCRYPTION_KEY = "a".repeat(64);
});

describe("GET /api/v3/keys", () => {
  it("rejects an unauthenticated request before touching the database", async () => {
    mockGetSession.mockResolvedValue(null);

    const res = await GET();

    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("returns only the session user's own keys", async () => {
    // daily_limit is the one field NOT returned as stored. api_keys
    // .daily_limit is a creation-time snapshot no billing path updates, so
    // enforcement resolves the owner's current plan instead -- and this
    // listing has to report the same number, or the profile's "12 of 25
    // today" meter contradicts the limit the API is applying. The stored 25
    // here is the stale free-plan value; the caller is on pro.
    const row = existingKeyRow({ daily_limit: 25 });
    mockQuery.mockResolvedValueOnce({ rows: [row] });

    const res = await GET();
    const json = await res.json();

    expect(res.status).toBe(200);
    const { BILLING_PRO_API_REQUESTS_PER_DAY: liveLimit } =
      await resolveFromRegistry(["BILLING_PRO_API_REQUESTS_PER_DAY"]);
    expect(json.keys).toEqual([{ ...row, daily_limit: liveLimit }]);
    expect(liveLimit).not.toBe(25);

    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("ak.user_id = $1");
    expect(params).toEqual([7]);
  });
});

describe("POST /api/v3/keys - creation rate limit", () => {
  // AUDIT-012#auth-08: an API key outlives the session that minted it (both
  // "sign out everywhere" and a password change clear sessions and
  // device_trust and neither touches api_keys), and minting one had no
  // limiter at all.
  it("refuses with 429 and mints nothing once the limiter trips", async () => {
    mockCheckRateLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 300,
    });

    const res = await POST(postRequest({ name: "CI" }));

    expect(res.status).toBe(429);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("keys the limiter on the user and the client IP", async () => {
    mockGetUserPlan.mockResolvedValue("free");
    mockQuery.mockResolvedValue({ rows: [] });

    await POST(postRequest({ name: "CI" }));

    expect(mockCheckRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({
        key: expect.stringContaining("keys-create:7"),
      }),
    );
  });
});

describe("POST /api/v3/keys", () => {
  it("rejects an unauthenticated request before touching the database", async () => {
    mockGetSession.mockResolvedValue(null);

    const res = await POST(postRequest({ name: "CI" }));

    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  /**
   * Settings-wiring regression: FEATURE_API_KEYS is a registry-backed
   * deployment-wide kill switch. It used to resolve into a dead
   * FEATURES.API_KEYS object nothing ever read, so an admin disabling API
   * keys in /admin had zero effect. This proves the live (mocked) value
   * actually gates key creation.
   */
  it("rejects key creation when FEATURE_API_KEYS is disabled", async () => {
    mockGetSetting.mockImplementation(async (key: string) =>
      key === "FEATURE_API_KEYS" ? false : true,
    );

    const res = await POST(postRequest({ name: "CI" }));
    const json = await res.json();

    expect(res.status).toBe(403);
    expect(json.error).toMatch(/disabled/i);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("creates a key with the free plan's daily limit and returns raw_key once", async () => {
    // billing: dailyLimit now comes from the same getUserPlanLimits() call
    // already made for the active-key-count check (plan-limits.ts, which
    // resolves the live, admin-configurable per-plan value), not a second
    // hand-rolled "SELECT plan" query, so the plan comes from the mocked
    // getUserPlan rather than a queued pool.query row.
    mockGetUserPlan.mockResolvedValue("free");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // getUserApiKeys (existing)
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 5,
          key_prefix: "vr_live_bbbbbbbb",
          name: "CI",
          daily_limit: 25,
          created_at: new Date().toISOString(),
        },
      ],
    }); // INSERT

    const res = await POST(postRequest({ name: "CI" }));
    const json = await res.json();

    expect(res.status).toBe(201);
    expect(typeof json.key.raw_key).toBe("string");
    expect(json.key.raw_key.startsWith("vr_live_")).toBe(true);

    const insertParams = mockQuery.mock.calls[1][1];
    expect(insertParams[4]).toBe("CI"); // name
    expect(insertParams[5]).toBe(100); // free plan's daily limit

    await flushSetImmediate();
    expect(mockSendNotificationEmail).toHaveBeenCalledTimes(1);
    const emailCall = mockSendNotificationEmail.mock.calls[0][0];
    expect(emailCall.userId).toBe(7);
    expect(emailCall.type).toBe("api_keys");

    // The prefix and name only: the secret never reaches the audit log.
    expect(mockEmitAuditEvent).toHaveBeenCalledTimes(1);
    expect(mockEmitAuditEvent).toHaveBeenCalledWith({
      event: "api_key.created",
      adminId: 7,
      targetUserId: 7,
      targetRef: 5,
      ip: "127.0.0.1",
      metadata: { keyPrefix: "vr_live_bbbbbbbb", name: "CI" },
    });
    expect(JSON.stringify(mockEmitAuditEvent.mock.calls)).not.toContain(
      json.key.raw_key,
    );
  });

  it("carries the active-key cap into the INSERT, so a lost race cannot exceed it", async () => {
    // Counting keys in the route and inserting in generateApiKey is
    // check-then-act: two requests that both read the same count before
    // either writes both pass the gate, and the account ends up holding more
    // live keys than its plan allows. The cap goes down with the write now.
    mockGetUserPlan.mockResolvedValue("free"); // apiKeys: 1
    mockQuery.mockResolvedValueOnce({ rows: [] }); // getUserApiKeys
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 8,
          key_prefix: "vr_live_cccccccc",
          name: "CI",
          daily_limit: 25,
          created_at: new Date().toISOString(),
        },
      ],
    });

    await POST(postRequest({ name: "CI" }));

    const [sql, params] = mockQuery.mock.calls[1];
    expect(sql).toContain("INSERT INTO api_keys");
    // Matching the route's own definition of an active key, which
    // getUserApiKeys applies in JavaScript rather than in SQL.
    expect(sql).toContain("WHERE user_id = $1 AND revoked_at IS NULL");
    expect(params[8]).toBe(1);
  });

  it("stores the chosen lifetime as expires_at (ux-flows-11)", async () => {
    mockGetUserPlan.mockResolvedValue("free");
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 9, key_prefix: "vr_live_dddddddd", name: "CI" }],
    });
    const before = Date.now();

    const res = await POST(postRequest({ name: "CI", expiresInDays: 90 }));

    expect(res.status).toBe(201);
    const [sql, params] = mockQuery.mock.calls[1];
    expect(sql).toContain("expires_at");
    const stored = (params[9] as Date).getTime();
    const ninetyDays = 90 * 24 * 60 * 60 * 1000;
    expect(stored).toBeGreaterThanOrEqual(before + ninetyDays);
    expect(stored).toBeLessThanOrEqual(Date.now() + ninetyDays);
  });

  it("refuses a lifetime it does not offer, and creates nothing", async () => {
    const res = await POST(postRequest({ name: "CI", expiresInDays: 7 }));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("expiresInDays");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("answers a refusal from inside the INSERT the way the count answers it", async () => {
    mockGetUserPlan.mockResolvedValue("free");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // getUserApiKeys, still under
    mockQuery.mockResolvedValueOnce({ rows: [] }); // the guard refused

    const res = await POST(postRequest({ name: "CI" }));
    const json = await res.json();

    // Not a 500 from spreading an undefined row.
    expect(res.status).toBe(400);
    expect(json.error).toContain("Rotate an existing key instead");
    expect(mockEmitAuditEvent).not.toHaveBeenCalled();
  });

  it("binds a null cap when billing is off, so the guard always holds", async () => {
    // No plan is unlimited any more (Team caps at 25); the cap is only absent
    // with billing off, or before the plan-changes date for a plan whose
    // pre-4.0 floor was -1.
    mockGetSetting.mockImplementation(async (key: string) =>
      key === "BILLING_ENABLED" ? false : true,
    );
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 9,
          key_prefix: "vr_live_dddddddd",
          name: "CI",
          daily_limit: 999999,
          created_at: new Date().toISOString(),
        },
      ],
    });

    await POST(postRequest({ name: "CI" }));

    expect(mockQuery.mock.calls[1][1][8]).toBeNull();
  });

  it("binds a team account's own cap of 25 while the pre-4.0 floor is off", async () => {
    mockGetUserPlan.mockResolvedValue("team");
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 9,
          key_prefix: "vr_live_dddddddd",
          name: "CI",
          daily_limit: 20000,
          created_at: new Date().toISOString(),
        },
      ],
    });

    await POST(postRequest({ name: "CI" }));

    expect(mockQuery.mock.calls[1][1][8]).toBe(25);
  });

  it("binds no cap for a team account before the plan-changes date, when its pre-4.0 floor was unlimited", async () => {
    mockGetSetting.mockImplementation(async (key: string) =>
      key === "BILLING_PLAN_CHANGES_EFFECTIVE_DATE" ? "2999-01-01" : true,
    );
    mockGetUserPlan.mockResolvedValue("team");
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 9,
          key_prefix: "vr_live_dddddddd",
          name: "CI",
          daily_limit: 20000,
          created_at: new Date().toISOString(),
        },
      ],
    });

    await POST(postRequest({ name: "CI" }));

    expect(mockQuery.mock.calls[1][1][8]).toBeNull();
  });

  it("gives a team account its own daily limit", async () => {
    mockGetUserPlan.mockResolvedValue("team");
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 6,
          key_prefix: "vr_live_cccccccc",
          name: "Default",
          daily_limit: 999999,
          created_at: new Date().toISOString(),
        },
      ],
    });

    await POST(postRequest({}));

    const insertParams = mockQuery.mock.calls[1][1];
    expect(insertParams[4]).toBe("Default"); // no name supplied
    expect(insertParams[5]).toBe(20000);
  });

  it("blocks creation once the caller already has the 10 active keys Pro allows", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: Array.from({ length: 10 }, (_, i) => existingKeyRow({ id: i + 1 })),
    });

    const res = await POST(postRequest({ name: "Eleventh" }));
    const json = await res.json();

    expect(res.status).toBe(400);
    expect(json.error).toContain("up to 10 API keys");
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("blocks creation on the free plan once the caller already has its one allowed key", async () => {
    mockGetUserPlan.mockResolvedValue("free");
    mockQuery.mockResolvedValueOnce({ rows: [existingKeyRow({ id: 1 })] });

    const res = await POST(postRequest({ name: "Second" }));
    const json = await res.json();

    expect(res.status).toBe(400);
    expect(json.error).toContain("up to 1 API keys");
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("does not cap key creation when billing is disabled", async () => {
    // Only BILLING_ENABLED is off here; FEATURE_API_KEYS (the route's own
    // separate kill switch) stays enabled -- these are two independent
    // settings and a test for one must not silently flip the other.
    mockGetSetting.mockImplementation(async (key: string) =>
      key === "BILLING_ENABLED" ? false : true,
    );
    mockQuery.mockResolvedValueOnce({
      rows: [
        existingKeyRow({ id: 1 }),
        existingKeyRow({ id: 2 }),
        existingKeyRow({ id: 3 }),
        existingKeyRow({ id: 4 }),
      ],
    });
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 9,
          key_prefix: "vr_live_ffffffff",
          name: "Fifth",
          daily_limit: 999999,
          created_at: new Date().toISOString(),
        },
      ],
    });

    const res = await POST(postRequest({ name: "Fifth" }));

    expect(res.status).toBe(201);
    // getUserPlan is never called: getUserPlanLimits short-circuits on the
    // billing-disabled check before it would need the caller's plan.
    expect(mockGetUserPlan).not.toHaveBeenCalled();

    const insertParams = mockQuery.mock.calls[1][1];
    expect(insertParams[5]).toBe(999999); // billing off -> unlimited sentinel
  });

  it("does not count revoked keys toward the active-key cap", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        existingKeyRow({ id: 1, revoked_at: new Date().toISOString() }),
        existingKeyRow({ id: 2 }),
      ],
    });
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 7,
          key_prefix: "vr_live_dddddddd",
          name: "Third active",
          daily_limit: 100,
          created_at: new Date().toISOString(),
        },
      ],
    });

    const res = await POST(postRequest({ name: "Third active" }));

    expect(res.status).toBe(201);
  });

  it("truncates an overlong name to 100 characters", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 8,
          key_prefix: "vr_live_eeeeeeee",
          name: "x".repeat(100),
          daily_limit: 100,
          created_at: new Date().toISOString(),
        },
      ],
    });

    await POST(postRequest({ name: "x".repeat(150) }));

    const insertParams = mockQuery.mock.calls[1][1];
    expect(insertParams[4]).toHaveLength(100);
  });

  describe("scoping: key creation defaults", () => {
    it("defaults a new key to scan:write + scan:read (not scan:delete) when scopes aren't specified", async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] });
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: 10,
            key_prefix: "vr_live_11111111",
            name: "CI",
            daily_limit: 25,
            created_at: new Date().toISOString(),
            scopes: ["scan:write", "scan:read"],
          },
        ],
      });

      await POST(postRequest({ name: "CI" }));

      const insertParams = mockQuery.mock.calls[1][1];
      expect(JSON.parse(insertParams[7])).toEqual(["scan:write", "scan:read"]);
    });

    it("honors an explicit scopes array, including scan:delete when the caller actually wants it", async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] });
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: 11,
            key_prefix: "vr_live_22222222",
            name: "Admin tool",
            daily_limit: 25,
            created_at: new Date().toISOString(),
            scopes: ["scan:write", "scan:read", "scan:delete"],
          },
        ],
      });

      await POST(
        postRequest({
          name: "Admin tool",
          scopes: ["scan:write", "scan:read", "scan:delete"],
        }),
      );

      const insertParams = mockQuery.mock.calls[1][1];
      expect(JSON.parse(insertParams[7])).toEqual([
        "scan:write",
        "scan:read",
        "scan:delete",
      ]);
    });

    it("rejects an empty scopes array instead of silently creating a no-access key", async () => {
      const res = await POST(postRequest({ name: "Useless", scopes: [] }));
      const json = await res.json();

      expect(res.status).toBe(400);
      expect(json.error).toContain("at least one scope");
      expect(mockQuery).not.toHaveBeenCalled();
    });

    it("rejects an unknown scope string", async () => {
      const res = await POST(
        postRequest({
          name: "Bad",
          scopes: ["scan:write", "admin:delete-everything"],
        }),
      );
      const json = await res.json();

      expect(res.status).toBe(400);
      expect(json.error).toContain("scopes must be an array");
      expect(mockQuery).not.toHaveBeenCalled();
    });
  });
});
