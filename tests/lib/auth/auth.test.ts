import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/**
 * Tests for session IP binding (checkSessionIpBinding / getSession) plus a
 * light regression check on createSession, which is what records the IP
 * this feature later compares against.
 *
 * Mocked at the database and network boundary: pool.query and
 * sendNotificationEmail. getClientIp/getUserAgent are mocked too (the
 * request headers they read aren't available outside a real request),
 * but ipsInSameSubnet is left real via importOriginal so the actual
 * subnet math is exercised, not a stand-in for it.
 */

type Row = Record<string, unknown>;

const queries: { sql: string; params: unknown[] }[] = [];
let sessionRow: Row | null = null;
let settingsRows: Row[] = [];
let sessionsListRows: Row[] = [];
let deleteByIdAndUserRowCount = 0;
// What `SELECT EXISTS (SELECT 1 FROM users)` answers: false on a fresh
// install, where the first account decides who becomes super_admin.
let usersTableHasRows = true;
let alertInsertFails = false;

const mockQuery = vi.fn(async (sql: string, params: unknown[] = []) => {
  queries.push({ sql, params });
  const s = sql.trim();
  if (s.startsWith("SELECT EXISTS (SELECT 1 FROM users)")) {
    return { rows: [{ has_users: usersTableHasRows }] };
  }
  if (s.startsWith("DELETE FROM sessions WHERE expires_at")) {
    return { rows: [] };
  }
  if (s.includes("SELECT s.user_id")) {
    return { rows: sessionRow ? [sessionRow] : [] };
  }
  if (s.startsWith("SELECT key, value FROM system_settings")) {
    return { rows: settingsRows };
  }
  if (s.startsWith("SELECT id, ip_address, ipv4_address, user_agent")) {
    return { rows: sessionsListRows };
  }
  // More specific match first: deleteSessionById's two-param DELETE, vs.
  // checkSessionIpBinding's single-param DELETE below (both start with
  // "DELETE FROM sessions WHERE id").
  if (s.startsWith("DELETE FROM sessions WHERE id = $1 AND user_id = $2")) {
    return { rows: [], rowCount: deleteByIdAndUserRowCount };
  }
  if (s.startsWith("DELETE FROM sessions WHERE id")) {
    return { rows: [] };
  }
  if (s.startsWith("INSERT INTO sessions")) {
    return { rows: [] };
  }
  if (s.startsWith("INSERT INTO security_alerts")) {
    if (alertInsertFails) throw new Error("db down");
    return { rows: [{ id: 77 }] };
  }
  return { rows: [] };
});

// Statements run on a checked-out client, so a test can see which of them
// shared one transaction.
const clientStatements: { sql: string; params: unknown[] }[] = [];
let clientReleases = 0;
vi.mock("@/lib/database/db", () => ({
  default: {
    query: (sql: string, params?: unknown[]) => mockQuery(sql, params),
    connect: async () => ({
      query: (sql: string, params: unknown[] = []) => {
        clientStatements.push({ sql: sql.trim(), params });
        return mockQuery(sql, params);
      },
      release: () => {
        clientReleases += 1;
      },
    }),
  },
}));

const cookieState = new Map<string, string>();
const cookieStore = {
  get: vi.fn((name: string) => {
    const value = cookieState.get(name);
    return value === undefined ? undefined : { name, value };
  }),
  set: vi.fn((name: string, value: string) => {
    cookieState.set(name, value);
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

let currentIp = "unknown";
let currentUserAgent = "test-agent";

vi.mock("@/lib/api/request-utils", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/api/request-utils")>();
  return {
    ...actual,
    getClientIp: vi.fn(async () => currentIp),
    getUserAgent: vi.fn(async () => currentUserAgent),
  };
});

const mockSendNotificationEmail = vi.fn(async (_params: unknown) => {});
vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: (params: unknown) => mockSendNotificationEmail(params),
}));

const mockEmitAuditEvent = vi.fn();
vi.mock("@/lib/audit/record", () => ({
  emitAuditEvent: (...args: unknown[]) => mockEmitAuditEvent(...args),
}));

