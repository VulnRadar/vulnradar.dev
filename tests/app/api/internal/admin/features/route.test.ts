/**
 * Route-level tests for POST /api/v3/admin/features (access_rules,
 * security_alerts, system_settings, broadcast). The database is mocked;
 * `requireAdmin()` (lib/auth/authorization.ts) runs for real so the
 * admin-only role gate is actually exercised, not assumed. Only
 * `getSession` is mocked (network/DB boundary sits inside requireAdmin's
 * own `pool.query`), and `logAction` is spied via importOriginal so the
 * rest of lib/auth/authorization.ts stays real.
 *
 * The registry-based validation in lib/config/registry.ts (isSettingKey /
 * validateSettingValue) is NOT mocked — this suite exists specifically to
 * prove a value that fails its registry constraint is rejected before it
 * ever reaches the database.
 */
import { afterEach, describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { CONFIG_BROADCAST_RESEND_COOLDOWN_MINUTES } from "@/lib/config/config-values";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

const mockLogAction = vi.fn();
vi.mock("@/lib/auth/authorization", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/auth/authorization")>();
  return {
    ...actual,
    logAction: (...args: unknown[]) => mockLogAction(...args),
  };
});

vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: vi.fn(async () => "127.0.0.1"),
}));

const mockSendEmail = vi.fn();
const mockIsEmailConfigured = vi.fn();
vi.mock("@/lib/email/email", async (importOriginal) => ({
  sendEmail: (...args: unknown[]) => mockSendEmail(...args),
  isEmailConfigured: () => mockIsEmailConfigured(),
  // The real one: it is pure, and it builds the preview line these tests read.
  broadcastPreheader: (
    await importOriginal<typeof import("@/lib/email/email")>()
  ).broadcastPreheader,
}));

// The rate limiter reads and writes the same mocked pool, and its queries
// would eat responses queued for the route's own. Mocked so each test controls
// exactly one thing.
const mockCheckRateLimit = vi.fn();
vi.mock("@/lib/rate-limiting/rate-limit", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/rate-limiting/rate-limit")>();
  return {
    ...actual,
    checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
  };
});

const mockInvalidateSettingsCache = vi.fn();
const mockGetSettings = vi.fn();
vi.mock("@/lib/config/runtime-config", () => ({
  invalidateSettingsCache: (...args: unknown[]) =>
    mockInvalidateSettingsCache(...args),
  getSettings: (...args: unknown[]) => mockGetSettings(...args),
}));

const { POST } = await import("@/app/api/internal/admin/features/route");
const routeModule = await import("@/app/api/internal/admin/features/route");

function postRequest(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v3/admin/features", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** Queue requireAdmin's own role lookup as the next query response. */
function queueRole(role: string | null) {
  mockQuery.mockResolvedValueOnce({
    rows: role ? [{ id: 1, role }] : [],
  });
}

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSession.mockReset();
  mockLogAction.mockReset();
  mockSendEmail.mockReset();
  mockSendEmail.mockResolvedValue(undefined);
  mockIsEmailConfigured.mockReset();
  mockIsEmailConfigured.mockReturnValue(true);
  mockCheckRateLimit.mockReset();
  mockCheckRateLimit.mockResolvedValue({
    allowed: true,
    remaining: 9,
    retryAfterSeconds: 0,
  });
  mockInvalidateSettingsCache.mockReset();
  mockGetSession.mockResolvedValue({ userId: 1 });
});

describe("POST /api/v3/admin/features — authorization", () => {
  it("rejects an unauthenticated caller", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await POST(
      postRequest({ section: "access_rules", action: "list" }),
    );
    expect(res.status).toBe(401);
    // requireAdmin short-circuits before any of the route's own queries.
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a support-tier caller (this route is admin-only, not staff-only)", async () => {
    queueRole("support");
    const res = await POST(
      postRequest({ section: "access_rules", action: "list" }),
    );
    expect(res.status).toBe(401);
  });

  it("rejects a moderator (moderator has many other admin permissions, but not this route)", async () => {
    queueRole("moderator");
    const res = await POST(
      postRequest({ section: "system_settings", action: "list" }),
    );
    expect(res.status).toBe(401);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("allows an admin through the gate", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // access_rules list
    const res = await POST(
      postRequest({ section: "access_rules", action: "list" }),
    );
    expect(res.status).toBe(200);
  });

  it("only exports POST", () => {
    const mod = routeModule as unknown as Record<string, unknown>;
    expect(mod.GET).toBeUndefined();
    expect(mod.PUT).toBeUndefined();
    expect(mod.PATCH).toBeUndefined();
    expect(mod.DELETE).toBeUndefined();
  });
});

describe("POST /api/v3/admin/features — access_rules", () => {
  it("creates a rule and audit-logs it", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({
      rows: [
        { id: 5, rule_type: "block", value_type: "ip", ip_address: "1.2.3.4" },
      ],
    });
    const res = await POST(
      postRequest({
        section: "access_rules",
        action: "create",
        rule_type: "block",
        value_type: "ip",
        ip_address: "1.2.3.4",
        description: "bad actor",
        reason: "abuse",
      }),
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.rule.id).toBe(5);
    expect(mockLogAction).toHaveBeenCalledWith(
      1,
      null,
      "access_rule_created",
      expect.any(String),
      "127.0.0.1",
    );
  });

  it("lists rules", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 1 }] });
    const res = await POST(
      postRequest({ section: "access_rules", action: "list" }),
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.rules).toHaveLength(1);
  });

  it("deletes an existing rule and audit-logs it", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({
      rows: [{ ip_address: "1.2.3.4", value_type: "ip" }],
    }); // lookup
    mockQuery.mockResolvedValueOnce({ rows: [] }); // delete
    const res = await POST(
      postRequest({ section: "access_rules", action: "delete", id: 9 }),
    );
    expect(res.status).toBe(200);
    expect(mockLogAction).toHaveBeenCalledWith(
      1,
      null,
      "access_rule_deleted",
      expect.any(String),
      "127.0.0.1",
    );
  });

  it("does not audit-log deleting a rule that was already gone", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // lookup: not found
    mockQuery.mockResolvedValueOnce({ rows: [] }); // delete (no-op)
    const res = await POST(
      postRequest({ section: "access_rules", action: "delete", id: 999 }),
    );
    expect(res.status).toBe(200);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("rejects an update with no whitelisted columns", async () => {
    queueRole("admin");
    const res = await POST(
      postRequest({
        section: "access_rules",
        action: "update",
        id: 3,
        some_random_column: "x",
      }),
    );
    expect(res.status).toBe(400);
    // Only requireAdmin's own role lookup ran — no update was attempted.
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it.each(["10/8", "999.1.1.1", "10.0.0.0/33", "example.com", ""])(
    "refuses to create an ip rule whose value %j no matcher can read",
    async (value) => {
      // The matcher ignores a value it cannot parse rather than failing every
      // scan closed, so storing one made an inert rule that looked live.
      queueRole("admin");
      const res = await POST(
        postRequest({
          section: "access_rules",
          action: "create",
          rule_type: "blacklist",
          value_type: "ip",
          ip_address: value,
        }),
      );
      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch(/CIDR range/);
      expect(
        mockQuery.mock.calls.some(([sql]) =>
          String(sql).includes("INSERT INTO access_rules"),
        ),
      ).toBe(false);
    },
  );

  it("accepts an IPv6 range for an ip rule", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 6 }] });
    const res = await POST(
      postRequest({
        section: "access_rules",
        action: "create",
        rule_type: "blacklist",
        value_type: "ip",
        ip_address: "2001:db8::/32",
      }),
    );
    expect(res.status).toBe(200);
  });

  it("refuses to change an ip rule's value to one no matcher can read", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [{ value_type: "ip" }] });
    const res = await POST(
      postRequest({
        section: "access_rules",
        action: "update",
        id: 3,
        ip_address: "10.0.0.0/40",
      }),
    );
    expect(res.status).toBe(400);
    expect(
      mockQuery.mock.calls.some(([sql]) =>
        String(sql).includes("UPDATE access_rules"),
      ),
    ).toBe(false);
  });

  const OWNER_DESCRIPTION = "Blocked by the verified owner of example.com.";

  it("refuses a staff rule the description an owner's block carries", async () => {
    // A refusal would name that rule BLOCKED_BY_OWNER to every scanner.
    queueRole("admin");
    const res = await POST(
      postRequest({
        section: "access_rules",
        action: "create",
        rule_type: "blacklist",
        value_type: "url",
        ip_address: "example.com",
        description: OWNER_DESCRIPTION,
      }),
    );
    expect(res.status).toBe(400);
    expect(
      mockQuery.mock.calls.some(([sql]) =>
        String(sql).includes("INSERT INTO access_rules"),
      ),
    ).toBe(false);
  });

  it.each([
    [
      "writing an owner's description onto a staff rule",
      "Added by staff",
      OWNER_DESCRIPTION,
    ],
    ["rewriting an owner's description", OWNER_DESCRIPTION, "Added by staff"],
  ])("refuses %s", async (_label, current, next) => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [{ description: current }] });
    const res = await POST(
      postRequest({
        section: "access_rules",
        action: "update",
        id: 3,
        description: next,
      }),
    );
    expect(res.status).toBe(400);
    expect(
      mockQuery.mock.calls.some(([sql]) =>
        String(sql).includes("UPDATE access_rules"),
      ),
    ).toBe(false);
  });

  it("still lets staff change their own rule's description", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [{ description: "Old" }] });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // UPDATE
    const res = await POST(
      postRequest({
        section: "access_rules",
        action: "update",
        id: 3,
        description: "New",
      }),
    );
    expect(res.status).toBe(200);
  });

  it("updates an allowed column and audit-logs it", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // UPDATE
    const res = await POST(
      postRequest({
        section: "access_rules",
        action: "update",
        id: 3,
        is_active: false,
      }),
    );
    expect(res.status).toBe(200);
    expect(mockLogAction).toHaveBeenCalledWith(
      1,
      null,
      "access_rule_updated",
      expect.stringContaining("3"),
      "127.0.0.1",
    );
  });
});

