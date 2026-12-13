import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import {
  makeCookieStore,
  makeHeaderStore,
  defaultSessionRow,
} from "../_test-harness";

/**
 * Route-level tests for GET and DELETE /api/v3/auth/sessions.
 *
 * Mocked at the network/database boundary only: the pg pool. getSession,
 * listUserSessions, and deleteAllSessions run for real against the mocked
 * pool. The route also clears the session cookie directly via
 * next/headers cookies() (not through destroySession()), so the fake
 * cookie jar has to reflect that.
 */

let sessionRow: Record<string, unknown> | null = null;
let sessionsDeleteCalls: unknown[][] = [];
let userSessionsRows: Record<string, unknown>[] = [];
let deviceTrustDeleteCalls: unknown[][] = [];
let sessionByIdDeleteCalls: unknown[][] = [];
let activeApiKeyCount = 0;

const mockQuery = vi.fn(async (sql: string, params: unknown[] = []) => {
  const s = sql.trim();
  if (s.startsWith("DELETE FROM sessions WHERE expires_at"))
    return { rows: [] };
  if (s.startsWith("DELETE FROM device_trust WHERE user_id = $1")) {
    deviceTrustDeleteCalls.push(params);
    return { rows: [] };
  }
  if (s.startsWith("DELETE FROM sessions WHERE id = $1")) {
    sessionByIdDeleteCalls.push(params);
    return { rows: [] };
  }
  if (s.includes("FROM api_keys") && s.includes("revoked_at IS NULL")) {
    return { rows: [{ count: activeApiKeyCount }] };
  }
  if (s.includes("SELECT s.user_id"))
    return { rows: sessionRow ? [sessionRow] : [] };
  if (s.startsWith("SELECT key, value FROM system_settings"))
    return { rows: [] };
  if (s.startsWith("SELECT id, ip_address, ipv4_address, user_agent"))
    return { rows: userSessionsRows };
  if (s.startsWith("DELETE FROM sessions WHERE user_id = $1")) {
    sessionsDeleteCalls.push(params);
    return { rows: [] };
  }
  return { rows: [] };
});

vi.mock("@/lib/database/db", () => ({
  default: {
    query: (sql: string, params?: unknown[]) => mockQuery(sql, params),
  },
}));

const { store: cookieStore, state: cookieState } = makeCookieStore();
const { store: headerStore } = makeHeaderStore();
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => cookieStore),
  headers: vi.fn(async () => headerStore),
}));

const { invalidateSettingsCache } = await import("@/lib/config/runtime-config");
const { AUTH_SESSION_COOKIE_NAME } = await import("@/lib/config/constants");
const { hashSessionId } = await import("@/lib/auth/auth");
const { GET, DELETE } = await import("@/app/api/internal/auth/sessions/route");

beforeEach(() => {
  mockQuery.mockClear();
  cookieState.clear();
  sessionRow = null;
  sessionsDeleteCalls = [];
  userSessionsRows = [];
  deviceTrustDeleteCalls = [];
  sessionByIdDeleteCalls = [];
  activeApiKeyCount = 0;
  invalidateSettingsCache();
});