const {
  getSession,
  createSession,
  destroySession,
  checkSessionIpBinding,
  createUser,
  createOAuthUser,
  hashSessionId,
  listUserSessions,
  findUserSessionByHash,
  deleteSessionById,
} = await import("@/lib/auth/auth");
const { invalidateSettingsCache } = await import("@/lib/config/runtime-config");
const { AUTH_SESSION_COOKIE_NAME } = await import("@/lib/config/constants");

function enableSettingsRow(enabled: boolean, ipv4 = 24, ipv6 = 48) {
  settingsRows = [
    { key: "SESSION_IP_BINDING_ENABLED", value: String(enabled) },
    { key: "SESSION_IP_BINDING_IPV4_PREFIX", value: String(ipv4) },
    { key: "SESSION_IP_BINDING_IPV6_PREFIX", value: String(ipv6) },
  ];
}

beforeEach(() => {
  mockQuery.mockClear();
  mockSendNotificationEmail.mockClear();
  cookieStore.get.mockClear();
  cookieStore.set.mockClear();
  cookieStore.delete.mockClear();
  queries.length = 0;
  cookieState.clear();
  sessionRow = null;
  settingsRows = []; // no rows -> every setting resolves to its shipped default (disabled)
  sessionsListRows = [];
  deleteByIdAndUserRowCount = 0;
  usersTableHasRows = true;
  clientStatements.length = 0;
  clientReleases = 0;
  currentIp = "unknown";
  currentUserAgent = "test-agent";
  invalidateSettingsCache();
});

describe("checkSessionIpBinding", () => {
  const baseSession = { user_id: 1, email: "user@example.com" };

  it("passes silently when the feature is disabled (shipped default)", async () => {
    // settingsRows is empty -> resolver falls back to the shipped default,
    // which is false. See lib/config/config-values.ts.
    const ok = await checkSessionIpBinding("session-1", {
      ...baseSession,
      ip_address: "203.0.113.5",
    });
    expect(ok).toBe(true);
    expect(mockQuery).not.toHaveBeenCalledWith(
      expect.stringContaining("DELETE FROM sessions WHERE id"),
      expect.anything(),
    );
    expect(mockSendNotificationEmail).not.toHaveBeenCalled();
  });

  it("passes when enabled but no IP was recorded at session creation", async () => {
    enableSettingsRow(true);
    const ok = await checkSessionIpBinding("session-1", {
      ...baseSession,
      ip_address: null,
    });
    expect(ok).toBe(true);
    expect(mockSendNotificationEmail).not.toHaveBeenCalled();
  });

  it("passes when the current request's IP can't be determined", async () => {
    enableSettingsRow(true);
    currentIp = "unknown";
    const ok = await checkSessionIpBinding("session-1", {
      ...baseSession,
      ip_address: "203.0.113.5",
    });
    expect(ok).toBe(true);
    expect(mockSendNotificationEmail).not.toHaveBeenCalled();
  });

  it("passes silently for a same-subnet IP change (default /24)", async () => {
    enableSettingsRow(true);
    currentIp = "203.0.113.250"; // same /24 as below, different last octet
    const ok = await checkSessionIpBinding("session-1", {
      ...baseSession,
      ip_address: "203.0.113.5",
    });
    expect(ok).toBe(true);
    expect(
      queries.some((q) => q.sql.startsWith("DELETE FROM sessions WHERE id")),
    ).toBe(false);
    expect(mockSendNotificationEmail).not.toHaveBeenCalled();
  });

  it("ends the session and notifies the owner on a cross-subnet mismatch", async () => {
    enableSettingsRow(true);
    currentIp = "198.51.100.9"; // different /24 entirely
    currentUserAgent = "curl/8.0";

    const ok = await checkSessionIpBinding("session-1", {
      ...baseSession,
      ip_address: "203.0.113.5",
    });

    expect(ok).toBe(false);

    // Session row deleted -- same recoverable "log in again" path as an
    // expired session, never a permanent account lock.
    const deleteCall = queries.find((q) =>
      q.sql.startsWith("DELETE FROM sessions WHERE id"),
    );
    expect(deleteCall?.params).toEqual(["session-1"]);

    // Admin-visible security alert recorded.
    const alertCall = queries.find((q) =>
      q.sql.includes("INSERT INTO security_alerts"),
    );
    expect(alertCall).toBeTruthy();
    expect(alertCall?.params[0]).toBe(1); // user_id
    expect(alertCall?.sql).toContain("session_ip_mismatch");

    // Account owner notified by email.
    expect(mockSendNotificationEmail).toHaveBeenCalledTimes(1);
    const emailArgs = mockSendNotificationEmail.mock.calls[0][0] as {
      userId: number;
      userEmail: string;
      type: string;
    };
    expect(emailArgs.userId).toBe(1);
    expect(emailArgs.userEmail).toBe("user@example.com");
    expect(emailArgs.type).toBe("login_alerts");

    // And the alert itself reaches the audit log, pointing at its row.
    expect(mockEmitAuditEvent).toHaveBeenCalledWith({
      event: "security.alert_raised",
      targetUserId: 1,
      targetRef: 77,
      ip: "198.51.100.9",
      metadata: { alertId: 77, alertType: "session_ip_mismatch" },
    });
  });

  it("records no audit row when the alert itself could not be written", async () => {
    enableSettingsRow(true);
    currentIp = "198.51.100.9";
    mockEmitAuditEvent.mockClear();
    alertInsertFails = true;
    try {
      await checkSessionIpBinding("session-1", {
        ...baseSession,
        ip_address: "203.0.113.5",
      });
    } finally {
      alertInsertFails = false;
    }

    expect(mockEmitAuditEvent).not.toHaveBeenCalled();
    // The owner is still told.
    expect(mockSendNotificationEmail).toHaveBeenCalled();
  });

  it("respects an admin-configured tighter subnet (e.g. /32)", async () => {
    enableSettingsRow(true, 32, 128);
    currentIp = "203.0.113.6"; // one address off — same /24 but not /32
    const ok = await checkSessionIpBinding("session-1", {
      ...baseSession,
      ip_address: "203.0.113.5",
    });
    expect(ok).toBe(false);
  });
});