describe("POST /api/v3/admin/features — security_alerts", () => {
  it("lists alerts", async () => {
    queueRole("admin");
    // The header counts are issued first, then the page.
    mockQuery.mockResolvedValueOnce({ rows: [] }); // unresolved counts
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 1, severity: "high" }] });
    const res = await POST(
      postRequest({ section: "security_alerts", action: "list" }),
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.alerts).toHaveLength(1);
    // The panel names the account an alert concerns before offering to block it.
    const sql = String(mockQuery.mock.calls[2][0]);
    expect(sql).toMatch(/JOIN users u ON u\.id = sa\.user_id/);
    expect(sql).toMatch(/u\.email AS user_email/);
    // Without the flag every alert is listed, resolved or not.
    expect(sql).not.toContain("resolved_at IS NULL");
  });

  // bug-ui-admin-6: the panel fetched the newest 100 alerts of any kind and
  // dropped the resolved ones itself, so an unresolved alert older than 100
  // resolved ones never arrived and the header said "All clear" over it.
  describe("the unresolved view", () => {
    async function list(body: Record<string, unknown>) {
      queueRole("admin");
      mockQuery.mockResolvedValueOnce({
        rows: [
          { severity: "critical", n: 2 },
          { severity: "low", n: 5 },
        ],
      });
      mockQuery.mockResolvedValueOnce({
        rows: Array.from({ length: 3 }, (_, i) => ({ id: i + 1 })),
      });
      const res = await POST(
        postRequest({ section: "security_alerts", action: "list", ...body }),
      );
      return {
        res,
        json: await res.json(),
        countSql: String(mockQuery.mock.calls[1][0]),
        countParams: mockQuery.mock.calls[1][1] as unknown[],
        listSql: String(mockQuery.mock.calls[2][0]),
        listParams: mockQuery.mock.calls[2][1] as unknown[],
      };
    }

    it("filters on resolved_at in SQL when unresolved_only is set", async () => {
      const { res, listSql } = await list({ unresolved_only: true });
      expect(res.status).toBe(200);
      expect(listSql).toContain("AND sa.resolved_at IS NULL");
    });

    it("counts every unresolved alert by severity for the header, whatever the page", async () => {
      const { json, countSql } = await list({
        unresolved_only: true,
        severity: "high",
        limit: 2,
      });
      expect(countSql).toContain("WHERE sa.resolved_at IS NULL");
      // The severity filter narrows the list, never the header counts.
      expect(countSql).not.toContain("sa.severity =");
      expect(json.unresolved).toEqual({
        total: 7,
        critical: 2,
        high: 0,
        medium: 0,
        low: 5,
      });
    });

    it("asks for one row past the page and reports it as hasMore", async () => {
      const { json, listParams } = await list({ limit: 2, offset: 4 });
      expect(listParams.slice(-2)).toEqual([3, 4]);
      expect(json.alerts).toHaveLength(2);
      expect(json.hasMore).toBe(true);
    });

    it("reports no more when the page is not full", async () => {
      const { json } = await list({ limit: 5 });
      expect(json.alerts).toHaveLength(3);
      expect(json.hasMore).toBe(false);
    });

    it("scopes the counts to a user when the list is", async () => {
      const { countSql, countParams } = await list({ user_id: 9 });
      expect(countSql).toContain("AND sa.user_id = $1");
      expect(countParams).toEqual([9]);
    });

    it("refuses an offset that is not a whole number", async () => {
      queueRole("admin");
      const res = await POST(
        postRequest({
          section: "security_alerts",
          action: "list",
          offset: "abc",
        }),
      );
      expect(res.status).toBe(400);
    });
  });

  it("resolves an alert and audit-logs it", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({
      rows: [{ alert_type: "brute_force", severity: "high" }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // UPDATE
    const res = await POST(
      postRequest({
        section: "security_alerts",
        action: "resolve",
        id: 4,
        action_taken: "banned ip",
      }),
    );
    expect(res.status).toBe(200);
    expect(mockLogAction).toHaveBeenCalledWith(
      1,
      null,
      "security_alert_resolved",
      expect.stringContaining("high"),
      "127.0.0.1",
    );
  });
});

