import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/**
 * Tests for lib/auth/impersonation.ts. Mocked at the database boundary
 * (pool.query) and next/headers (the cookie jar) -- everything else
 * (STAFF_ROLE_HIERARCHY lookups, the actual start/stop logic) runs for
 * real.
 */

type Row = Record<string, unknown>;

let usersById: Record<number, Row> = {};
let sessionsById: Record<string, Row> = {};
let settingsRows: Row[] = [];
const queries: { sql: string; params: unknown[] }[] = [];

const mockQuery = vi.fn(async (sql: string, params: unknown[] = []) => {
  queries.push({ sql, params });
  const s = sql.trim();

  if (s.startsWith("SELECT key, value FROM system_settings")) {
    return { rows: settingsRows };
  }
  if (s.startsWith("SELECT email, role, disabled_at FROM users")) {
    const row = usersById[params[0] as number];
    return { rows: row ? [row] : [] };
  }
  if (s.startsWith("SELECT impersonated_by FROM sessions")) {
    const row = sessionsById[params[0] as string];
    return {
      rows: row ? [{ impersonated_by: row.impersonated_by ?? null }] : [],
    };
  }
  if (s.startsWith("INSERT INTO sessions")) {
    const [id, userId, expiresAt, ip, userAgent, impersonatedBy] = params as [
      string,
      number,
      Date,
      string | null,
      string | null,
      number,
    ];
    sessionsById[id] = {
      id,
      user_id: userId,
      expires_at: expiresAt.toISOString(),
      ip_address: ip,
      user_agent: userAgent,
      impersonated_by: impersonatedBy,
    };
    return { rows: [] };
  }
  if (s.includes("SELECT s.expires_at, u.role, u.locale FROM sessions")) {
    const row = sessionsById[params[0] as string];
    if (!row) return { rows: [] };
    const user = usersById[row.user_id as number];
    return {
      rows: [
        {
          expires_at: row.expires_at,
          role: user?.role ?? "user",
          locale: user?.locale ?? null,
        },
      ],
    };
  }
  if (s.startsWith("DELETE FROM sessions WHERE id")) {
    delete sessionsById[params[0] as string];
    return { rows: [] };
  }
  return { rows: [] };
});

vi.mock("@/lib/database/db", () => ({
  default: {
    query: (sql: string, params?: unknown[]) => mockQuery(sql, params),
  },
}));

const cookieState = new Map<string, string>();
const cookieOptions = new Map<string, Record<string, unknown>>();
const cookieStore = {
  get: vi.fn((name: string) => {
    const value = cookieState.get(name);
    return value === undefined ? undefined : { name, value };
  }),
  set: vi.fn((name: string, value: string, opts?: Record<string, unknown>) => {
    cookieState.set(name, value);
    cookieOptions.set(name, opts ?? {});
  }),
  // Over HTTPS an auth cookie is expired with its attributes spelled out
  // (lib/auth/cookie-names.ts deleteAuthCookie), so both forms reach here.
  delete: vi.fn((nameOrOptions: string | { name: string }) => {
    cookieState.delete(
      typeof nameOrOptions === "string" ? nameOrOptions : nameOrOptions.name,
    );
  }),
};

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => cookieStore),
}));

const { startImpersonation, stopImpersonation } =
  await import("@/lib/auth/impersonation");
const { hashSessionId } = await import("@/lib/auth/auth");
const { invalidateSettingsCache } = await import("@/lib/config/runtime-config");
const { AUTH_SESSION_COOKIE_NAME } = await import("@/lib/config/constants");
const { sessionCookieName } = await import("@/lib/auth/cookie-names");

/**
 * The cookie holds the raw bearer token; sessions.id holds its sha256
 * digest (AUDIT-012#auth-07). The fixture mirrors that split deliberately:
 * seeding both sides with the same string would let a regression that
 * forgets to hash keep passing.
 */