describe("getSession", () => {
  const futureExpiry = new Date(Date.now() + 60_000).toISOString();

  it("returns null when there is no session cookie", async () => {
    expect(await getSession()).toBeNull();
  });

  it("returns the user when the feature is off (default posture)", async () => {
    cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
    sessionRow = {
      user_id: 42,
      expires_at: futureExpiry,
      ip_address: "203.0.113.5",
      email: "user@example.com",
      name: "User",
      tos_accepted_at: null,
      disabled_at: null,
      role: "user",
    };
    currentIp = "8.8.8.8"; // wildly different network -- must not matter

    const session = await getSession();
    expect(session).toEqual({
      userId: 42,
      email: "user@example.com",
      name: "User",
      tosAcceptedAt: null,
      role: "user",
    });
    expect(cookieStore.delete).not.toHaveBeenCalled();
  });

  it("signs the user out (like an expired session) on a cross-subnet mismatch", async () => {
    enableSettingsRow(true);
    cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
    sessionRow = {
      user_id: 42,
      expires_at: futureExpiry,
      ip_address: "203.0.113.5",
      email: "user@example.com",
      name: "User",
      tos_accepted_at: null,
      disabled_at: null,
      role: "user",
    };
    currentIp = "8.8.8.8";

    const session = await getSession();
    expect(session).toBeNull();
    expect(cookieStore.delete).toHaveBeenCalledWith(AUTH_SESSION_COOKIE_NAME);
    expect(
      queries.some((q) => q.sql.startsWith("DELETE FROM sessions WHERE id")),
    ).toBe(true);
  });

  // Server components (the /credits pages) read cookies but cannot write
  // them, so Next throws from cookieStore.delete(). Each of the three places
  // getSession() drops a dead cookie must still end in null, not a 500.
  describe("with a read-only cookie store (server component render)", () => {
    const readOnly = () => {
      cookieStore.delete.mockImplementationOnce(() => {
        throw new Error(
          "Cookies can only be modified in a Server Action or Route Handler.",
        );
      });
    };

    it("returns null when the session row no longer exists", async () => {
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-gone");
      sessionRow = null;
      readOnly();

      await expect(getSession()).resolves.toBeNull();
      expect(cookieStore.delete).toHaveBeenCalledWith(AUTH_SESSION_COOKIE_NAME);
    });

    it("returns null when the session has expired, and still deletes the row", async () => {
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-old");
      sessionRow = {
        user_id: 42,
        expires_at: new Date(Date.now() - 60_000).toISOString(),
        ip_address: null,
        email: "user@example.com",
        name: "User",
        tos_accepted_at: null,
        disabled_at: null,
        role: "user",
      };
      readOnly();

      await expect(getSession()).resolves.toBeNull();
      expect(cookieStore.delete).toHaveBeenCalledWith(AUTH_SESSION_COOKIE_NAME);
      expect(
        queries.some((q) => q.sql.startsWith("DELETE FROM sessions WHERE id")),
      ).toBe(true);
    });

    it("returns null on an ip-binding mismatch", async () => {
      enableSettingsRow(true);
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-moved");
      sessionRow = {
        user_id: 42,
        expires_at: futureExpiry,
        ip_address: "203.0.113.5",
        email: "user@example.com",
        name: "User",
        tos_accepted_at: null,
        disabled_at: null,
        role: "user",
      };
      currentIp = "8.8.8.8";
      readOnly();

      await expect(getSession()).resolves.toBeNull();
      expect(cookieStore.delete).toHaveBeenCalledWith(AUTH_SESSION_COOKIE_NAME);
    });
  });
});

