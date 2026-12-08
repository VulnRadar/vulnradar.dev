import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { expectSchema, inSpace } from "../../_contract";
import {
  makeCookieStore,
  makeHeaderStore,
} from "../../../internal/auth/_test-harness";

/**
 * Route-level tests for GET /api/v3/auth/me.
 *
 * Mocked at the network/database boundary only (see tests/README.md): the
 * pg pool. getSession runs for real against the mocked pool and a fake
 * next/headers cookie/header store. The bearer-token path's validateApiKey
 * (lib/api/api-keys) is mocked directly -- that module has its own
 * separate test coverage and isn't in scope for this task, matching the
 * precedent in tests/app/api/v3/scan/route.test.ts.
 */

const queries: { sql: string; params: unknown[] }[] = [];

let sessionRow: Record<string, unknown> | null = null;
let userInfoRow: Record<string, unknown> | null = null;
let badgesRows: Record<string, unknown>[] = [];
let giftedRow: Record<string, unknown> | null = null;
let discordRow: Record<string, unknown> | null = null;
let bearerUserRow: Record<string, unknown> | null = null;
let settingsRows: { key: string; value: string }[] = [];

const mockQuery = vi.fn(async (sql: string, params: unknown[] = []) => {
  const s = sql.trim();
  queries.push({ sql: s, params });

  if (s.startsWith("SELECT key, value FROM system_settings"))
    return { rows: settingsRows };
  if (s.startsWith("DELETE FROM sessions WHERE expires_at"))
    return { rows: [] };
  if (s.startsWith("DELETE FROM sessions WHERE id")) return { rows: [] };
  if (s.includes("SELECT s.user_id")) {
    return { rows: sessionRow ? [sessionRow] : [] };
  }
  if (s.includes("onboarding_completed")) {
    return { rows: userInfoRow ? [userInfoRow] : [] };
  }
  if (s.includes("FROM user_badges ub")) {
    return { rows: badgesRows };
  }
  if (s.includes("FROM gifted_subscriptions")) {
    return { rows: giftedRow ? [giftedRow] : [] };
  }
  if (s.includes("FROM discord_connections")) {
    return { rows: discordRow ? [discordRow] : [] };
  }
  if (
    s.startsWith(
      "SELECT totp_enabled, two_factor_method, role, avatar_url, plan, scans_private_by_default FROM users",
    )
  ) {
    return { rows: bearerUserRow ? [bearerUserRow] : [] };
  }
  return { rows: [] };
});

vi.mock("@/lib/database/db", () => ({
  default: {
    query: (sql: string, params?: unknown[]) => mockQuery(sql, params),
  },
}));

const { store: cookieStore, state: cookieState } = makeCookieStore();
const { store: headerStore, state: headerState } = makeHeaderStore();

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => cookieStore),
  headers: vi.fn(async () => headerStore),
}));

const mockValidateApiKey = vi.fn();
vi.mock("@/lib/api/api-keys", () => ({
  validateApiKey: (...args: unknown[]) => mockValidateApiKey(...args),
}));

// The Bearer half's limiter and quota block have their own suite
// (tests/lib/auth/me.test.ts). Replaced here so the faked pool above answers
// only the queries this file is about.
const mockCheckRateLimit = vi.fn();
vi.mock("@/lib/rate-limiting/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limiting/rate-limit")>()),
  checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
}));

const QUOTA = {
  scans: {
    limit: 100,
    used: 3,
    remaining: 97,
    resetsAt: "2026-01-02T00:00:00.000Z",
  },
  requests: {
    limit: 500,
    used: 7,
    remaining: 493,
    resetsAt: "2026-01-02T05:00:00.000Z",
  },
};
const mockBuildQuotaBlock = vi.fn();
vi.mock("@/lib/api/quota", () => ({
  buildQuotaBlock: (...args: unknown[]) => mockBuildQuotaBlock(...args),
}));

const { invalidateSettingsCache } = await import("@/lib/config/runtime-config");
const { GET } = await import("@/app/api/v4/auth/me/route");

function meRequest(headers: Record<string, string> = {}) {
  return new NextRequest("http://localhost/api/v3/auth/me", {
    method: "GET",
    headers,
  });
}

beforeEach(() => {
  mockQuery.mockClear();
  queries.length = 0;
  cookieState.clear();
  headerState.clear();
  mockValidateApiKey.mockReset();
  sessionRow = null;
  userInfoRow = null;
  badgesRows = [];
  giftedRow = null;
  discordRow = null;
  bearerUserRow = null;
  settingsRows = [];
  invalidateSettingsCache();
  mockCheckRateLimit.mockReset();
  mockCheckRateLimit.mockResolvedValue({
    allowed: true,
    remaining: 59,
    retryAfterSeconds: 0,
  });
  mockBuildQuotaBlock.mockReset();
  mockBuildQuotaBlock.mockResolvedValue(QUOTA);
});

/** A distinct key id per test, so the per-key quota cache never carries over. */
let nextKeyId = 1000;
function keyFor(overrides: Record<string, unknown> = {}) {
  return {
    keyId: nextKeyId++,
    keyName: "CI key",
    userId: 5,
    email: "api@example.com",
    userName: "API User",
    dailyLimit: 500,
    scopes: ["scan:read", "scan:write"],
    needsTermsAcceptance: false,
    ...overrides,
  };
}