function seedAdminSession(sessionToken: string, remainingMs = 60 * 60 * 1000) {
  const storedId = hashSessionId(sessionToken);
  sessionsById[storedId] = {
    id: storedId,
    user_id: 1,
    expires_at: new Date(Date.now() + remainingMs).toISOString(),
    impersonated_by: null,
  };
  cookieState.set(sessionCookieName(), sessionToken);
}

beforeEach(() => {
  usersById = {
    1: { email: "admin@example.com", role: "admin", disabled_at: null },
    2: { email: "user@example.com", role: "user", disabled_at: null },
    3: {
      email: "disabled@example.com",
      role: "user",
      disabled_at: "2026-01-01",
    },
    4: { email: "support@example.com", role: "support", disabled_at: null },
  };
  sessionsById = {};
  settingsRows = [];
  queries.length = 0;
  cookieState.clear();
  cookieOptions.clear();
  mockQuery.mockClear();
  invalidateSettingsCache();
});

describe("startImpersonation", () => {
  it("rejects self-impersonation", async () => {
    seedAdminSession("admin-sess");
    const result = await startImpersonation(1, 1);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/own account/i);
  });

  it("rejects a nonexistent target user", async () => {
    seedAdminSession("admin-sess");
    const result = await startImpersonation(1, 999);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/not found/i);
  });

  it("rejects a disabled target account", async () => {
    seedAdminSession("admin-sess");
    const result = await startImpersonation(1, 3);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/disabled/i);
  });

  it("rejects a staff/admin-tier target", async () => {
    seedAdminSession("admin-sess");
    const result = await startImpersonation(1, 4);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/staff or admin/i);
  });

  it("rejects when there is no active admin session cookie", async () => {
    // no seedAdminSession call -- cookie jar is empty
    const result = await startImpersonation(1, 2);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/no active admin session/i);
  });

  it("rejects starting a nested impersonation session", async () => {
    seedAdminSession("admin-sess");
    sessionsById[hashSessionId("admin-sess")].impersonated_by = 1;
    const result = await startImpersonation(1, 2);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/already impersonating/i);
  });

  it("creates a short-lived session row for the target, tagged with impersonated_by", async () => {
    seedAdminSession("admin-sess");
    const before = Date.now();
    const result = await startImpersonation(1, 2, "1.2.3.4", "test-agent");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.targetEmail).toBe("user@example.com");

    const newSessionId = cookieState.get(AUTH_SESSION_COOKIE_NAME);
    expect(newSessionId).toBeDefined();
    expect(newSessionId).not.toBe("admin-sess");

    const row = sessionsById[hashSessionId(newSessionId!)];
    expect(row.user_id).toBe(2);
    expect(row.impersonated_by).toBe(1);
    expect(row.ip_address).toBe("1.2.3.4");
    expect(row.user_agent).toBe("test-agent");

    const expiresAt = new Date(row.expires_at as string).getTime();
    // 1 hour, with generous slack for test execution time.
    expect(expiresAt - before).toBeGreaterThan(59 * 60 * 1000);
    expect(expiresAt - before).toBeLessThan(61 * 60 * 1000);
  });

  it("preserves the admin's original session id in a separate return cookie", async () => {
    seedAdminSession("admin-sess");
    await startImpersonation(1, 2);
    expect(cookieState.get("imp_return_session")).toBe("admin-sess");
    // The original admin session row itself is untouched (not deleted).
    expect(sessionsById[hashSessionId("admin-sess")]).toBeDefined();
  });
});