describe("createUser", () => {
  /**
   * super-admin bootstrap (item 5 of the super_admin feature): the INSERT
   * itself decides 'super_admin' vs 'user' via a CASE/NOT EXISTS subquery
   * evaluated by Postgres, not by any application-level branch. These
   * tests assert the exact SQL text carries that guard (a regression here
   * would silently break "the first-ever signup becomes super_admin")
   * and that createUser returns whatever role the database reports back,
   * rather than assuming one.
   */
  it("sends an INSERT with the super-admin bootstrap CASE/NOT EXISTS guard", async () => {
    await createUser("first@example.com", "password123", "First User");
    const insertCall = queries.find((q) => q.sql.includes("INSERT INTO users"));
    expect(insertCall).toBeTruthy();
    expect(insertCall!.sql).toContain(
      "CASE WHEN NOT EXISTS (SELECT 1 FROM users) THEN 'super_admin' ELSE 'user' END",
    );
    expect(insertCall!.params).toEqual([
      "first@example.com",
      expect.any(String),
      "First User",
      // Fourth param drives email_verified_at. Email is not configured in the
      // test environment, and on an instance that cannot send mail a
      // verification requirement is an inescapable lockout rather than a
      // stricter posture (AUDIT-014#host-04), so the account is created
      // already verified. With SMTP configured this is false and verification
      // is still required.
      true,
      // scans_private_by_default: NEW_ACCOUNT_SCANS_PRIVATE ships off.
      false,
    ]);
    expect(insertCall!.sql).toContain(
      "CASE WHEN $4::boolean THEN NOW() ELSE NULL END",
    );
  }, 20000);

  it("starts a new account with private scans once NEW_ACCOUNT_SCANS_PRIVATE is on", async () => {
    settingsRows = [{ key: "NEW_ACCOUNT_SCANS_PRIVATE", value: "true" }];

    await createUser("third@example.com", "password123");

    const insertCall = queries.find((q) => q.sql.includes("INSERT INTO users"));
    expect(insertCall!.sql).toContain("scans_private_by_default");
    expect(insertCall!.params[4]).toBe(true);
  }, 20000);

  it("returns the role reported back by the database (server-decided, not client-decided)", async () => {
    const answer = mockQuery.getMockImplementation()!;
    mockQuery.mockImplementation(
      async (sql: string, params: unknown[] = []) => {
        if (!sql.includes("INSERT INTO users")) return answer(sql, params);
        queries.push({ sql, params });
        return {
          rows: [
            {
              id: 1,
              email: "first@example.com",
              name: null,
              plan: "free",
              beta_access: false,
              role: "super_admin",
            },
          ],
        };
      },
    );
    try {
      const user = await createUser("first@example.com", "password123");
      expect(user.role).toBe("super_admin");
      expect(user.id).toBe(1);
    } finally {
      mockQuery.mockImplementation(answer);
    }
  }, 20000);

  // Two first signups at once could both see an empty table inside their
  // INSERT and both become super_admin. On an empty table the INSERT now runs
  // in a transaction behind one advisory lock, so the second waits, then
  // sees the first account and gets 'user'.
  describe("on an empty users table", () => {
    beforeEach(() => {
      usersTableHasRows = false;
    });

    it("decides the first account's role behind an advisory lock, in one transaction", async () => {
      await createUser("first@example.com", "password123", "First User");

      const sqls = clientStatements.map((q) => q.sql);
      expect(sqls[0]).toBe("BEGIN");
      expect(sqls[1]).toBe("SELECT pg_advisory_xact_lock(hashtext($1))");
      expect(clientStatements[1].params).toEqual(["users:first-account-role"]);
      expect(sqls[2]).toContain("INSERT INTO users");
      expect(sqls[2]).toContain(
        "CASE WHEN NOT EXISTS (SELECT 1 FROM users) THEN 'super_admin' ELSE 'user' END",
      );
      expect(sqls[3]).toBe("COMMIT");
      expect(clientReleases).toBe(1);
    }, 20000);

    it("does the same for an OAuth sign-up", async () => {
      await createOAuthUser("new@example.com", "New User", "google", {
        id: "g-1",
        avatarUrl: null,
      });

      const sqls = clientStatements.map((q) => q.sql);
      expect(sqls[0]).toBe("BEGIN");
      expect(sqls[1]).toBe("SELECT pg_advisory_xact_lock(hashtext($1))");
      expect(sqls[2]).toContain("INSERT INTO users");
      expect(sqls[3]).toBe("COMMIT");
    });

    it("rolls back and releases the client when the INSERT fails", async () => {
      const answer = mockQuery.getMockImplementation()!;
      mockQuery.mockImplementation(
        async (sql: string, params: unknown[] = []) => {
          if (sql.includes("INSERT INTO users")) {
            throw new Error("duplicate key value violates unique constraint");
          }
          return answer(sql, params);
        },
      );
      try {
        await expect(
          createOAuthUser("new@example.com", "New User", "github"),
        ).rejects.toThrow("duplicate key");
      } finally {
        mockQuery.mockImplementation(answer);
      }

      expect(clientStatements.map((q) => q.sql)).toContain("ROLLBACK");
      expect(clientReleases).toBe(1);
    });
  });

  it("takes no lock once any account exists", async () => {
    await createUser("second@example.com", "password123");

    expect(clientStatements).toHaveLength(0);
    expect(queries.some((q) => q.sql.includes("INSERT INTO users"))).toBe(true);
  }, 20000);

  it("lowercases and trims the email before inserting", async () => {
    await createUser("  Second@Example.com  ", "password123");
    const insertCall = queries.find((q) => q.sql.includes("INSERT INTO users"));
    expect(insertCall!.params[0]).toBe("second@example.com");
  }, 20000);
});