describe("GET /api/v4/auth/me, and /api/v3/auth/me with a key", () => {
  describe("bearer token path", () => {
    it("rejects an invalid or revoked API key", async () => {
      mockValidateApiKey.mockResolvedValue(null);
      const res = await GET(meRequest({ authorization: "Bearer vr_bad_key" }));
      expect(res.status).toBe(401);
      expect((await res.json()).code).toBe("INVALID_API_KEY");
      expect(mockCheckRateLimit).not.toHaveBeenCalled();
    });

    it("rejects a key that still needs Terms of Service acceptance, with its code", async () => {
      mockValidateApiKey.mockResolvedValue(
        keyFor({ needsTermsAcceptance: true }),
      );
      const res = await GET(
        meRequest({ authorization: "Bearer vr_needs_tos" }),
      );
      expect(res.status).toBe(403);
      expect((await res.json()).code).toBe("TERMS_ACCEPTANCE_REQUIRED");
      expect(mockBuildQuotaBlock).not.toHaveBeenCalled();
    });

    it("answers 429 RATE_LIMITED with a Retry-After once the key's identity checks are spent", async () => {
      const key = keyFor();
      mockValidateApiKey.mockResolvedValue(key);
      mockCheckRateLimit.mockResolvedValue({
        allowed: false,
        remaining: 0,
        retryAfterSeconds: 42,
      });

      const res = await GET(meRequest({ authorization: "Bearer vr_busy" }));

      expect(res.status).toBe(429);
      expect(res.headers.get("Retry-After")).toBe("42");
      expect((await res.json()).code).toBe("RATE_LIMITED");
      expect(mockCheckRateLimit).toHaveBeenCalledWith(
        expect.objectContaining({
          key: `auth-me:${key.keyId}`,
          limit: "authMe",
        }),
      );
      expect(mockBuildQuotaBlock).not.toHaveBeenCalled();
      expect(queries).toHaveLength(0);
    });

    it("adds the key and the quota block to what a key learns about itself", async () => {
      const key = keyFor();
      mockValidateApiKey.mockResolvedValue(key);
      bearerUserRow = { role: "user", plan: "free" };

      const res = await GET(meRequest({ authorization: "Bearer vr_good_key" }));
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.key).toEqual({
        id: key.keyId,
        name: "CI key",
        scopes: ["scan:read", "scan:write"],
      });
      expect(json.quota).toEqual(QUOTA);
      expect(mockBuildQuotaBlock).toHaveBeenCalledWith(5, {
        keyId: key.keyId,
        dailyLimit: 500,
      });
      // The session view's fields stay on the session half.
      expect(json.apiKeys).toBeUndefined();
      expect(json.badges).toBeUndefined();
    });

    it("returns account info for a valid key, with no gift, using the plain plan", async () => {
      mockValidateApiKey.mockResolvedValue(keyFor());
      bearerUserRow = {
        totp_enabled: false,
        two_factor_method: null,
        role: "user",
        avatar_url: null,
        plan: "core_supporter",
      };
      giftedRow = null;

      const res = await GET(meRequest({ authorization: "Bearer vr_good_key" }));
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.userId).toBe(5);
      expect(json.email).toBe("api@example.com");
      expect(json.name).toBe("API User");
      expect(json.plan).toBe("core_supporter");
      // getSession must never run on the bearer path.
      expect(queries.some((q) => q.sql.includes("SELECT s.user_id"))).toBe(
        false,
      );
    });

    it("prefers an active gifted plan over the account's own plan", async () => {
      mockValidateApiKey.mockResolvedValue(keyFor());
      bearerUserRow = {
        totp_enabled: false,
        two_factor_method: null,
        role: "user",
        avatar_url: null,
        plan: "free",
      };
      giftedRow = { plan: "elite_supporter" };

      const res = await GET(meRequest({ authorization: "Bearer vr_good_key" }));
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.plan).toBe("elite_supporter");
    });
  });
});

describe("GET /api/v4/auth/me - the v4 contract", () => {
  const UNLIMITED = {
    ...QUOTA,
    requests: {
      limit: 999999,
      used: 7,
      remaining: 999992,
      resetsAt: QUOTA.requests.resetsAt,
    },
  };

  function goodKey() {
    mockValidateApiKey.mockResolvedValue(keyFor());
    bearerUserRow = { role: "user", plan: "free" };
    mockBuildQuotaBlock.mockResolvedValue(UNLIMITED);
  }

  it("answers the closed Me, unlimited spelled null", async () => {
    goodKey();
    const res = await GET(
      await inSpace(meRequest({ authorization: "Bearer vr_good_key" }), "v4"),
    );
    expect(res.status).toBe(200);
    const json = await expectSchema(res, "Me");
    expect((json.quota as typeof QUOTA).requests).toMatchObject({
      limit: null,
      remaining: null,
    });
  });

  it("projects a /api/v4 request that arrives without the marker", async () => {
    goodKey();
    const res = await GET(
      await inSpace(
        meRequest({ authorization: "Bearer vr_good_key" }),
        "v4 without marker",
      ),
    );
    await expectSchema(res, "Me");
  });

  it("answers the v3 alias with the figures v3 always sent", async () => {
    goodKey();
    const res = await GET(
      await inSpace(
        meRequest({ authorization: "Bearer vr_good_key" }),
        "v3 alias",
      ),
    );
    expect((await res.json()).quota.requests.limit).toBe(999999);
  });

  it("answers a bad key in the envelope with the Bearer challenge", async () => {
    mockValidateApiKey.mockResolvedValue(null);
    const res = await GET(
      await inSpace(meRequest({ authorization: "Bearer vr_bad_key" }), "v4"),
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toBe(
      'Bearer realm="VulnRadar"',
    );
    expect((await expectSchema(res, "Error")).code).toBe("INVALID_API_KEY");
  });
});