describe("stopImpersonation", () => {
  it("rejects when not currently impersonating (no session cookies at all)", async () => {
    const result = await stopImpersonation();
    expect(result.ok).toBe(false);
  });

  it("rejects when the current session isn't actually an impersonation session", async () => {
    seedAdminSession("admin-sess");
    cookieState.set("imp_return_session", "admin-sess");
    const result = await stopImpersonation();
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.error).toMatch(/not currently impersonating/i);
  });

  it("restores the admin's session and deletes the impersonation session", async () => {
    seedAdminSession("admin-sess");
    await startImpersonation(1, 2);
    const impSessionId = cookieState.get(AUTH_SESSION_COOKIE_NAME)!;

    const result = await stopImpersonation();
    expect(result.ok).toBe(true);
    expect(cookieState.get(AUTH_SESSION_COOKIE_NAME)).toBe("admin-sess");
    expect(cookieState.has("imp_return_session")).toBe(false);
    expect(sessionsById[hashSessionId(impSessionId)]).toBeUndefined();
  });

  describe("restored admin cookie lifetime", () => {
    const DAY_S = 24 * 60 * 60;

    async function stopAfterStart(remainingMs: number) {
      seedAdminSession("admin-sess", remainingMs);
      await startImpersonation(1, 2);
      const result = await stopImpersonation();
      expect(result.ok).toBe(true);
      return cookieOptions.get(AUTH_SESSION_COOKIE_NAME);
    }

    it("is no longer a browser-session cookie: it carries the admin session's remaining time", async () => {
      const opts = await stopAfterStart(60 * 60 * 1000);
      expect(opts).toMatchObject({
        httpOnly: true,
        sameSite: "lax",
        path: "/",
      });
      // One hour left, well under the 7 day default cookie lifetime.
      expect(opts?.maxAge).toBeGreaterThan(59 * 60);
      expect(opts?.maxAge).toBeLessThanOrEqual(60 * 60);
    });

    it("caps at SESSION_MAX_AGE_DAYS when the admin session has longer left", async () => {
      const opts = await stopAfterStart(30 * DAY_S * 1000);
      expect(opts?.maxAge).toBe(7 * DAY_S);
    });

    it("honours an admin-configured SESSION_MAX_AGE_DAYS", async () => {
      settingsRows = [{ key: "SESSION_MAX_AGE_DAYS", value: "2" }];
      const opts = await stopAfterStart(30 * DAY_S * 1000);
      expect(opts?.maxAge).toBe(2 * DAY_S);
    });

    describe("with the clock held still", () => {
      afterEach(() => {
        vi.useRealTimers();
      });

      it("never goes below one second for a session about to expire", async () => {
        // 400ms of life is only 400ms if nothing ticks between seeding the
        // row and reading it back, which a loaded machine does not promise.
        vi.useFakeTimers({ toFake: ["Date"] });
        const opts = await stopAfterStart(400);
        expect(opts?.maxAge).toBe(1);
      });
    });
  });

  it("tears down the impersonation session even when the admin's return session expired", async () => {
    seedAdminSession("admin-sess");
    await startImpersonation(1, 2);
    const impSessionId = cookieState.get(AUTH_SESSION_COOKIE_NAME)!;
    // Simulate the admin's original session having expired mid-impersonation.
    sessionsById[hashSessionId("admin-sess")].expires_at = new Date(
      Date.now() - 1000,
    ).toISOString();

    const result = await stopImpersonation();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/expired/i);
    expect(sessionsById[hashSessionId(impSessionId)]).toBeUndefined();
    expect(cookieState.has(AUTH_SESSION_COOKIE_NAME)).toBe(false);
    expect(cookieState.has("imp_return_session")).toBe(false);
  });

  it("treats a return session belonging to a non-staff role as invalid", async () => {
    seedAdminSession("admin-sess");
    await startImpersonation(1, 2);
    // Defense-in-depth case: the admin's own role somehow dropped below
    // staff tier while impersonating (e.g. demoted by another admin).
    usersById[1].role = "user";

    const result = await stopImpersonation();
    expect(result.ok).toBe(false);
    expect(cookieState.has(AUTH_SESSION_COOKIE_NAME)).toBe(false);
  });

  /**
   * PUT /account/language writes only the cookie during an impersonation, so
   * the customer's saved language is safe, but the admin's browser is left in
   * whatever language they picked to reproduce the problem.
   */
  describe("the locale cookie on the way back", () => {
    it("restores the admin's saved locale", async () => {
      usersById[1].locale = "de";
      seedAdminSession("admin-sess");
      await startImpersonation(1, 2);
      cookieState.set("vr_locale", "ja"); // set while impersonating

      const result = await stopImpersonation();

      expect(result.ok).toBe(true);
      expect(cookieState.get("vr_locale")).toBe("de");
      expect(cookieOptions.get("vr_locale")).toMatchObject({
        httpOnly: true,
        sameSite: "lax",
        path: "/",
      });
    });

    it("deletes the cookie when the admin never saved a locale", async () => {
      usersById[1].locale = null;
      seedAdminSession("admin-sess");
      await startImpersonation(1, 2);
      cookieState.set("vr_locale", "ja");

      await stopImpersonation();

      expect(cookieState.has("vr_locale")).toBe(false);
    });

    it("treats a saved value the site no longer speaks as none saved", async () => {
      usersById[1].locale = "tlh";
      seedAdminSession("admin-sess");
      await startImpersonation(1, 2);
      cookieState.set("vr_locale", "ja");

      await stopImpersonation();

      expect(cookieState.has("vr_locale")).toBe(false);
    });

    it("leaves the cookie alone when this was not an impersonation at all", async () => {
      seedAdminSession("admin-sess");
      cookieState.set("vr_locale", "fr");

      const result = await stopImpersonation();

      expect(result.ok).toBe(false);
      expect(cookieState.get("vr_locale")).toBe("fr");
    });
  });
});