describe("createOAuthUser", () => {
  /**
   * A social sign-up (Google/GitHub/Discord via
   * app/api/v3/auth/oauth/[provider]/callback) must mark the account's
   * email verified at creation -- the provider already proved control of
   * the address, so the user should never be asked to verify it again.
   * These tests pin that invariant onto the actual INSERT SQL (not a
   * value read back through a mock) so a regression that drops the
   * email_verified_at column can't slip through. Password signup, by
   * contrast, intentionally leaves it null (createUser tests above never
   * touch it).
   */
  it("sets email_verified_at = NOW() when a provider identity is supplied (identity branch)", async () => {
    await createOAuthUser("New@Example.com", "New User", "discord", {
      id: "1234567890",
      avatarUrl: "https://cdn.discordapp.com/avatars/1234567890/abc.png",
    });
    const insertCall = queries.find((q) => q.sql.includes("INSERT INTO users"));
    expect(insertCall).toBeTruthy();
    expect(insertCall!.sql).toContain("email_verified_at");
    expect(insertCall!.sql).toContain("NOW()");
    // The provider's own identity columns are written alongside it.
    expect(insertCall!.sql).toContain("discord_id");
    expect(insertCall!.sql).toContain("discord_email");
    // Email is normalized (lowercased/trimmed) before storage.
    expect(insertCall!.params[0]).toBe("new@example.com");
  }, 20000);

  it("sets email_verified_at = NOW() when no provider identity is supplied (fallback branch)", async () => {
    await createOAuthUser("Fallback@Example.com", "Fallback User", "google");
    const insertCall = queries.find((q) => q.sql.includes("INSERT INTO users"));
    expect(insertCall).toBeTruthy();
    expect(insertCall!.sql).toContain("email_verified_at");
    expect(insertCall!.sql).toContain("NOW()");
    expect(insertCall!.params[0]).toBe("fallback@example.com");
  }, 20000);

  it.each([
    ["identity", { id: "1234567890", avatarUrl: null }],
    ["fallback", undefined],
  ] as const)(
    "starts a social sign-up with private scans once NEW_ACCOUNT_SCANS_PRIVATE is on (%s branch)",
    async (_branch, identity) => {
      settingsRows = [{ key: "NEW_ACCOUNT_SCANS_PRIVATE", value: "true" }];

      await createOAuthUser("Social@Example.com", "Social", "github", identity);

      const insertCall = queries.find((q) =>
        q.sql.includes("INSERT INTO users"),
      );
      expect(insertCall!.sql).toContain("scans_private_by_default");
      expect(insertCall!.params.at(-1)).toBe(true);
    },
    20000,
  );

  it("leaves a social sign-up on public-by-default while the setting is off", async () => {
    await createOAuthUser("Off@Example.com", "Off", "google");

    const insertCall = queries.find((q) => q.sql.includes("INSERT INTO users"));
    expect(insertCall!.params.at(-1)).toBe(false);
  }, 20000);
});