describe("POST /api/v3/admin/features — system_settings", () => {
  it("gets a stored value", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [{ value: "5" }] });
    const res = await POST(
      postRequest({
        section: "system_settings",
        action: "get",
        key: "RATE_LIMIT_LOGIN_ATTEMPTS",
      }),
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.value).toBe("5");
  });

  it("lists settings", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await POST(
      postRequest({ section: "system_settings", action: "list" }),
    );
    expect(res.status).toBe(200);
  });

  it("sets a valid registry value, invalidates the cache, and audit-logs it", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [{ value: "5" }] }); // oldResult
    mockQuery.mockResolvedValueOnce({ rows: [] }); // upsert
    const res = await POST(
      postRequest({
        section: "system_settings",
        action: "set",
        key: "RATE_LIMIT_LOGIN_ATTEMPTS",
        value: 10,
      }),
    );
    expect(res.status).toBe(200);
    expect(mockInvalidateSettingsCache).toHaveBeenCalledTimes(1);
    expect(mockLogAction).toHaveBeenCalledWith(
      1,
      null,
      "system_setting_changed",
      expect.stringContaining("10"),
      "127.0.0.1",
      { key: "RATE_LIMIT_LOGIN_ATTEMPTS", from: "5", to: "10" },
    );
    // The value bound to the upsert is the validated, coerced string form.
    // calls[0] = requireAdmin's role lookup, [1] = oldResult SELECT, [2] = upsert.
    const upsertParams = mockQuery.mock.calls[2][1] as unknown[];
    expect(upsertParams[1]).toBe("10");
  });

  // The owner turned maintenance off, the row "false" stayed, and the panel
  // called the shipped default a customisation.
  describe("saving exactly the shipped default", () => {
    const sqlOf = () => mockQuery.mock.calls.map(([sql]) => String(sql));
    async function save(key: string, value: unknown, old: string) {
      queueRole(key === "APP_URL" ? "super_admin" : "admin");
      mockQuery.mockResolvedValueOnce({ rows: [{ value: old }] });
      mockQuery.mockResolvedValueOnce({ rows: [] });
      const res = await POST(
        postRequest({ section: "system_settings", action: "set", key, value }),
      );
      expect(res.status).toBe(200);
      return res.json();
    }

    afterEach(() => vi.unstubAllEnvs());

    it("deletes the row, says so, and still audits the change", async () => {
      vi.stubEnv("MAINTENANCE_MODE", "");
      const json = await save("MAINTENANCE_MODE", false, "true");
      expect(json).toEqual({ success: true, stored: false });
      expect(sqlOf()).toContain("DELETE FROM system_settings WHERE key = $1");
      expect(sqlOf().join()).not.toContain("INSERT INTO system_settings");
      expect(mockInvalidateSettingsCache).toHaveBeenCalledTimes(1);
      expect(mockLogAction).toHaveBeenCalledTimes(1);
    });

    it("stores it when the environment says otherwise, because the row is what wins", async () => {
      vi.stubEnv("MAINTENANCE_MODE", "true");
      const json = await save("MAINTENANCE_MODE", false, "true");
      expect(json).toEqual({ success: true, stored: true });
      expect(sqlOf().join()).toContain("INSERT INTO system_settings");
      expect(sqlOf().join()).not.toContain("DELETE FROM system_settings");
    });

    it("deletes it when the environment sets the same value or an invalid one", async () => {
      vi.stubEnv("RATE_LIMIT_LOGIN_ATTEMPTS", "5");
      expect(await save("RATE_LIMIT_LOGIN_ATTEMPTS", "5", "10")).toEqual({
        success: true,
        stored: false,
      });
      mockQuery.mockReset();
      vi.stubEnv("RATE_LIMIT_LOGIN_ATTEMPTS", "lots");
      expect(await save("RATE_LIMIT_LOGIN_ATTEMPTS", "5", "10")).toEqual({
        success: true,
        stored: false,
      });
    });

    it("keeps an APP_URL row, whose absence falls back to the request's own origin", async () => {
      const { SETTINGS_REGISTRY } = await import("@/lib/config/registry");
      vi.stubEnv("APP_URL", "");
      vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
      const json = await save(
        "APP_URL",
        SETTINGS_REGISTRY.APP_URL.default,
        "https://old.example",
      );
      expect(json).toEqual({ success: true, stored: true });
    });
  });

  describe("AI_MODEL", () => {
    beforeEach(() => {
      vi.stubEnv("AI_BASE_URL", "https://api.openai.com/v1");
      vi.stubEnv("AI_API_KEY", "sk-not-for-the-browser");
      vi.stubEnv("AI_MODEL", "from-env");
    });
    afterEach(() => vi.unstubAllEnvs());

    const save = (value: string) =>
      POST(
        postRequest({
          section: "system_settings",
          action: "set",
          key: "AI_MODEL",
          value,
        }),
      );

    it("refuses something that is not a model ID", async () => {
      queueRole("admin");
      const res = await save("gpt 5; drop");
      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch(/not a model ID/);
      expect(mockQuery).toHaveBeenCalledTimes(1);
    });

    it("saves a typed ID the catalog does not list", async () => {
      queueRole("admin");
      mockQuery.mockResolvedValue({ rows: [] });
      const res = await save("vendor/some-model:free");
      expect(await res.json()).toEqual({ success: true, stored: true });
    });

    it("goes back to the environment's model when emptied", async () => {
      queueRole("admin");
      mockQuery.mockResolvedValue({ rows: [] });
      const res = await save("");
      expect(await res.json()).toEqual({ success: true, stored: false });
    });

    it("tells the settings page what to offer, and no key or address", async () => {
      queueRole("admin");
      mockGetSettings.mockResolvedValueOnce({ AI_MODEL: "from-env" });
      mockQuery.mockResolvedValueOnce({ rows: [] });
      const text = await (
        await POST(
          postRequest({ section: "system_settings", action: "effective" }),
        )
      ).text();
      const json = JSON.parse(text);
      expect(json.effective.AI_MODEL).toBe("");
      expect(json.aiModel.provider).toBe("OpenAI");
      expect(json.aiModel.fallback).toBe("from-env");
      expect(json.aiModel.models.length).toBeGreaterThan(1);
      expect(text).not.toContain("sk-not-for-the-browser");
      expect(text).not.toContain("api.openai.com");
    });
  });

  it("refuses to save a compiled (build-tier) value, which nothing would read", async () => {
    queueRole("admin");
    const res = await POST(
      postRequest({
        section: "system_settings",
        action: "set",
        key: "APP_NAME",
        value: "Renamed",
      }),
    );
    const json = await res.json();
    expect(res.status).toBe(400);
    expect(json.error).toMatch(/CONFIG_APP_NAME/);
    // Only requireAdmin's role lookup: no SELECT, no upsert, no audit row.
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("still saves APP_URL, the one build-tier key read live", async () => {
    queueRole("super_admin");
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await POST(
      postRequest({
        section: "system_settings",
        action: "set",
        key: "APP_URL",
        value: "https://scanner.example.com",
      }),
    );
    expect(res.status).toBe(200);
    expect(mockInvalidateSettingsCache).toHaveBeenCalledTimes(1);
  });

  // The saved APP_URL decides where every OAuth sign-in returns to. Links
  // that carry a token no longer read it, but an admin still may not repoint
  // the site's URL on their own, and the value has to be an origin.
  describe("APP_URL", () => {
    function saveAppUrl(value: string) {
      return POST(
        postRequest({
          section: "system_settings",
          action: "set",
          key: "APP_URL",
          value,
        }),
      );
    }

    function upserts() {
      return mockQuery.mock.calls.filter(([sql]) =>
        String(sql).includes("INSERT INTO system_settings"),
      );
    }

    it("refuses an admin's save with 403 and audits the attempt", async () => {
      queueRole("admin");
      const res = await saveAppUrl("https://evil.example");
      expect(res.status).toBe(403);
      expect((await res.json()).error).toMatch(/super admin/i);
      expect(upserts()).toEqual([]);
      expect(mockInvalidateSettingsCache).not.toHaveBeenCalled();
      expect(mockLogAction).toHaveBeenCalledTimes(1);
      expect(mockLogAction).toHaveBeenCalledWith(
        1,
        null,
        "system_setting_refused",
        expect.stringContaining('"APP_URL"'),
        "127.0.0.1",
      );
    });

    it("refuses an admin's reset with 403 and audits it", async () => {
      queueRole("admin");
      const res = await POST(
        postRequest({
          section: "system_settings",
          action: "reset",
          key: "APP_URL",
        }),
      );
      expect(res.status).toBe(403);
      expect(
        mockQuery.mock.calls.some(([sql]) =>
          String(sql).includes("DELETE FROM system_settings"),
        ),
      ).toBe(false);
      expect(mockLogAction).toHaveBeenCalledWith(
        1,
        null,
        "system_setting_refused",
        expect.stringContaining("reset"),
        "127.0.0.1",
      );
    });

    it("rejects a TERMS_REVISED_AT value that is not a real calendar date", async () => {
      queueRole("admin");
      const res = await POST(
        postRequest({
          section: "system_settings",
          action: "set",
          key: "TERMS_REVISED_AT",
          value: "2026-13-01",
        }),
      );
      const json = await res.json();
      expect(res.status).toBe(400);
      expect(json.error).toMatch(/Terms last revised/);
      expect(mockQuery).toHaveBeenCalledTimes(1);
    });

    it("accepts a valid TERMS_UPDATED_AT date, invalidates the cache, and audit-logs it", async () => {
      queueRole("admin");
      mockQuery.mockResolvedValueOnce({ rows: [{ value: "2026-03-16" }] }); // oldResult
      mockQuery.mockResolvedValueOnce({ rows: [] }); // upsert
      const res = await POST(
        postRequest({
          section: "system_settings",
          action: "set",
          key: "TERMS_UPDATED_AT",
          value: "2026-09-01",
        }),
      );
      expect(res.status).toBe(200);
      expect(mockInvalidateSettingsCache).toHaveBeenCalledTimes(1);
      const upsertParams = mockQuery.mock.calls[2][1] as unknown[];
      expect(upsertParams[1]).toBe("2026-09-01");
    });

    it.each([
      ["a path", "https://x.example/path"],
      ["a user name and password", "https://user:pw@x.example"],
      ["a user name", "https://user@x.example"],
      ["plain http on a public host", "http://x.example"],
      ["a query", "https://x.example/?next=/admin"],
      ["a fragment", "https://x.example/#top"],
      ["another scheme", "ftp://x.example"],
    ])("refuses a super admin's value with %s (400)", async (_label, value) => {
      queueRole("super_admin");
      const res = await saveAppUrl(value);
      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch(/APP_URL/);
      expect(upserts()).toEqual([]);
      expect(mockLogAction).not.toHaveBeenCalled();
    });

    it.each([
      ["https://x.example", "https://x.example"],
      ["https://x.example/", "https://x.example"],
      ["http://localhost:3000", "http://localhost:3000"],
      ["http://127.0.0.1:3000", "http://127.0.0.1:3000"],
    ])("saves a super admin's %s as %s", async (value, stored) => {
      queueRole("super_admin");
      mockQuery.mockResolvedValueOnce({ rows: [] }); // oldResult
      mockQuery.mockResolvedValueOnce({ rows: [] }); // upsert
      const res = await saveAppUrl(value);
      expect(res.status).toBe(200);
      expect(upserts()).toHaveLength(1);
      expect((upserts()[0][1] as unknown[])[1]).toBe(stored);
      expect(mockLogAction).toHaveBeenCalledWith(
        1,
        null,
        "system_setting_changed",
        expect.stringContaining(stored),
        "127.0.0.1",
        { key: "APP_URL", from: "(not set)", to: stored },
      );
    });
  });

  // The provider staff SSO trusts decides which staff account an ID token
  // signs into. An admin who could point the issuer at a provider of their
  // own could mint a token for the super admin's address and sign in as them.
  describe.each([
    "STAFF_OIDC_ISSUER_URL",
    "STAFF_OIDC_CLIENT_ID",
    "STAFF_OIDC_CLIENT_SECRET",
  ])("%s", (key) => {
    it("refuses a save by an admin with 403 and audits the attempt", async () => {
      queueRole("admin");
      const res = await POST(
        postRequest({
          section: "system_settings",
          action: "set",
          key,
          value: "https://idp.attacker.example",
        }),
      );
      expect(res.status).toBe(403);
      expect(
        mockQuery.mock.calls.some(([sql]) =>
          String(sql).includes("INSERT INTO system_settings"),
        ),
      ).toBe(false);
      expect(mockLogAction).toHaveBeenCalledWith(
        1,
        null,
        "system_setting_refused",
        expect.stringContaining(`"${key}"`),
        "127.0.0.1",
      );
    });

    it("refuses a reset by an admin with 403", async () => {
      queueRole("admin");
      const res = await POST(
        postRequest({ section: "system_settings", action: "reset", key }),
      );
      expect(res.status).toBe(403);
      expect(
        mockQuery.mock.calls.some(([sql]) =>
          String(sql).includes("DELETE FROM system_settings"),
        ),
      ).toBe(false);
    });
  });

  // Turning this on lets staff SSO trust an address the provider never said
  // was verified, so an ordinary admin account taken over must not be enough.
  describe("STAFF_OIDC_ACCEPT_MISSING_EMAIL_VERIFIED", () => {
    const KEY = "STAFF_OIDC_ACCEPT_MISSING_EMAIL_VERIFIED";

    function upserts() {
      return mockQuery.mock.calls.filter(([sql]) =>
        String(sql).includes("INSERT INTO system_settings"),
      );
    }

    it("refuses a save by an admin with 403 and audits the attempt", async () => {
      queueRole("admin");
      const res = await POST(
        postRequest({
          section: "system_settings",
          action: "set",
          key: KEY,
          value: true,
        }),
      );
      expect(res.status).toBe(403);
      expect((await res.json()).error).toMatch(/super admin/i);
      expect(upserts()).toEqual([]);
      expect(mockInvalidateSettingsCache).not.toHaveBeenCalled();
      expect(mockLogAction).toHaveBeenCalledWith(
        1,
        null,
        "system_setting_refused",
        expect.stringContaining(`"${KEY}"`),
        "127.0.0.1",
      );
    });

    it("refuses a reset by an admin with 403 and audits it", async () => {
      queueRole("admin");
      const res = await POST(
        postRequest({ section: "system_settings", action: "reset", key: KEY }),
      );
      expect(res.status).toBe(403);
      expect(
        mockQuery.mock.calls.some(([sql]) =>
          String(sql).includes("DELETE FROM system_settings"),
        ),
      ).toBe(false);
      expect(mockLogAction).toHaveBeenCalledWith(
        1,
        null,
        "system_setting_refused",
        expect.stringContaining("reset"),
        "127.0.0.1",
      );
    });

    it("saves a super admin's change and audits it with both values", async () => {
      queueRole("super_admin");
      mockQuery.mockResolvedValueOnce({ rows: [{ value: "false" }] }); // old
      mockQuery.mockResolvedValueOnce({ rows: [] }); // upsert
      const res = await POST(
        postRequest({
          section: "system_settings",
          action: "set",
          key: KEY,
          value: true,
        }),
      );
      expect(res.status).toBe(200);
      expect((upserts()[0][1] as unknown[])[1]).toBe("true");
      expect(mockLogAction).toHaveBeenCalledWith(
        1,
        null,
        "system_setting_changed",
        `Changed "${KEY}" from "false" to "true"`,
        "127.0.0.1",
        { key: KEY, from: "false", to: "true" },
      );
    });

    it("leaves an ordinary runtime setting to any admin", async () => {
      queueRole("admin");
      mockQuery.mockResolvedValueOnce({ rows: [] });
      mockQuery.mockResolvedValueOnce({ rows: [] });
      const res = await POST(
        postRequest({
          section: "system_settings",
          action: "set",
          key: "ENFORCE_STAFF_2FA",
          value: true,
        }),
      );
      expect(res.status).toBe(200);
    });
  });

  describe("credentials", () => {
    const SECRET = "oidc-client-secret-value-7f3a";

    it("effective reports whether a secret is stored, never the secret", async () => {
      queueRole("admin");
      mockGetSettings.mockResolvedValueOnce({
        STAFF_OIDC_CLIENT_SECRET: SECRET,
        ADMIN_ALERT_WEBHOOK_SECRET: "",
        RATE_LIMIT_LOGIN_ATTEMPTS: 5,
      });
      mockQuery.mockResolvedValueOnce({
        rows: [{ key: "STAFF_OIDC_CLIENT_SECRET" }],
      });
      const res = await POST(
        postRequest({ section: "system_settings", action: "effective" }),
      );
      const text = await res.text();
      expect(res.status).toBe(200);
      expect(text).not.toContain(SECRET);
      const json = JSON.parse(text);
      expect(json.secretsSet).toEqual(["STAFF_OIDC_CLIENT_SECRET"]);
      expect(json.effective).not.toHaveProperty("STAFF_OIDC_CLIENT_SECRET");
      expect(json.effective).not.toHaveProperty("ADMIN_ALERT_WEBHOOK_SECRET");
      expect(json.effective.RATE_LIMIT_LOGIN_ATTEMPTS).toBe(5);
      expect(json.overridden).toEqual(["STAFF_OIDC_CLIENT_SECRET"]);
    });

    it("get and list do not return a stored secret", async () => {
      queueRole("admin");
      mockQuery.mockResolvedValueOnce({ rows: [{ value: SECRET }] });
      const got = await POST(
        postRequest({
          section: "system_settings",
          action: "get",
          key: "STAFF_OIDC_CLIENT_SECRET",
        }),
      );
      const gotText = await got.text();
      expect(gotText).not.toContain(SECRET);
      expect(JSON.parse(gotText)).toEqual({ value: null, isSet: true });

      queueRole("admin");
      mockQuery.mockResolvedValueOnce({
        rows: [
          { key: "ADMIN_ALERT_WEBHOOK_SECRET", value: SECRET },
          { key: "RATE_LIMIT_LOGIN_ATTEMPTS", value: "5" },
        ],
      });
      const listed = await POST(
        postRequest({ section: "system_settings", action: "list" }),
      );
      const listText = await listed.text();
      expect(listText).not.toContain(SECRET);
      expect(JSON.parse(listText).settings).toEqual([
        { key: "ADMIN_ALERT_WEBHOOK_SECRET", value: null, isSet: true },
        { key: "RATE_LIMIT_LOGIN_ATTEMPTS", value: "5" },
      ]);
    });

    it("setting a secret stores it but keeps both values out of the audit log", async () => {
      queueRole("super_admin");
      mockQuery.mockResolvedValueOnce({ rows: [{ value: "old-secret-0001" }] });
      mockQuery.mockResolvedValueOnce({ rows: [] });
      const res = await POST(
        postRequest({
          section: "system_settings",
          action: "set",
          key: "STAFF_OIDC_CLIENT_SECRET",
          value: SECRET,
        }),
      );
      expect(res.status).toBe(200);
      const upsertParams = mockQuery.mock.calls[2][1] as unknown[];
      expect(upsertParams[1]).toBe(SECRET);
      const message = mockLogAction.mock.calls[0][3] as string;
      expect(message).toContain("STAFF_OIDC_CLIENT_SECRET");
      expect(message).not.toContain(SECRET);
      expect(message).not.toContain("old-secret-0001");
    });

    it("resetting a secret keeps the old value out of the audit log", async () => {
      queueRole("admin");
      mockQuery.mockResolvedValueOnce({ rows: [{ value: SECRET }] });
      mockQuery.mockResolvedValueOnce({ rows: [] });
      const res = await POST(
        postRequest({
          section: "system_settings",
          action: "reset",
          key: "ADMIN_ALERT_WEBHOOK_SECRET",
        }),
      );
      expect(res.status).toBe(200);
      const message = mockLogAction.mock.calls[0][3] as string;
      expect(message).toContain("ADMIN_ALERT_WEBHOOK_SECRET");
      expect(message).not.toContain(SECRET);
    });

    it("files a credential's change as structured metadata with no value in it", async () => {
      queueRole("super_admin");
      mockQuery.mockResolvedValueOnce({ rows: [{ value: "old-secret-0001" }] });
      mockQuery.mockResolvedValueOnce({ rows: [] });
      await POST(
        postRequest({
          section: "system_settings",
          action: "set",
          key: "STAFF_OIDC_CLIENT_SECRET",
          value: SECRET,
        }),
      );
      expect(mockLogAction.mock.calls[0][5]).toEqual({
        key: "STAFF_OIDC_CLIENT_SECRET",
        masked: true,
      });
    });
  });

  describe("the four incident switches", () => {
    it("file a change as config.incident_switch_changed with both values", async () => {
      queueRole("admin");
      mockQuery.mockResolvedValueOnce({ rows: [{ value: "false" }] }); // old
      mockQuery.mockResolvedValueOnce({ rows: [] }); // upsert
      const res = await POST(
        postRequest({
          section: "system_settings",
          action: "set",
          key: "MAINTENANCE_MODE",
          value: true,
        }),
      );
      expect(res.status).toBe(200);
      expect(mockLogAction).toHaveBeenCalledTimes(1);
      expect(mockLogAction).toHaveBeenCalledWith(
        1,
        null,
        "config.incident_switch_changed",
        undefined,
        "127.0.0.1",
        { switch: "MAINTENANCE_MODE", from: "false", to: "true" },
      );
    });

    it.each([
      "MAINTENANCE_MODE",
      "PAUSE_SIGNUPS",
      "PAUSE_LOGINS",
      "PAUSE_SCANNING",
    ])("file a reset of %s the same way", async (key) => {
      queueRole("admin");
      mockQuery.mockResolvedValueOnce({ rows: [{ value: "true" }] }); // old
      mockQuery.mockResolvedValueOnce({ rows: [] }); // DELETE
      const res = await POST(
        postRequest({ section: "system_settings", action: "reset", key }),
      );
      expect(res.status).toBe(200);
      expect(mockLogAction).toHaveBeenCalledWith(
        1,
        null,
        "config.incident_switch_changed",
        undefined,
        "127.0.0.1",
        { switch: key, from: "true", to: "false" },
      );
    });

    it("leave an ordinary setting on the setting rows", async () => {
      queueRole("admin");
      mockQuery.mockResolvedValueOnce({ rows: [] });
      mockQuery.mockResolvedValueOnce({ rows: [] });
      await POST(
        postRequest({
          section: "system_settings",
          action: "set",
          key: "ENFORCE_STAFF_2FA",
          value: true,
        }),
      );
      expect(mockLogAction.mock.calls[0][2]).toBe("system_setting_changed");
    });
  });

  it("rejects a value below the registry's minimum without touching the database", async () => {
    queueRole("admin");
    const res = await POST(
      postRequest({
        section: "system_settings",
        action: "set",
        key: "RATE_LIMIT_LOGIN_ATTEMPTS", // min: 1
        value: 0,
      }),
    );
    const json = await res.json();
    expect(res.status).toBe(400);
    expect(json.error).toMatch(/RATE_LIMIT_LOGIN_ATTEMPTS/);
    // Validation runs before the oldResult SELECT / upsert — only
    // requireAdmin's own role lookup touched the database.
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(mockInvalidateSettingsCache).not.toHaveBeenCalled();
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("rejects a value above the registry's maximum", async () => {
    queueRole("admin");
    const res = await POST(
      postRequest({
        section: "system_settings",
        action: "set",
        key: "RATE_LIMIT_LOGIN_ATTEMPTS", // max: 100
        value: 999,
      }),
    );
    expect(res.status).toBe(400);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("rejects a malformed value for an email-typed setting", async () => {
    queueRole("admin");
    const res = await POST(
      postRequest({
        section: "system_settings",
        action: "set",
        key: "SUPPORT_EMAIL",
        value: "not-an-email",
      }),
    );
    expect(res.status).toBe(400);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("rejects a TERMS_UPDATED_AT value that isn't shaped like YYYY-MM-DD", async () => {
    queueRole("admin");
    const res = await POST(
      postRequest({
        section: "system_settings",
        action: "set",
        key: "TERMS_UPDATED_AT",
        value: "03/16/2026",
      }),
    );
    const json = await res.json();
    expect(res.status).toBe(400);
    expect(json.error).toMatch(/YYYY-MM-DD/);
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(mockInvalidateSettingsCache).not.toHaveBeenCalled();
  });

  it("rejects a TERMS_UPDATED_AT value that is shaped right but isn't a real calendar date", async () => {
    queueRole("admin");
    const res = await POST(
      postRequest({
        section: "system_settings",
        action: "set",
        key: "TERMS_UPDATED_AT",
        value: "2026-02-30", // February never has a 30th
      }),
    );
    const json = await res.json();
    expect(res.status).toBe(400);
    expect(json.error).toMatch(/real calendar date/);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("accepts a valid TERMS_UPDATED_AT date, invalidates the cache, and audit-logs it", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [{ value: "2026-03-16" }] }); // oldResult
    mockQuery.mockResolvedValueOnce({ rows: [] }); // upsert
    const res = await POST(
      postRequest({
        section: "system_settings",
        action: "set",
        key: "TERMS_UPDATED_AT",
        value: "2026-09-01",
      }),
    );
    expect(res.status).toBe(200);
    expect(mockInvalidateSettingsCache).toHaveBeenCalledTimes(1);
    const upsertParams = mockQuery.mock.calls[2][1] as unknown[];
    expect(upsertParams[1]).toBe("2026-09-01");
  });

  it("passes a non-registry (legacy) key through without validation", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // oldResult
    mockQuery.mockResolvedValueOnce({ rows: [] }); // upsert
    const res = await POST(
      postRequest({
        section: "system_settings",
        action: "set",
        key: "maintenance_mode",
        value: "anything at all",
      }),
    );
    expect(res.status).toBe(200);
  });

  it("never lets any auth-route rate limit be set to zero", async () => {
    // The guard rail from the plan doc: a rate limit of 0 on login, signup,
    // or forgot-password would lock every admin out of the login form
    // itself. Tested here at the route (not just the registry validator)
    // for every one of those keys, not only RATE_LIMIT_LOGIN_ATTEMPTS.
    const authRateLimitKeys = [
      "RATE_LIMIT_LOGIN_ATTEMPTS",
      "RATE_LIMIT_LOGIN_WINDOW_MINUTES",
      "RATE_LIMIT_SIGNUP_ATTEMPTS",
      "RATE_LIMIT_SIGNUP_WINDOW_MINUTES",
      "RATE_LIMIT_FORGOT_PASSWORD_ATTEMPTS",
      "RATE_LIMIT_FORGOT_PASSWORD_WINDOW_MINUTES",
    ];

    for (const key of authRateLimitKeys) {
      queueRole("admin");
      mockQuery.mockClear();
      const res = await POST(
        postRequest({
          section: "system_settings",
          action: "set",
          key,
          value: 0,
        }),
      );
      const json = await res.json();
      expect(res.status, key).toBe(400);
      expect(json.error, key).toMatch(new RegExp(key));
      // Only requireAdmin's own role lookup touched the database; the write
      // never reached the oldResult SELECT or the upsert.
      expect(mockQuery, key).toHaveBeenCalledTimes(1);
      expect(mockInvalidateSettingsCache, key).not.toHaveBeenCalled();
      mockInvalidateSettingsCache.mockClear();
      mockLogAction.mockClear();
    }
  });

  it("returns the effective value and override set for every registry key", async () => {
    queueRole("admin");
    mockGetSettings.mockResolvedValueOnce({
      RATE_LIMIT_LOGIN_ATTEMPTS: 9,
      BILLING_ENABLED: false,
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ key: "RATE_LIMIT_LOGIN_ATTEMPTS" }],
    });
    const res = await POST(
      postRequest({ section: "system_settings", action: "effective" }),
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.effective).toEqual({
      RATE_LIMIT_LOGIN_ATTEMPTS: 9,
      BILLING_ENABLED: false,
    });
    expect(json.overridden).toEqual(["RATE_LIMIT_LOGIN_ATTEMPTS"]);
    // getSettings is called with every registry key, not a hand-picked list.
    const requestedKeys = mockGetSettings.mock.calls[0][0] as string[];
    expect(requestedKeys).toContain("BILLING_ENABLED");
    expect(requestedKeys).toContain("RATE_LIMIT_SCAN_REQUESTS");
    expect(requestedKeys.length).toBeGreaterThan(80);
  });

  it("resets a setting by deleting its row, not by writing the default back", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [{ value: "10" }] }); // oldResult
    mockQuery.mockResolvedValueOnce({ rows: [] }); // DELETE
    const res = await POST(
      postRequest({
        section: "system_settings",
        action: "reset",
        key: "RATE_LIMIT_LOGIN_ATTEMPTS",
      }),
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.default).toBe(5);
    expect(mockInvalidateSettingsCache).toHaveBeenCalledTimes(1);
    // calls[0] = requireAdmin's role lookup, [1] = oldResult SELECT, [2] = DELETE.
    const deleteSql = String(mockQuery.mock.calls[2][0]);
    expect(deleteSql).toMatch(/DELETE FROM system_settings/);
    expect(deleteSql).not.toMatch(/UPDATE|INSERT/);
    expect(mockLogAction).toHaveBeenCalledWith(
      1,
      null,
      "system_setting_reset",
      expect.stringContaining("RATE_LIMIT_LOGIN_ATTEMPTS"),
      "127.0.0.1",
      expect.objectContaining({ key: "RATE_LIMIT_LOGIN_ATTEMPTS", to: "5" }),
    );
  });

  it("rejects resetting an unknown key without touching the database", async () => {
    queueRole("admin");
    const res = await POST(
      postRequest({
        section: "system_settings",
        action: "reset",
        key: "NOT_A_REAL_SETTING",
      }),
    );
    const json = await res.json();
    expect(res.status).toBe(400);
    expect(json.error).toMatch(/Unknown setting key/);
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(mockInvalidateSettingsCache).not.toHaveBeenCalled();
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("rejects resetting a legacy non-registry key", async () => {
    queueRole("admin");
    const res = await POST(
      postRequest({
        section: "system_settings",
        action: "reset",
        key: "maintenance_mode",
      }),
    );
    expect(res.status).toBe(400);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/v3/admin/features — broadcast", () => {
  it("creates a draft broadcast and audit-logs it", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 1, title: "Hello", status: "draft" }],
    });
    const res = await POST(
      postRequest({
        section: "broadcast",
        action: "create",
        title: "Hello",
        content: "<p>hi</p>",
        message_type: "email",
        segment_filter: { segment: "all" },
      }),
    );
    expect(res.status).toBe(200);
    expect(mockLogAction).toHaveBeenCalledWith(
      1,
      null,
      "broadcast_created",
      expect.stringContaining("Hello"),
      "127.0.0.1",
    );
  });

  // bug-messaging-18: the address was stored as typed and compared with
  // u.email = $1, so " Alice@Example.com" reached nobody and was marked sent.
  it("stores a specific address trimmed and lower-cased", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 1, status: "draft" }] });
    const res = await POST(
      postRequest({
        section: "broadcast",
        action: "create",
        title: "Hello",
        content: "<p>hi</p>",
        message_type: "email",
        segment_filter: {
          segment: "email:  Alice@Example.COM ",
          preference_col: "email_tips_guides",
        },
      }),
    );
    expect(res.status).toBe(200);
    const params = mockQuery.mock.calls[1][1] as unknown[];
    expect(params[3]).toEqual({
      segment: "email:alice@example.com",
      preference_col: "email_tips_guides",
    });
  });

  it("refuses a specific-address draft with no address", async () => {
    queueRole("admin");
    const res = await POST(
      postRequest({
        section: "broadcast",
        action: "create",
        title: "Hello",
        content: "<p>hi</p>",
        message_type: "email",
        segment_filter: { segment: "email:   " },
      }),
    );
    expect(res.status).toBe(400);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("leaves a segment draft's filter as it was", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 1, status: "draft" }] });
    await POST(
      postRequest({
        section: "broadcast",
        action: "create",
        title: "Hello",
        content: "<p>hi</p>",
        message_type: "email",
        segment_filter: { segment: "premium" },
      }),
    );
    expect((mockQuery.mock.calls[1][1] as unknown[])[3]).toEqual({
      segment: "premium",
    });
  });

  it("lists broadcasts", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await POST(
      postRequest({ section: "broadcast", action: "list" }),
    );
    expect(res.status).toBe(200);
  });

  // bug-ui-admin-11: a sent broadcast showed only "Sent" and a time, never
  // who it went to or how many got it, and a queued one looked like a draft.
  it("lists each broadcast's audience, delivery counts and sending state", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await POST(
      postRequest({ section: "broadcast", action: "list" }),
    );
    const json = await res.json();
    const [sql, params] = mockQuery.mock.calls[1];
    expect(sql).toContain("bm.segment_filter");
    expect(sql).toContain("AS recipients");
    expect(sql).toContain("COUNT(*) FILTER (WHERE br.status = 'sent')");
    expect(sql).toContain("COUNT(*) FILTER (WHERE br.status = 'failed')");
    expect(sql).toContain("THEN 'sending'");
    expect(params).toEqual([CONFIG_BROADCAST_RESEND_COOLDOWN_MINUTES]);
    // The logo real mail carries, which a client bundle cannot read.
    expect(typeof json.logoUrl).toBe("string");
    expect(json.logoUrl.length).toBeGreaterThan(0);
  });

  describe("the audience action", () => {
    it("counts who a send started now would reach, split by delivery state", async () => {
      queueRole("admin");
      mockQuery.mockResolvedValueOnce({
        rows: [{ segment_filter: { segment: "premium" } }],
      });
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            audience: 10,
            new_recipients: 3,
            failed: 2,
            pending: 1,
            already_sent: 4,
          },
        ],
      });
      const res = await POST(
        postRequest({ section: "broadcast", action: "audience", id: 7 }),
      );
      const json = await res.json();
      expect(res.status).toBe(200);
      expect(json.counts).toEqual({
        audience: 10,
        newRecipients: 3,
        failed: 2,
        alreadySent: 4,
        pending: 1,
        toReach: 5,
      });
      const [sql, params] = mockQuery.mock.calls[2];
      // The same audience WHERE the delivery walk uses, joined to this
      // broadcast's rows only.
      expect(sql).toContain("u.plan != 'free'");
      expect(sql).toContain("u.disabled_at IS NULL");
      expect(sql).toContain("br.message_id = $1 AND br.user_id = u.id");
      expect(params).toEqual([7]);
    });

    it("404s a broadcast that does not exist", async () => {
      queueRole("admin");
      mockQuery.mockResolvedValueOnce({ rows: [] });
      const res = await POST(
        postRequest({ section: "broadcast", action: "audience", id: 7 }),
      );
      expect(res.status).toBe(404);
    });

    it("refuses an id that is not a row id", async () => {
      queueRole("admin");
      const res = await POST(
        postRequest({ section: "broadcast", action: "audience", id: "x" }),
      );
      expect(res.status).toBe(400);
    });
  });

  it("refuses to delete a broadcast that has already been sent", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [{ title: "Sent one" }] }); // title lookup
    mockQuery.mockResolvedValueOnce({ rows: [] }); // delete WHERE status='draft' -> no match
    const res = await POST(
      postRequest({ section: "broadcast", action: "delete", id: 1 }),
    );
    const json = await res.json();
    expect(res.status).toBe(400);
    expect(json.error).toMatch(/Cannot delete sent broadcasts/);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("says a draft that is mid-delivery is being sent, not that it was sent", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({
      rows: [{ title: "Queued one", status: "draft" }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // sent_at inside the cooldown
    const res = await POST(
      postRequest({ section: "broadcast", action: "delete", id: 3 }),
    );
    const json = await res.json();
    expect(res.status).toBe(409);
    expect(json.error).toMatch(/being sent/);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("deletes a draft broadcast and audit-logs it", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [{ title: "Draft one" }] });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 2 }] });
    const res = await POST(
      postRequest({ section: "broadcast", action: "delete", id: 2 }),
    );
    expect(res.status).toBe(200);
    expect(mockLogAction).toHaveBeenCalledWith(
      1,
      null,
      "broadcast_deleted",
      expect.stringContaining("Draft one"),
      "127.0.0.1",
    );
    // A queued draft is mid-delivery and its rows would cascade away with it.
    const [deleteSql, deleteParams] = mockQuery.mock.calls[2];
    expect(deleteSql).toContain("status = 'draft'");
    expect(deleteSql).toContain("sent_at IS NULL");
    expect(deleteParams).toEqual([2, CONFIG_BROADCAST_RESEND_COOLDOWN_MINUTES]);
  });

  it("returns 404 sending a broadcast that is not a pending draft", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // check: not found / not draft
    const res = await POST(
      postRequest({ section: "broadcast", action: "send", id: 5 }),
    );
    expect(res.status).toBe(404);
  });

  /** An audience-count row as the count query returns it. */
  function countRow(over: Partial<Record<string, number>> = {}) {
    return {
      rows: [
        {
          audience: 2,
          new_recipients: 2,
          failed: 0,
          pending: 0,
          already_sent: 0,
          ...over,
        },
      ],
    };
  }

  it("sends a draft broadcast and audit-logs it", async () => {
    vi.useFakeTimers();
    try {
      queueRole("admin");
      mockQuery.mockResolvedValueOnce({
        rows: [{ title: "Go live", segment_filter: { segment: "all" } }],
      }); // check
      mockQuery.mockResolvedValueOnce(countRow({ new_recipients: 2 })); // audience
      mockQuery.mockResolvedValueOnce({ rows: [{ id: 5 }], rowCount: 1 }); // claim
      const res = await POST(
        postRequest({ section: "broadcast", action: "send", id: 5 }),
      );
      const json = await res.json();
      expect(res.status).toBe(200);
      expect(json.message).toMatch(/queued/i);
      expect(json.recipients).toBe(2);
      expect(mockLogAction).toHaveBeenCalledWith(
        1,
        null,
        "broadcast_sent",
        expect.stringContaining("Go live"),
        "127.0.0.1",
      );
      // The queue stamp is the claim: two clicks cannot both queue a draft,
      // and a draft whose delivery died is claimable again after the cooldown.
      const [claimSql, claimParams] = mockQuery.mock.calls[3];
      expect(claimSql).toContain("SET sent_by = $1, sent_at = NOW()");
      expect(claimSql).toContain("status = 'draft'");
      expect(claimSql).toContain("make_interval(mins => $3)");
      expect(claimParams).toEqual([
        1,
        5,
        CONFIG_BROADCAST_RESEND_COOLDOWN_MINUTES,
      ]);
      // The background setTimeout email job is left un-advanced deliberately
      // so it never fires during (or bleeds into) this suite's mocks.
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses to queue a draft that is already being sent", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({
      rows: [{ title: "Go live", segment_filter: { segment: "all" } }],
    });
    mockQuery.mockResolvedValueOnce(countRow());
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 }); // claim lost
    const res = await POST(
      postRequest({ section: "broadcast", action: "send", id: 5 }),
    );
    expect(res.status).toBe(409);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  // bug-messaging-18: a send that could reach nobody was queued, mailed
  // nobody and was marked sent, so a mistyped address looked delivered.
  describe("a send that would reach nobody", () => {
    async function sendWith(segmentFilter: unknown) {
      queueRole("admin");
      mockQuery.mockResolvedValueOnce({
        rows: [{ title: "Go live", segment_filter: segmentFilter }],
      });
      mockQuery.mockResolvedValueOnce(
        countRow({ audience: 0, new_recipients: 0 }),
      );
      const res = await POST(
        postRequest({ section: "broadcast", action: "send", id: 5 }),
      );
      return { res, json: await res.json() };
    }

    it("is refused with the address it could not find, and nothing is queued", async () => {
      const { res, json } = await sendWith({
        segment: "email:Nobody@Example.com",
      });
      expect(res.status).toBe(422);
      expect(json.error).toContain("nobody@example.com");
      expect(json.error).toContain("Nothing was sent");
      // No claim, no status change, no audit row claiming it went out.
      expect(mockQuery).toHaveBeenCalledTimes(3);
      expect(mockLogAction).not.toHaveBeenCalled();
    });

    it("explains an empty segment the same way", async () => {
      const { res, json } = await sendWith({ segment: "all" });
      expect(res.status).toBe(422);
      expect(json.error).toMatch(/Nobody in this audience/);
    });
  });

  // AUDIT-013 schema-08: delivery used to guard duplicates with a SELECT,
  // then sendEmail, then INSERT -- with the whole SMTP round trip inside the
  // window, so a double-clicked send or a resend racing a first send mailed
  // the same person twice. The claim is now the INSERT itself, made atomic by
  // the unique index on (message_id, user_id). These two tests are what stops
  // that regressing.
  describe("delivery claims recipients before sending", () => {
    /** Dispatch on SQL text: delivery interleaves several query shapes and
     *  runs inside a background timer, so a fixed mockResolvedValueOnce
     *  sequence would pin the test to today's exact call order. */
    function stubDelivery(opts: {
      claimed: number[];
      content?: string;
      segmentFilter?: unknown;
    }) {
      let pageServed = false;
      mockQuery.mockImplementation((sql: string) => {
        if (sql.includes("segment_filter FROM broadcast_messages")) {
          return Promise.resolve({
            rows: [
              {
                id: 5,
                title: "Go live",
                content: opts.content ?? "<p>hi</p>",
                segment_filter: opts.segmentFilter ?? null,
              },
            ],
          });
        }
        if (sql.includes("COUNT(*)::int AS audience")) {
          return Promise.resolve(countRow());
        }
        if (sql.includes("UPDATE broadcast_messages SET sent_by")) {
          return Promise.resolve({ rows: [{ id: 5 }], rowCount: 1 });
        }
        if (sql.includes("u.unsubscribe_token FROM users u")) {
          // One page, then the empty page that ends the keyset walk.
          if (pageServed) return Promise.resolve({ rows: [] });
          pageServed = true;
          return Promise.resolve({
            rows: [
              { id: 11, email: "a@example.com" },
              { id: 12, email: "b@example.com" },
            ],
          });
        }
        if (sql.includes("INSERT INTO broadcast_recipients")) {
          return Promise.resolve({
            rows: opts.claimed.map((user_id) => ({ user_id })),
          });
        }
        return Promise.resolve({ rows: [] });
      });
    }

    function sqlCalls(): string[] {
      return mockQuery.mock.calls.map((c) => String(c[0]));
    }

    it("only emails the recipients its INSERT actually claimed", async () => {
      vi.useFakeTimers();
      try {
        queueRole("admin");
        // User 12 is already claimed by a concurrent send, so the ON CONFLICT
        // returns only user 11.
        stubDelivery({ claimed: [11] });

        const res = await POST(
          postRequest({ section: "broadcast", action: "send", id: 5 }),
        );
        expect(res.status).toBe(200);
        await vi.advanceTimersByTimeAsync(200);

        const claim = sqlCalls().find((s) =>
          s.includes("INSERT INTO broadcast_recipients"),
        );
        expect(claim).toContain("ON CONFLICT (message_id, user_id)");
        expect(claim).toContain("RETURNING user_id");

        expect(mockSendEmail).toHaveBeenCalledTimes(1);
        expect(mockSendEmail).toHaveBeenCalledWith(
          expect.objectContaining({ to: "a@example.com" }),
        );

        // The delivered row is UPDATEd, never INSERTed a second time.
        const sent = mockQuery.mock.calls.find(
          (c) =>
            String(c[0]).includes("UPDATE broadcast_recipients") &&
            String(c[0]).includes("'sent'"),
        );
        expect(sent?.[1]).toEqual([5, 11]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("sends the plain-text part as text: entities decoded, list items apart, links kept", async () => {
      vi.useFakeTimers();
      try {
        queueRole("admin");
        stubDelivery({
          claimed: [11],
          content:
            '<h1>Release notes</h1><p>It&#39;s faster &amp; safer.</p><ul><li>One</li><li>Two</li></ul><a href="https://example.com/x">Read more</a>',
        });
        await POST(
          postRequest({ section: "broadcast", action: "send", id: 5 }),
        );
        await vi.advanceTimersByTimeAsync(200);

        const sent = mockSendEmail.mock.calls[0][0];
        expect(sent.text).toBe(
          "Release notes\n\nIt's faster & safer.\n\n- One\n- Two\n\nRead more (https://example.com/x)",
        );
        // The preview line starts after the heading, which is the subject
        // again, and is escaped once on its way into the document, so it must
        // arrive here with its apostrophe as a character and not an entity.
        expect(sent.preheader).toBe("It's faster & safer.");
        expect(sent.template).toBe("broadcast");
      } finally {
        vi.useRealTimers();
      }
    });

    it("one-click unsubscribes from the category the broadcast was sent under, and only that", async () => {
      vi.useFakeTimers();
      try {
        queueRole("admin");
        stubDelivery({
          claimed: [11],
          segmentFilter: {
            segment: "all",
            preference_col: "email_tips_guides",
          },
        });
        await POST(
          postRequest({ section: "broadcast", action: "send", id: 5 }),
        );
        await vi.advanceTimersByTimeAsync(200);

        expect(mockSendEmail.mock.calls[0][0].unsubscribeColumn).toBe(
          "email_tips_guides",
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it("never points a broadcast's one-click link at a security column", async () => {
      vi.useFakeTimers();
      try {
        queueRole("admin");
        // The composer offers "Login Alerts" as an audience. Scoped to its own
        // column, Unsubscribe on that newsletter would switch off the sign-in
        // warnings, so the link falls back to the announcements column.
        stubDelivery({
          claimed: [11],
          segmentFilter: {
            segment: "all",
            preference_col: "email_new_login",
          },
        });
        await POST(
          postRequest({ section: "broadcast", action: "send", id: 5 }),
        );
        await vi.advanceTimersByTimeAsync(200);

        expect(mockSendEmail.mock.calls[0][0].unsubscribeColumn).toBe(
          "email_product_updates",
        );
        // The audience itself is still the people who want login alerts.
        const page = sqlCalls().find((s) =>
          s.includes("u.unsubscribe_token FROM users u"),
        );
        expect(page).toContain("COALESCE(np.email_new_login, true) = true");
      } finally {
        vi.useRealTimers();
      }
    });

    it("treats a user with no preferences row as having made no choice, not as opted in", async () => {
      vi.useFakeTimers();
      try {
        queueRole("admin");
        stubDelivery({
          claimed: [],
          segmentFilter: {
            segment: "all",
            preference_col: "email_tips_guides",
          },
        });
        await POST(
          postRequest({ section: "broadcast", action: "send", id: 5 }),
        );
        await vi.advanceTimersByTimeAsync(200);

        // Tips & Guides is opt-in in the schema, so a missing row means NO.
        // The filter used to read "np.user_id IS NULL OR np.col = true", which
        // put everyone who never saved a preference into this audience.
        const page = sqlCalls().find((s) =>
          s.includes("u.unsubscribe_token FROM users u"),
        );
        expect(page).toContain("COALESCE(np.email_tips_guides, false) = true");
        expect(page).not.toContain("np.user_id IS NULL");
      } finally {
        vi.useRealTimers();
      }
    });

    it("ignores a preference column it does not know rather than interpolating it", async () => {
      vi.useFakeTimers();
      try {
        queueRole("admin");
        stubDelivery({
          claimed: [],
          segmentFilter: {
            segment: "all",
            preference_col: "email_tips_guides; DROP TABLE users",
          },
        });
        await POST(
          postRequest({ section: "broadcast", action: "send", id: 5 }),
        );
        await vi.advanceTimersByTimeAsync(200);

        // Not interpolated, and not a way out of the preference check either:
        // it is treated as no category, which is the announcements column.
        const page = sqlCalls().find((s) =>
          s.includes("u.unsubscribe_token FROM users u"),
        );
        expect(page).not.toContain("DROP");
        expect(page).toContain(
          "COALESCE(np.email_product_updates, true) = true",
        );
      } finally {
        vi.useRealTimers();
      }
    });

    // bug-messaging-1: a broadcast with no category ("No filter") skipped the
    // preferences JOIN and had no disabled_at condition, so the unsubscribe
    // link in a marketing mail did not stop the next one, and accounts staff
    // had disabled kept receiving it.
    describe("who a broadcast reaches", () => {
      async function pageSqlFor(segmentFilter: unknown) {
        vi.useFakeTimers();
        try {
          queueRole("admin");
          stubDelivery({ claimed: [], segmentFilter });
          await POST(
            postRequest({ section: "broadcast", action: "send", id: 5 }),
          );
          await vi.advanceTimersByTimeAsync(200);
          const call = mockQuery.mock.calls.find((c) =>
            String(c[0]).includes("u.unsubscribe_token FROM users u"),
          );
          return {
            sql: String(call?.[0] ?? ""),
            params: (call?.[1] ?? []) as unknown[],
          };
        } finally {
          vi.useRealTimers();
        }
      }

      it("honours the announcements opt-out and skips disabled accounts for {segment:'all'}", async () => {
        const { sql } = await pageSqlFor({ segment: "all" });
        expect(sql).toContain(
          "LEFT JOIN notification_preferences np ON np.user_id = u.id",
        );
        expect(sql).toContain(
          "COALESCE(np.email_product_updates, true) = true",
        );
        expect(sql).toContain("u.disabled_at IS NULL");
        expect(sql).toContain("u.email_verified_at IS NOT NULL");
      });

      it("treats a draft saved with no segment filter at all the same way", async () => {
        const { sql } = await pageSqlFor(null);
        expect(sql).toContain(
          "COALESCE(np.email_product_updates, true) = true",
        );
        expect(sql).toContain("u.disabled_at IS NULL");
      });

      it("applies the chosen category instead of the announcements column, and still skips disabled accounts", async () => {
        const { sql } = await pageSqlFor({
          segment: "premium",
          preference_col: "email_tips_guides",
        });
        expect(sql).toContain("COALESCE(np.email_tips_guides, false) = true");
        expect(sql).not.toContain("email_product_updates");
        expect(sql).toContain("u.disabled_at IS NULL");
        expect(sql).toContain("u.plan != 'free'");
      });

      it("lets a specific address past the preference check, and only that", async () => {
        const { sql, params } = await pageSqlFor({
          segment: "email:someone@example.com",
        });
        expect(sql).not.toContain("COALESCE(np.");
        expect(sql).toContain("LOWER(u.email) = $1");
        expect(params[0]).toBe("someone@example.com");
        // A disabled account is not mailed even when named.
        expect(sql).toContain("u.disabled_at IS NULL");
      });

      // bug-messaging-18: users.email keeps the capitalisation an account
      // signed up with, and a draft saved before create normalised the
      // address still carries it as typed.
      it("matches a specific address whatever its capitalisation or padding", async () => {
        const { sql, params } = await pageSqlFor({
          segment: "email:  Someone@Example.COM ",
        });
        expect(sql).toContain("LOWER(u.email) = $1");
        expect(sql).not.toMatch(/[^(]u\.email = \$1/);
        expect(params[0]).toBe("someone@example.com");
      });

      it("still applies a category an admin chose for a specific address", async () => {
        const { sql } = await pageSqlFor({
          segment: "email:someone@example.com",
          preference_col: "email_tips_guides",
        });
        expect(sql).toContain("COALESCE(np.email_tips_guides, false) = true");
        expect(sql).toContain("u.disabled_at IS NULL");
      });

      it("treats an unrecognised segment as everyone, under the same two conditions", async () => {
        const { sql } = await pageSqlFor({ segment: "everyone-please" });
        expect(sql).toContain(
          "COALESCE(np.email_product_updates, true) = true",
        );
        expect(sql).toContain("u.disabled_at IS NULL");
      });
    });

    it("releases the claim to 'failed' when the send throws, so a resend retries", async () => {
      vi.useFakeTimers();
      try {
        queueRole("admin");
        stubDelivery({ claimed: [11, 12] });
        mockSendEmail.mockRejectedValue(new Error("smtp down"));
        const consoleError = vi
          .spyOn(console, "error")
          .mockImplementation(() => {});

        await POST(
          postRequest({ section: "broadcast", action: "send", id: 5 }),
        );
        await vi.advanceTimersByTimeAsync(200);

        const released = mockQuery.mock.calls.filter(
          (c) =>
            String(c[0]).includes("UPDATE broadcast_recipients") &&
            String(c[0]).includes("'failed'"),
        );
        expect(released.map((c) => c[1])).toEqual([
          [5, 11],
          [5, 12],
        ]);
        consoleError.mockRestore();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("rejects resending a broadcast that was never sent", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({
      rows: [{ status: "draft", segment_filter: null }],
    });
    const res = await POST(
      postRequest({ section: "broadcast", action: "resend", id: 9 }),
    );
    const json = await res.json();
    expect(res.status).toBe(400);
    expect(json.error).toMatch(/Can only resend sent broadcasts/);
    expect(mockLogAction).not.toHaveBeenCalled();
    // Nothing is counted or claimed for a draft.
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it("refuses a second resend inside the cooldown instead of queueing it twice", async () => {
    // The old guard was status = 'sent', which a resend leaves unchanged, so
    // every call queued another delivery: one double-clicked button was
    // enough. The cooldown lives in the UPDATE's own WHERE, so two concurrent
    // clicks cannot both win it.
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({
      rows: [{ status: "sent", segment_filter: null }],
    });
    mockQuery.mockResolvedValueOnce(countRow({ failed: 1, new_recipients: 0 }));
    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // claim lost
    const res = await POST(
      postRequest({ section: "broadcast", action: "resend", id: 9 }),
    );
    const json = await res.json();
    expect(res.status).toBe(429);
    expect(json.error).toMatch(/within the last/i);
    expect(mockLogAction).not.toHaveBeenCalled();

    const [claimSql, claimParams] = mockQuery.mock.calls[3];
    expect(claimSql).toContain("make_interval(mins => $3)");
    expect(claimParams[2]).toBe(CONFIG_BROADCAST_RESEND_COOLDOWN_MINUTES);
  });

  // bug-ui-admin-11: "Send again" was a silent no-op for everyone who already
  // had it. It is a retry of the failures plus anyone new, and when there is
  // neither it says so rather than queueing nothing and starting the cooldown.
  it("refuses a resend with nothing to retry and nobody new, without stamping the cooldown", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({
      rows: [{ status: "sent", segment_filter: { segment: "all" } }],
    });
    mockQuery.mockResolvedValueOnce(
      countRow({ audience: 4, new_recipients: 0, failed: 0, already_sent: 4 }),
    );
    const res = await POST(
      postRequest({ section: "broadcast", action: "resend", id: 9 }),
    );
    const json = await res.json();
    expect(res.status).toBe(409);
    expect(json.error).toMatch(/Nothing to resend/);
    expect(mockQuery).toHaveBeenCalledTimes(3);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("resends a broadcast: stamps sent_by/sent_at, reports what it retries, and audit-logs it", async () => {
    vi.useFakeTimers();
    try {
      queueRole("admin");
      mockQuery.mockResolvedValueOnce({
        rows: [{ status: "sent", segment_filter: { segment: "all" } }],
      });
      mockQuery.mockResolvedValueOnce(
        countRow({
          audience: 9,
          new_recipients: 2,
          failed: 3,
          already_sent: 4,
        }),
      );
      mockQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 9, title: "Go live again" }],
      });
      const res = await POST(
        postRequest({ section: "broadcast", action: "resend", id: 9 }),
      );
      const json = await res.json();
      expect(res.status).toBe(200);
      expect(json.success).toBe(true);
      expect(json.retried).toBe(3);
      expect(json.newRecipients).toBe(2);

      const [updateSql, updateParams] = mockQuery.mock.calls[3];
      expect(updateSql).toContain("UPDATE broadcast_messages");
      expect(updateSql).toContain("SET sent_by = $1, sent_at = NOW()");
      expect(updateParams).toEqual([
        1,
        9,
        CONFIG_BROADCAST_RESEND_COOLDOWN_MINUTES,
      ]);

      expect(mockLogAction).toHaveBeenCalledWith(
        1,
        null,
        "broadcast_resent",
        expect.stringContaining("Go live again"),
        "127.0.0.1",
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("includes sent_by_name in the broadcast list, joined from the users table", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 9,
          title: "Go live again",
          created_by_name: "Alice",
          sent_by_name: "Bob",
        },
      ],
    });
    const res = await POST(
      postRequest({ section: "broadcast", action: "list" }),
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.messages[0].sent_by_name).toBe("Bob");

    const [sql] = mockQuery.mock.calls[1];
    expect(sql).toContain("su.name as sent_by_name");
    expect(sql).toContain("LEFT JOIN users su ON bm.sent_by = su.id");
  });
});

describe("POST /api/v3/admin/features — routing", () => {
  it("rejects an unknown section", async () => {
    queueRole("admin");
    const res = await POST(postRequest({ section: "not_a_real_section" }));
    const json = await res.json();
    expect(res.status).toBe(400);
    expect(json.error).toBe("Unknown section");
  });

  it("falls through to Unknown section for an unrecognized action within a known section", async () => {
    queueRole("admin");
    const res = await POST(
      postRequest({ section: "access_rules", action: "not_a_real_action" }),
    );
    const json = await res.json();
    expect(res.status).toBe(400);
    expect(json.error).toBe("Unknown section");
  });
});

/**
 * The test send: one message, to the admin composing it, writing nothing.
 *
 * Before it existed an admin could preview the body in a sandboxed iframe,
 * which shows the shared shell and cannot show what a real mail client does
 * with it, and then the only remaining button sent to the whole audience. The
 * nearest workaround left a delivered broadcast in the history that was never
 * meant to be one, so the thing these tests guard hardest is that this path
 * writes nothing at all.
 */
describe("POST /api/v3/admin/features — broadcast test send", () => {
  const compose = {
    section: "broadcast",
    action: "test",
    title: "October release",
    content: "<p>Hello</p>",
  };

  /** The admin's own row, which is the only lookup this action makes. */
  function queueMe(email: string | null, token: string | null = "unsub-tok") {
    mockQuery.mockResolvedValueOnce({
      rows: email ? [{ email, unsubscribe_token: token }] : [],
    });
  }

  it("sends to the admin and nobody else", async () => {
    queueRole("admin");
    queueMe("admin@example.com");
    const res = await POST(postRequest(compose));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      success: true,
      sentTo: "admin@example.com",
    });
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    expect(mockSendEmail.mock.calls[0][0]).toMatchObject({
      to: "admin@example.com",
      html: "<p>Hello</p>",
      text: "Hello",
      template: "broadcastTest",
      unsubscribeToken: "unsub-tok",
      // A test has no audience, so its one-click link is the fallback
      // category rather than "everything".
      unsubscribeColumn: "email_product_updates",
    });
  });

  it("prefixes the subject so it cannot be mistaken for the real send", async () => {
    queueRole("admin");
    queueMe("admin@example.com");
    await POST(postRequest(compose));
    expect(mockSendEmail.mock.calls[0][0].subject).toBe(
      "[TEST] October release",
    );
  });

  it("omits the unsubscribe token when the account has none", async () => {
    // The real send passes `?? undefined` for the same reason: a null here
    // would reach sendEmail as a token and produce a footer link to nowhere.
    // The token-present case is asserted in the first test above, which is
    // what makes the test send show the same footer recipients get.
    queueRole("admin");
    queueMe("admin@example.com", null);
    await POST(postRequest(compose));
    expect(mockSendEmail.mock.calls[0][0].unsubscribeToken).toBeUndefined();
  });

  it("writes nothing: no draft, no recipient claim, no status", async () => {
    queueRole("admin");
    queueMe("admin@example.com");
    await POST(postRequest(compose));
    const sql = mockQuery.mock.calls.map((c) => String(c[0]));
    expect(sql.some((q) => /INSERT INTO broadcast_messages/i.test(q))).toBe(
      false,
    );
    expect(sql.some((q) => /broadcast_recipients/i.test(q))).toBe(false);
    expect(sql.some((q) => /UPDATE\s+broadcast_messages/i.test(q))).toBe(false);
  });

  it("audit-logs who tested what", async () => {
    queueRole("admin");
    queueMe("admin@example.com");
    await POST(postRequest(compose));
    expect(mockLogAction).toHaveBeenCalledWith(
      1,
      null,
      "broadcast_tested",
      expect.stringContaining("October release"),
      "127.0.0.1",
    );
  });

  it("refuses an empty subject or an empty body", async () => {
    queueRole("admin");
    const noSubject = await POST(postRequest({ ...compose, title: "   " }));
    expect(noSubject.status).toBe(400);
    queueRole("admin");
    const noBody = await POST(postRequest({ ...compose, content: "" }));
    expect(noBody.status).toBe(400);
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("says so when the deployment has no mail transport", async () => {
    // Otherwise the admin gets a generic failure and cannot tell "my HTML is
    // broken" from "this install was never wired to SMTP".
    queueRole("admin");
    mockIsEmailConfigured.mockReturnValue(false);
    const res = await POST(postRequest(compose));
    expect(res.status).toBe(503);
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("is rate limited, and says how long for", async () => {
    queueRole("admin");
    mockCheckRateLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 120,
    });
    const res = await POST(postRequest(compose));
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("120");
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("reports a transport rejection without leaking it", async () => {
    queueRole("admin");
    queueMe("admin@example.com");
    mockSendEmail.mockRejectedValue(new Error("535 auth failed for user bob"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(postRequest(compose));
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.error).not.toContain("535");
    expect(body.error).not.toContain("bob");
    spy.mockRestore();
  });

  it("is closed to a staff role below admin, like every other action here", async () => {
    queueRole("support");
    const res = await POST(postRequest(compose));
    expect(res.status).toBe(401);
    expect(mockSendEmail).not.toHaveBeenCalled();
  });
});

/**
 * Templates an admin writes, as opposed to the seven compiled into
 * lib/email/campaigns.ts. Those are a `const` array imported straight into a
 * client component, so adding to them is a source edit and a release, which is
 * the whole of "we cannot even add more".
 *
 * The SQL underneath (a unique index on an expression, an ON CONFLICT target
 * that has to match it, ON DELETE SET NULL) is proved against a real Postgres
 * in tests/integration/broadcast-templates.test.ts, because a faked pool
 * answers those identically whether they are right or wrong. What is left for
 * this tier is the validation and the wiring.
 */
describe("POST /api/v3/admin/features — broadcast templates", () => {
  const save = {
    section: "broadcast",
    action: "template_save",
    name: "Monthly update",
    description: "The one we send on the first",
    subject: "What shipped in October",
    content: "<p>Body</p>",
  };

  function queueSaved(name = "Monthly update", created = true) {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 3, name, subject: save.subject, created }],
    });
  }

  it("saves a template and audit-logs it as a creation", async () => {
    queueRole("admin");
    queueSaved();
    const res = await POST(postRequest(save));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ success: true });
    expect(mockLogAction).toHaveBeenCalledWith(
      1,
      null,
      "broadcast_template_created",
      expect.stringContaining("Monthly update"),
      "127.0.0.1",
    );
  });

  it("calls an overwrite an update, not a creation", async () => {
    // Saving a name that exists replaces it, so the audit trail has to say
    // which of the two happened or it reads as a second template appearing.
    queueRole("admin");
    queueSaved("Monthly update", false);
    await POST(postRequest(save));
    expect(mockLogAction).toHaveBeenCalledWith(
      1,
      null,
      "broadcast_template_updated",
      expect.stringContaining("Monthly update"),
      "127.0.0.1",
    );
  });

  it("refuses a template with no name, subject or body", async () => {
    for (const bad of [
      { ...save, name: "   " },
      { ...save, subject: "" },
      { ...save, content: "  " },
    ]) {
      queueRole("admin");
      const res = await POST(postRequest(bad));
      expect(res.status, JSON.stringify(bad.name)).toBe(400);
    }
  });

  it("refuses a name longer than the column holds", async () => {
    // Rejected rather than silently truncated: a name is the only handle on a
    // template, and a picker entry cut off mid-word is not the one you saved.
    queueRole("admin");
    const res = await POST(postRequest({ ...save, name: "x".repeat(121) }));
    expect(res.status).toBe(400);
  });

  it("does not touch broadcasts when saving a template", async () => {
    queueRole("admin");
    queueSaved();
    await POST(postRequest(save));
    const sql = mockQuery.mock.calls.map((c) => String(c[0]));
    expect(sql.some((q) => /broadcast_messages/i.test(q))).toBe(false);
  });

  it("lists templates with who saved each one", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 1, name: "Monthly update", created_by_name: "Ada" }],
    });
    const res = await POST(
      postRequest({ section: "broadcast", action: "template_list" }),
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      templates: [{ name: "Monthly update", created_by_name: "Ada" }],
    });
  });

  it("deletes a template and says so in the audit log", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [{ name: "Monthly update" }] });
    const res = await POST(
      postRequest({ section: "broadcast", action: "template_delete", id: 3 }),
    );
    expect(res.status).toBe(200);
    expect(mockLogAction).toHaveBeenCalledWith(
      1,
      null,
      "broadcast_template_deleted",
      expect.stringContaining("Monthly update"),
      "127.0.0.1",
    );
  });

  it("404s a delete for a template that is not there", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await POST(
      postRequest({ section: "broadcast", action: "template_delete", id: 999 }),
    );
    expect(res.status).toBe(404);
  });

  it("refuses a delete id that is not an integer", async () => {
    queueRole("admin");
    const res = await POST(
      postRequest({
        section: "broadcast",
        action: "template_delete",
        id: "3 OR 1=1",
      }),
    );
    expect(res.status).toBe(400);
  });

  it("is closed to a staff role below admin", async () => {
    queueRole("content_manager");
    const res = await POST(postRequest(save));
    expect(res.status).toBe(401);
  });
});
