import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  makeCookieStore,
  makeHeaderStore,
  defaultSessionRow,
} from "../_test-harness";
import {
  CONFIG_TERMS_REVISED_AT,
  CONFIG_TERMS_UPDATED_AT,
} from "@/lib/config/config-values";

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
const { AUTH_SESSION_COOKIE_NAME } = await import("@/lib/config/constants");
const { GET } = await import("@/app/api/internal/auth/me/route");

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

describe("GET /api/internal/auth/me, and /api/v3/auth/me without a key", () => {
  describe("session cookie path", () => {
    it("rejects an unauthenticated request", async () => {
      const res = await GET(meRequest());
      expect(res.status).toBe(401);
    });

    it("never takes a key: a Bearer header without a session is still signed out", async () => {
      const res = await GET(meRequest({ authorization: "Bearer vr_good_key" }));
      expect(res.status).toBe(401);
      expect(mockValidateApiKey).not.toHaveBeenCalled();
    });

    it("returns basic account info for a plain session with no extras", async () => {
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      sessionRow = defaultSessionRow({
        user_id: 7,
        email: "user@example.com",
        name: "User",
      });
      userInfoRow = {
        totp_enabled: false,
        two_factor_method: null,
        onboarding_completed: true,
        role: "user",
        avatar_url: null,
        backup_codes: null,
        plan: null,
        subscription_status: null,
        discord_id: null,
      };

      const res = await GET(meRequest());
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.userId).toBe(7);
      expect(json.email).toBe("user@example.com");
      expect(json.totpEnabled).toBe(false);
      expect(json.backupCodesInvalid).toBe(false);
      expect(json.plan).toBe("free");
      expect(json.discordId).toBeNull();
      expect(json.badges).toEqual([]);
    });

    it("flags backup codes as invalid when 2FA is enabled and codes are in the old plaintext format", async () => {
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      sessionRow = defaultSessionRow({ user_id: 7 });
      userInfoRow = {
        totp_enabled: true,
        two_factor_method: "app",
        onboarding_completed: true,
        role: "user",
        avatar_url: null,
        backup_codes: JSON.stringify(["ABCD1234", "EFGH5678"]), // no ":" -> plaintext format
        plan: "free",
        subscription_status: null,
        discord_id: null,
      };

      const res = await GET(meRequest());
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.backupCodesInvalid).toBe(true);
    });
    // The catch path, which had no coverage and used to swallow silently.
    // backup_codes is written as JSON by our own code, so a value that will
    // not parse is a value nobody can redeem; reporting it as fine tells an
    // account with 2FA on that its recovery codes are in order, and it finds
    // out otherwise at the one moment they matter.
    it("flags backup codes as invalid when the stored value cannot be parsed", async () => {
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      sessionRow = defaultSessionRow({ user_id: 7 });
      userInfoRow = {
        totp_enabled: true,
        two_factor_method: "app",
        onboarding_completed: true,
        role: "user",
        avatar_url: null,
        backup_codes: "not even valid json",
        plan: "free",
        subscription_status: null,
        discord_id: null,
      };

      const res = await GET(meRequest());
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.backupCodesInvalid).toBe(true);
    });

    it("does not flag backup codes as invalid when they are real (hashed) codes", async () => {
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      sessionRow = defaultSessionRow({ user_id: 7 });
      userInfoRow = {
        totp_enabled: true,
        two_factor_method: "app",
        onboarding_completed: true,
        role: "user",
        avatar_url: null,
        backup_codes: JSON.stringify([
          "131072:8:1:abcd:ef01",
          "131072:8:1:1234:5678",
        ]),
        plan: "free",
        subscription_status: null,
        discord_id: null,
      };

      const res = await GET(meRequest());
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.backupCodesInvalid).toBe(false);
    });

    it("never inspects backup codes when 2FA is disabled, even if the stored value is malformed", async () => {
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      sessionRow = defaultSessionRow({ user_id: 7 });
      userInfoRow = {
        totp_enabled: false,
        two_factor_method: null,
        onboarding_completed: true,
        role: "user",
        avatar_url: null,
        backup_codes: "not even valid json",
        plan: "free",
        subscription_status: null,
        discord_id: null,
      };

      const res = await GET(meRequest());
      const json = await res.json();

      // Route must not throw / 500 -- the malformed value is only reachable
      // through the totp_enabled-gated branch, which is skipped here.
      expect(res.status).toBe(200);
      expect(json.backupCodesInvalid).toBe(false);
    });

    it("prefers an active gifted plan over the account's own plan and keeps Stripe's status beside it", async () => {
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      sessionRow = defaultSessionRow({ user_id: 7 });
      userInfoRow = {
        totp_enabled: false,
        two_factor_method: null,
        onboarding_completed: true,
        role: "user",
        avatar_url: null,
        backup_codes: null,
        plan: "free",
        subscription_status: "active",
        discord_id: null,
      };
      giftedRow = {
        plan: "pro",
        expires_at: "2027-01-01T00:00:00.000Z",
      };

      const res = await GET(meRequest());
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.plan).toBe("pro");
      // The paid subscription under the gift is still there to switch or
      // cancel, so its status is reported as Stripe has it.
      expect(json.subscriptionStatus).toBe("active");
      expect(json.giftedSubscription).toEqual({
        plan: "pro",
        expiresAt: "2027-01-01T00:00:00.000Z",
      });
    });

    it("prefers the discord_connections row over users.discord_id, and falls back when absent", async () => {
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      sessionRow = defaultSessionRow({ user_id: 7 });
      userInfoRow = {
        totp_enabled: false,
        two_factor_method: null,
        onboarding_completed: true,
        role: "user",
        avatar_url: null,
        backup_codes: null,
        plan: "free",
        subscription_status: null,
        discord_id: "fallback-discord-id",
        discord_username: "signed-up-with-discord",
        discord_avatar_url:
          "https://cdn.discordapp.com/avatars/fallback-discord-id/hash.png",
      };
      discordRow = {
        discord_id: "connected-discord-id",
        discord_username: "someone",
        discord_avatar: "avatarhash",
      };

      const res = await GET(meRequest());
      const json = await res.json();

      expect(json.discordId).toBe("connected-discord-id");
      expect(json.discordUsername).toBe("someone");
      expect(json.discordAvatar).toBe("avatarhash");

      // Signing up with Discord writes the name and avatar onto the users
      // row and never touches discord_connections. discordId already fell
      // back there; the name and avatar did not, so such an account showed
      // in the profile as a nameless, faceless "Connected".
      discordRow = null;
      const res2 = await GET(meRequest());
      const json2 = await res2.json();
      expect(json2.discordId).toBe("fallback-discord-id");
      expect(json2.discordUsername).toBe("signed-up-with-discord");
      expect(json2.discordAvatarUrl).toBe(
        "https://cdn.discordapp.com/avatars/fallback-discord-id/hash.png",
      );
      // The hash column only ever exists on the connection row, so it stays
      // null here rather than being conflated with the whole URL above.
      expect(json2.discordAvatar).toBeNull();
    });

    it("selects the Discord identity columns it reads from the users row", async () => {
      // The columns were written by lib/auth/auth.ts on every Discord
      // sign-up and simply never selected here, which is why the fallback
      // above could not have worked before.
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      sessionRow = defaultSessionRow({ user_id: 7 });
      userInfoRow = {
        totp_enabled: false,
        two_factor_method: null,
        onboarding_completed: true,
        role: "user",
        avatar_url: null,
        backup_codes: null,
        plan: "free",
        subscription_status: null,
        discord_id: null,
      };

      await GET(meRequest());

      const userQuery = queries.find((q) =>
        q.sql.includes("onboarding_completed"),
      );
      expect(userQuery?.sql).toContain("discord_username");
      expect(userQuery?.sql).toContain("discord_avatar_url");
    });

    it("returns the user's badges", async () => {
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      sessionRow = defaultSessionRow({ user_id: 7 });
      userInfoRow = {
        totp_enabled: false,
        two_factor_method: null,
        onboarding_completed: true,
        role: "user",
        avatar_url: null,
        backup_codes: null,
        plan: "free",
        subscription_status: null,
        discord_id: null,
      };
      badgesRows = [
        { id: 1, name: "early-bird", display_name: "Early Bird", priority: 10 },
      ];

      const res = await GET(meRequest());
      const json = await res.json();

      expect(json.badges).toEqual(badgesRows);
    });

    it("returns the admin role for an admin user", async () => {
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      sessionRow = defaultSessionRow({ user_id: 7 });
      userInfoRow = {
        totp_enabled: false,
        two_factor_method: null,
        onboarding_completed: true,
        role: "admin",
        avatar_url: null,
        backup_codes: null,
        plan: "free",
        subscription_status: null,
        discord_id: null,
      };

      const res = await GET(meRequest());
      const json = await res.json();
      expect(json.role).toBe("admin");
    });

    it("returns the shipped terms-of-service default when no admin override exists", async () => {
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      sessionRow = defaultSessionRow({ user_id: 7 });
      userInfoRow = {
        totp_enabled: false,
        two_factor_method: null,
        onboarding_completed: true,
        role: "user",
        avatar_url: null,
        backup_codes: null,
        plan: "free",
        subscription_status: null,
        discord_id: null,
      };
      settingsRows = [];

      const res = await GET(meRequest());
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.termsUpdatedAt).toBe(CONFIG_TERMS_UPDATED_AT);
      expect(json.termsChangeSummary).toEqual(expect.any(String));
      expect(json.termsRevisedAt).toBe(CONFIG_TERMS_REVISED_AT);
      expect(json.termsRevisionSummary).toEqual(expect.any(String));
    });

    it("reflects an admin's database-saved terms update immediately -- no rebuild needed", async () => {
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      sessionRow = defaultSessionRow({ user_id: 7 });
      userInfoRow = {
        totp_enabled: false,
        two_factor_method: null,
        onboarding_completed: true,
        role: "user",
        avatar_url: null,
        backup_codes: null,
        plan: "free",
        subscription_status: null,
        discord_id: null,
      };
      settingsRows = [
        { key: "TERMS_UPDATED_AT", value: "2026-09-01" },
        {
          key: "TERMS_CHANGE_SUMMARY",
          value: "Added a new data retention clause.",
        },
      ];

      const res = await GET(meRequest());
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.termsUpdatedAt).toBe("2026-09-01");
      expect(json.termsChangeSummary).toBe(
        "Added a new data retention clause.",
      );
      expect(json.termsRevisedAt).toBe(CONFIG_TERMS_REVISED_AT);
    });

    // The Developer tab gates its Create button on this number, so it has to
    // be the one POST /keys enforces: the live, admin-editable setting for
    // the resolved plan, not the catalog's shipped default.
    describe("apiKeys, the live per-plan key limit", () => {
      function signIn(row: Record<string, unknown>) {
        cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
        sessionRow = defaultSessionRow({ user_id: 7 });
        userInfoRow = {
          totp_enabled: false,
          two_factor_method: null,
          onboarding_completed: true,
          avatar_url: null,
          backup_codes: null,
          subscription_status: null,
          discord_id: null,
          role: "user",
          plan: "free",
          ...row,
        };
      }

      const billingOn = (extra: { key: string; value: string }[] = []) => [
        { key: "BILLING_ENABLED", value: "true" },
        { key: "BILLING_FREE_API_KEYS", value: "2" },
        { key: "BILLING_PLAN_CHANGES_EFFECTIVE_DATE", value: "2026-01-01" },
        { key: "BILLING_PRO_API_KEYS", value: "7" },
        { key: "BILLING_TEAM_API_KEYS", value: "11" },
        { key: "BILLING_BUSINESS_API_KEYS", value: "-1" },
        ...extra,
      ];

      it("is -1 (unlimited) when billing is off", async () => {
        signIn({ plan: "pro" });
        settingsRows = [{ key: "BILLING_ENABLED", value: "false" }];
        const json = await (await GET(meRequest())).json();
        expect(json.apiKeys).toBe(-1);
      });

      it("reads an admin's edited limit for the account's own plan", async () => {
        signIn({ plan: "pro" });
        settingsRows = billingOn();
        const json = await (await GET(meRequest())).json();
        expect(json.apiKeys).toBe(7);
      });

      it("follows a higher gifted plan", async () => {
        signIn({ plan: "free" });
        giftedRow = { plan: "team", expires_at: "2099-01-01" };
        settingsRows = billingOn();
        const json = await (await GET(meRequest())).json();
        expect(json.apiKeys).toBe(11);
      });

      it("gives a staff account on the free plan the Pro floor", async () => {
        signIn({ plan: "free", role: "admin" });
        settingsRows = billingOn();
        const json = await (await GET(meRequest())).json();
        expect(json.apiKeys).toBe(7);
      });

      it("reports the schedule interval the plan allows", async () => {
        signIn({ plan: "pro" });
        settingsRows = billingOn();
        const json = await (await GET(meRequest())).json();
        expect(json.scheduleMinIntervalHours).toBe(24);
      });

      it("reports 1 (hourly) as the schedule interval with billing off", async () => {
        signIn({ plan: "pro" });
        settingsRows = [{ key: "BILLING_ENABLED", value: "false" }];
        const json = await (await GET(meRequest())).json();
        expect(json.scheduleMinIntervalHours).toBe(1);
      });

      it("carries the plan-change notice before the effective date", async () => {
        signIn({ plan: "free" });
        settingsRows = [
          { key: "BILLING_ENABLED", value: "true" },
          { key: "BILLING_PLAN_CHANGES_EFFECTIVE_DATE", value: "2999-01-01" },
        ];
        const json = await (await GET(meRequest())).json();
        expect(json.planChangeNotice).toEqual({
          effectiveDate: "2999-01-01",
          historyRetentionDays: 183,
        });
      });

      it("carries no plan-change notice once the effective date has passed", async () => {
        signIn({ plan: "free" });
        settingsRows = billingOn();
        const json = await (await GET(meRequest())).json();
        expect(json.planChangeNotice).toBeNull();
      });

      it("ignores a stored -1: no plan is unlimited, so the shipped number applies", async () => {
        signIn({ plan: "business" });
        settingsRows = billingOn();
        const json = await (await GET(meRequest())).json();
        expect(json.apiKeys).toBe(100);
      });
    });
  });
});