describe("createSession", () => {
  it("records the IP and user agent for later comparison", async () => {
    cookieStore.set.mockClear();
    const token = await createSession(7, "203.0.113.5", "test-ua");
    expect(typeof token).toBe("string");

    const insertCall = queries.find((q) =>
      q.sql.startsWith("INSERT INTO sessions"),
    );
    expect(insertCall?.params).toEqual([
      hashSessionId(token),
      7,
      expect.any(Date),
      "203.0.113.5",
      "test-ua",
    ]);
    expect(cookieStore.set).toHaveBeenCalledWith(
      AUTH_SESSION_COOKIE_NAME,
      token,
      expect.objectContaining({ httpOnly: true }),
    );
  });

  // AUDIT-012#auth-07: sessions were the only credential class in this
  // codebase stored verbatim, so any read of the table (a backup, a replica,
  // a blind SQLi) handed out ready-to-paste cookies. The cookie and the
  // primary key must never be the same string again.
  it("never writes the cookie's bearer token into the database", async () => {
    queries.length = 0;
    const token = await createSession(7, "203.0.113.5", "test-ua");
    const insertCall = queries.find((q) =>
      q.sql.startsWith("INSERT INTO sessions"),
    );
    expect(insertCall?.params[0]).not.toBe(token);
    expect(insertCall?.params[0]).toBe(hashSessionId(token));
    // sha256 hex is exactly the width of the existing VARCHAR(64) column.
    expect(String(insertCall?.params[0])).toHaveLength(64);
  });

  it("looks a session up by the digest of the cookie, not the cookie itself", async () => {
    const token = "a".repeat(64);
    cookieStore.get.mockReturnValue({
      name: AUTH_SESSION_COOKIE_NAME,
      value: token,
    });
    queries.length = 0;
    await getSession();
    const selectCall = queries.find((q) => q.sql.includes("FROM sessions s"));
    expect(selectCall?.params).toEqual([hashSessionId(token)]);
  });

  /**
   * Settings-wiring regression: SESSION_TIMEOUT_DAYS (server-side row
   * expiry) and SESSION_MAX_AGE_DAYS (browser cookie Max-Age) are two
   * distinct, independently admin-configurable registry keys. A prior bug
   * had createSession reading only a compiled AUTH_SESSION_MAX_AGE
   * constant for both, so an admin edit to either setting had zero effect
   * on a freshly created session. These assert the live database values
   * (not the shipped defaults) actually reach both the DB row and the
   * cookie, and that they can legitimately differ from each other.
   */
  it("honors admin-configured SESSION_TIMEOUT_DAYS and SESSION_MAX_AGE_DAYS independently", async () => {
    settingsRows = [
      { key: "SESSION_TIMEOUT_DAYS", value: "3" },
      { key: "SESSION_MAX_AGE_DAYS", value: "1" },
    ];
    cookieStore.set.mockClear();

    const before = Date.now();
    const id = await createSession(7, "203.0.113.5", "test-ua");
    const after = Date.now();

    const insertCall = queries.find((q) =>
      q.sql.startsWith("INSERT INTO sessions"),
    );
    const expiresAt = insertCall?.params[2] as Date;
    const expiresMs = expiresAt.getTime();
    // DB row expiry follows SESSION_TIMEOUT_DAYS = 3 days, not the shipped
    // default and not SESSION_MAX_AGE_DAYS.
    expect(expiresMs).toBeGreaterThanOrEqual(before + 3 * 24 * 60 * 60 * 1000);
    expect(expiresMs).toBeLessThanOrEqual(after + 3 * 24 * 60 * 60 * 1000);

    // Cookie Max-Age follows SESSION_MAX_AGE_DAYS = 1 day, in seconds.
    expect(cookieStore.set).toHaveBeenCalledWith(
      AUTH_SESSION_COOKIE_NAME,
      id,
      expect.objectContaining({ maxAge: 1 * 24 * 60 * 60 }),
    );
  });
});