describe("GET /api/v3/auth/sessions", () => {
  it("requires a session", async () => {
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it("returns the caller's own sessions, hashing the id and flagging the current one", async () => {
    // The cookie holds the bearer token; sessions.id holds its digest
    // (AUDIT-012#auth-07), so the "is this me" comparison has to hash the
    // cookie before comparing. Seeding the stored id as the digest of the
    // cookie value is what makes that assertable.
    cookieState.set(AUTH_SESSION_COOKIE_NAME, "raw-token-1");
    sessionRow = defaultSessionRow({ user_id: 33 });
    userSessionsRows = [
      {
        id: hashSessionId("raw-token-1"),
        ip_address: "2001:db8::1",
        ipv4_address: "203.0.113.5",
        user_agent:
          "Mozilla/5.0 (Windows NT 10.0) Chrome/120.0.0.0 Safari/537.36",
        created_at: "2026-01-01T00:00:00.000Z",
        expires_at: "2026-02-01T00:00:00.000Z",
      },
      {
        id: "raw-session-2",
        ip_address: "198.51.100.9",
        ipv4_address: null,
        user_agent: "curl/8.0",
        created_at: "2026-01-02T00:00:00.000Z",
        expires_at: "2026-02-01T00:00:00.000Z",
      },
    ];

    const res = await GET();
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.sessions).toHaveLength(2);

    const current = json.sessions.find(
      (s: { isCurrent: boolean }) => s.isCurrent,
    );
    const other = json.sessions.find(
      (s: { isCurrent: boolean }) => !s.isCurrent,
    );

    expect(current.id).toBe(hashSessionId(hashSessionId("raw-token-1")));
    expect(current.device).toBe("Chrome on Windows");
    expect(current.ipAddress).toBe("2001:db8::1");
    // The out-of-band IPv4 rides alongside the connection's IPv6.
    expect(current.ipv4Address).toBe("203.0.113.5");

    expect(other.id).toBe(hashSessionId("raw-session-2"));
    expect(other.device).toBe("curl");

    // Neither the raw bearer token nor the stored id may appear anywhere in
    // the response. The token is what httpOnly on the cookie exists to keep
    // away from an XSS payload; the stored id is the argument every
    // ownership check in lib/auth/auth.ts keys on.
    const body = JSON.stringify(json);
    expect(body).not.toContain("raw-token-1");
    expect(body).not.toContain(hashSessionId("raw-token-1"));
    expect(body).not.toContain("raw-session-2");
  });
});

describe("DELETE /api/v3/auth/sessions", () => {
  it("requires a session", async () => {
    const res = await DELETE();
    expect(res.status).toBe(401);
    expect(sessionsDeleteCalls).toHaveLength(0);
  });

  it("revokes every session for the user and clears the cookie", async () => {
    cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
    sessionRow = defaultSessionRow({ user_id: 33 });

    const res = await DELETE();
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(sessionsDeleteCalls).toEqual([[33]]);
    // Cleared with an empty value (maxAge: 0), not merely left as-is.
    expect(cookieState.get(AUTH_SESSION_COOKIE_NAME)).toBe("");
  });

  // "Sign out everywhere" used to leave every remembered device in place, so
  // a browser that had been trusted skipped the second factor on its next
  // sign-in, which is the one thing a full sign-out is meant to undo.
  it("forgets every trusted device as well", async () => {
    cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
    sessionRow = defaultSessionRow({ user_id: 33 });

    const res = await DELETE();

    expect(res.status).toBe(200);
    expect(deviceTrustDeleteCalls).toEqual([[33]]);
  });

  // API keys are not sessions and keep working; the answer says how many
  // so the page can say so and offer to revoke them.
  it("reports how many API keys are still active", async () => {
    cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
    sessionRow = defaultSessionRow({ user_id: 33 });
    activeApiKeyCount = 2;

    const res = await DELETE();
    const json = await res.json();

    expect(json.activeApiKeys).toBe(2);
    const countQuery = mockQuery.mock.calls.find(([sql]) =>
      sql.includes("FROM api_keys"),
    );
    expect(countQuery?.[1]).toEqual([33]);
  });

  it("ends a parked admin session when signing out everywhere during an impersonation", async () => {
    cookieState.set(AUTH_SESSION_COOKIE_NAME, "imp-token");
    cookieState.set("imp_return_session", "admin-token");
    sessionRow = defaultSessionRow({ user_id: 33, impersonated_by: 7 });

    const res = await DELETE();

    expect(res.status).toBe(200);
    expect(sessionByIdDeleteCalls).toEqual([[hashSessionId("admin-token")]]);
    expect(cookieState.has("imp_return_session")).toBe(false);
  });
});

/**
 * "Sign out everywhere" clears the cookie this browser holds. Over HTTPS that
 * is the __Host- one, and a browser only takes an expiry for it that is Secure
 * with Path=/.
 */
describe("DELETE /api/v3/auth/sessions over HTTPS", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOW_INSECURE_HTTP", "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("reads and clears the prefixed session cookie", async () => {
    const set = vi.spyOn(cookieStore, "set");
    cookieState.set("__Host-vulnradar_session", "session-1");
    sessionRow = defaultSessionRow({ user_id: 33 });

    const res = await DELETE();

    expect(res.status).toBe(200);
    expect(sessionsDeleteCalls).toEqual([[33]]);
    expect(set).toHaveBeenCalledWith(
      "__Host-vulnradar_session",
      "",
      expect.objectContaining({ secure: true, path: "/", maxAge: 0 }),
    );
    expect(cookieState.get("__Host-vulnradar_session")).toBe("");
  });

  it("treats a plain-named cookie as signed out", async () => {
    cookieState.set(AUTH_SESSION_COOKIE_NAME, "planted");
    sessionRow = defaultSessionRow({ user_id: 33 });

    const res = await DELETE();

    expect(res.status).toBe(401);
    expect(sessionsDeleteCalls).toHaveLength(0);
  });

  it("expires the prefixed parked admin cookie", async () => {
    const del = vi.spyOn(cookieStore, "delete");
    cookieState.set("__Host-vulnradar_session", "imp-token");
    cookieState.set("__Host-imp_return_session", "admin-token");
    sessionRow = defaultSessionRow({ user_id: 33, impersonated_by: 7 });

    await DELETE();

    expect(sessionByIdDeleteCalls).toEqual([[hashSessionId("admin-token")]]);
    expect(del).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "__Host-imp_return_session",
        secure: true,
        path: "/",
      }),
    );
  });
});