/**
 * Over HTTPS both cookies carry the __Host- prefix, so a sibling subdomain
 * cannot plant either one. The plain names are never read there.
 */
describe("impersonation over HTTPS", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOW_INSECURE_HTTP", "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("start writes both cookies under the prefixed names", async () => {
    seedAdminSession("admin-sess");
    expect(cookieState.has("__Host-vulnradar_session")).toBe(true);

    const result = await startImpersonation(1, 2);

    expect(result.ok).toBe(true);
    const impToken = cookieState.get("__Host-vulnradar_session");
    expect(impToken).toBeDefined();
    expect(impToken).not.toBe("admin-sess");
    expect(cookieState.get("__Host-imp_return_session")).toBe("admin-sess");
    expect(cookieState.has(AUTH_SESSION_COOKIE_NAME)).toBe(false);
    expect(cookieState.has("imp_return_session")).toBe(false);
    for (const name of [
      "__Host-vulnradar_session",
      "__Host-imp_return_session",
    ]) {
      expect(cookieOptions.get(name)).toMatchObject({
        secure: true,
        path: "/",
      });
      expect(cookieOptions.get(name)).not.toHaveProperty("domain");
    }
  });

  it("stop restores the admin under the prefixed name and expires the parked one", async () => {
    seedAdminSession("admin-sess");
    await startImpersonation(1, 2);
    cookieStore.delete.mockClear();

    const result = await stopImpersonation();

    expect(result.ok).toBe(true);
    expect(cookieState.get("__Host-vulnradar_session")).toBe("admin-sess");
    expect(cookieOptions.get("__Host-vulnradar_session")).toMatchObject({
      secure: true,
      path: "/",
    });
    expect(cookieState.has("__Host-imp_return_session")).toBe(false);
    // A browser ignores a __Host- expiry that is not Secure with Path=/.
    expect(cookieStore.delete).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "__Host-imp_return_session",
        secure: true,
        path: "/",
      }),
    );
  });

  // The planting case: a subdomain sets a plain imp_return_session holding a
  // token it wants restored. Stop must not see it.
  it("stop ignores a plain-named parked cookie", async () => {
    seedAdminSession("admin-sess");
    await startImpersonation(1, 2);
    cookieState.delete("__Host-imp_return_session");
    cookieState.set("imp_return_session", "planted");

    const result = await stopImpersonation();

    expect(result.ok).toBe(false);
    expect(cookieState.get("__Host-vulnradar_session")).not.toBe("planted");
  });
});