/**
 * hashSessionId / listUserSessions / findUserSessionByHash /
 * deleteSessionById back the account-owner session list in
 * app/api/v3/auth/sessions/route.ts and [id]/route.ts. The IDOR guarantee
 * (a hash can only ever resolve to a session belonging to the userId it
 * was looked up under) is exercised again, end-to-end through the real
 * routes, in tests/app/api/v3/auth/sessions/[id]/route.test.ts -- these
 * cover the query shapes and hash properties directly.
 */
describe("hashSessionId", () => {
  it("is deterministic for the same input", () => {
    expect(hashSessionId("session-abc")).toBe(hashSessionId("session-abc"));
  });

  it("differs for different session ids", () => {
    expect(hashSessionId("session-abc")).not.toBe(hashSessionId("session-xyz"));
  });

  it("never returns the raw session id itself", () => {
    const raw = "super-secret-bearer-token";
    expect(hashSessionId(raw)).not.toBe(raw);
    expect(hashSessionId(raw)).not.toContain(raw);
  });
});

describe("listUserSessions", () => {
  it("scopes the query to the given user_id and only unexpired sessions", async () => {
    sessionsListRows = [
      {
        id: "sess-1",
        ip_address: "203.0.113.5",
        user_agent: "curl/8.0",
        created_at: "2026-01-01T00:00:00.000Z",
        expires_at: "2026-02-01T00:00:00.000Z",
      },
    ];

    const rows = await listUserSessions(99);

    expect(rows).toEqual(sessionsListRows);
    const call = queries.find(
      (q) => q.sql.includes("FROM sessions") && q.sql.includes("WHERE user_id"),
    );
    expect(call?.sql).toContain("WHERE user_id = $1 AND expires_at > NOW()");
    expect(call?.params).toEqual([99]);
  });
});

describe("findUserSessionByHash", () => {
  it("resolves a hash back to the real session id for that user", async () => {
    sessionsListRows = [
      {
        id: "sess-1",
        ip_address: null,
        user_agent: null,
        created_at: "2026-01-01T00:00:00.000Z",
        expires_at: "2026-02-01T00:00:00.000Z",
      },
      {
        id: "sess-2",
        ip_address: null,
        user_agent: null,
        created_at: "2026-01-02T00:00:00.000Z",
        expires_at: "2026-02-01T00:00:00.000Z",
      },
    ];

    const match = await findUserSessionByHash(1, hashSessionId("sess-2"));
    expect(match).toEqual({ id: "sess-2" });
  });

  it("returns null when the hash matches none of that user's sessions (IDOR guard)", async () => {
    // Simulates user 1 trying to resolve a hash that belongs to a
    // session owned by a different user: listUserSessions(1) never
    // returns that other user's row in the first place, so no hash of
    // theirs can ever match here.
    sessionsListRows = [
      {
        id: "sess-1",
        ip_address: null,
        user_agent: null,
        created_at: "2026-01-01T00:00:00.000Z",
        expires_at: "2026-02-01T00:00:00.000Z",
      },
    ];

    const match = await findUserSessionByHash(
      1,
      hashSessionId("someone-elses-session"),
    );
    expect(match).toBeNull();
  });
});

describe("deleteSessionById", () => {
  it("sends a DELETE scoped to both id and user_id, and reports success", async () => {
    deleteByIdAndUserRowCount = 1;
    const ok = await deleteSessionById(7, "sess-1");
    expect(ok).toBe(true);

    const call = queries.find((q) =>
      q.sql.startsWith("DELETE FROM sessions WHERE id = $1 AND user_id = $2"),
    );
    expect(call?.params).toEqual(["sess-1", 7]);
  });

  it("reports failure when no row matched (wrong user_id, or no such session)", async () => {
    deleteByIdAndUserRowCount = 0;
    const ok = await deleteSessionById(7, "sess-not-mine");
    expect(ok).toBe(false);
  });
});

/**
 * Over HTTPS the session cookie is __Host-vulnradar_session, which a browser
 * accepts only from this exact host. The plain name is what a sibling
 * subdomain could plant, so it is never read there: 4.0.0 signs everyone out
 * once instead of falling back to it.
 */
describe("the session cookie over HTTPS", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOW_INSECURE_HTTP", "");
    // An earlier case pins get() to one value; this block needs the jar.
    cookieStore.get.mockReset();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("createSession writes the prefixed name, Secure, at Path=/", async () => {
    const token = await createSession(7, "203.0.113.5", "test-ua");
    expect(cookieStore.set).toHaveBeenCalledWith(
      "__Host-vulnradar_session",
      token,
      expect.objectContaining({
        httpOnly: true,
        secure: true,
        sameSite: "lax",
        path: "/",
      }),
    );
    expect(cookieStore.set).not.toHaveBeenCalledWith(
      AUTH_SESSION_COOKIE_NAME,
      expect.anything(),
      expect.anything(),
    );
    expect(cookieStore.set).toHaveBeenCalledWith(
      "__Host-vulnradar_session",
      token,
      expect.not.objectContaining({ domain: expect.anything() }),
    );
  });

  it("getSession treats a plain-named cookie as signed out", async () => {
    cookieState.set(AUTH_SESSION_COOKIE_NAME, "planted");
    sessionRow = {
      user_id: 666,
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      ip_address: null,
      email: "attacker@example.com",
      name: "Attacker",
      tos_accepted_at: null,
      disabled_at: null,
      role: "user",
    };
    expect(await getSession()).toBeNull();
    expect(queries.some((q) => q.sql.includes("FROM sessions s"))).toBe(false);
  });

  it("getSession reads the prefixed cookie", async () => {
    cookieState.set("__Host-vulnradar_session", "session-1");
    sessionRow = {
      user_id: 42,
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      ip_address: null,
      email: "user@example.com",
      name: "User",
      tos_accepted_at: null,
      disabled_at: null,
      role: "user",
    };
    expect((await getSession())?.userId).toBe(42);
  });

  // A browser ignores a __Host- expiry that is not Secure with Path=/, and
  // Next's delete(name) writes no Secure, so sign-out spells it out.
  it("destroySession expires both cookies with the attributes a browser accepts", async () => {
    cookieState.set("__Host-vulnradar_session", "session-1");
    cookieState.set("__Host-imp_return_session", "admin-1");
    await destroySession();
    for (const name of [
      "__Host-vulnradar_session",
      "__Host-imp_return_session",
    ]) {
      expect(cookieStore.delete).toHaveBeenCalledWith(
        expect.objectContaining({ name, secure: true, path: "/", maxAge: 0 }),
      );
      expect(cookieState.has(name)).toBe(false);
    }
  });
});
