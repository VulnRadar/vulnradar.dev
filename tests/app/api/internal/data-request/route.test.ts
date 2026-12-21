/**
 * Route-level tests for GET/POST /api/v3/data-request, the GDPR-style
 * "download my data" export flow.
 *
 * The database is mocked (network/DB boundary) and getSession is mocked
 * (auth boundary). Every one of the ~20 queries this route issues takes
 * `session.userId` (or, for the two data_requests writes, `[session.userId,
 * jsonString]`) as its first bound parameter, so the cross-user-leak check
 * below asserts that invariant across every call the mock ever recorded
 * rather than re-deriving each query's exact SQL text.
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
  getClientIp: vi.fn(async () => "203.0.113.1"),
  getUserAgent: vi.fn(async () => "vitest"),
}));

const mockSendNotificationEmail = vi.fn();
vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: (...args: unknown[]) =>
    mockSendNotificationEmail(...args),
}));

const { GET, POST } = await import("@/app/api/internal/data-request/route");

const SESSION = { userId: 42 };
const FIXTURE_FINGERPRINT =
  "5f1c0a9e7b3d42e8a6c1f0b9d8e7a6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a1f0e9";
const DEVICE_TRUST_ROW = {
  id: 1,
  user_id: 42,
  device_fingerprint: FIXTURE_FINGERPRINT,
  device_name: "Laptop",
  ip_address: "203.0.113.1",
  user_agent: "vitest",
  last_used_at: "2026-01-02T00:00:00.000Z",
  created_at: "2026-01-01T00:00:00.000Z",
  expires_at: "2026-02-01T00:00:00.000Z",
};

const SECRET_URL = "https://discord.com/api/webhooks/1/s3cr3t-token";

/**
 * The stored copy is sealed under API_KEY_ENCRYPTION_KEY, which the unit tier
 * does not set globally, so the tests that need it set it for their own body.
 */
async function withEncryptionKey(body: () => Promise<void>): Promise<void> {
  const previous = process.env.API_KEY_ENCRYPTION_KEY;
  process.env.API_KEY_ENCRYPTION_KEY = "a".repeat(64);
  try {
    await body();
  } finally {
    if (previous === undefined) delete process.env.API_KEY_ENCRYPTION_KEY;
    else process.env.API_KEY_ENCRYPTION_KEY = previous;
    vi.restoreAllMocks();
  }
}

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue(SESSION);
  mockSendNotificationEmail.mockReset();
  mockSendNotificationEmail.mockResolvedValue(undefined);
});

function postRequest(): NextRequest {
  return new NextRequest("http://localhost/api/v3/data-request", {
    method: "POST",
  });
}

/**
 * Routes every query issued by POST's data-gathering fan-out and the
 * subsequent UPDATE/INSERT into data_requests. Everything not otherwise
 * special-cased returns an empty result set, matching a brand-new account
 * with no scan history, teams, badges, etc.
 */
function routeQueries({
  priorDownloadAt,
  updateRowCount = 1,
  notifRow = null,
  hasUserRow = true,
  aiConfigRow = null,
  githubConnectionRow = null,
  securityAlertsRows = [],
}: {
  priorDownloadAt?: string | null;
  updateRowCount?: number;
  notifRow?: Record<string, unknown> | null;
  hasUserRow?: boolean;
  aiConfigRow?: Record<string, unknown> | null;
  githubConnectionRow?: Record<string, unknown> | null;
  securityAlertsRows?: Record<string, unknown>[];
} = {}) {
  mockQuery.mockImplementation(async (sql: string) => {
    if (
      /FROM data_requests WHERE user_id = \$1 AND downloaded_at IS NOT NULL/.test(
        sql,
      )
    ) {
      return {
        rows: priorDownloadAt ? [{ downloaded_at: priorDownloadAt }] : [],
      };
    }
    if (/UPDATE data_requests SET data/.test(sql)) {
      return { rows: [], rowCount: updateRowCount };
    }
    if (/INSERT INTO data_requests/.test(sql)) {
      return { rows: [], rowCount: 1 };
    }
    if (/FROM notification_preferences/.test(sql)) {
      return { rows: notifRow ? [notifRow] : [] };
    }
    if (/FROM user_ai_configs/.test(sql)) {
      return { rows: aiConfigRow ? [aiConfigRow] : [] };
    }
    if (/FROM github_connections/.test(sql)) {
      return { rows: githubConnectionRow ? [githubConnectionRow] : [] };
    }
    if (/FROM security_alerts/.test(sql)) {
      return { rows: securityAlertsRows };
    }
    if (/FROM device_trust/.test(sql)) {
      // Answers with only the columns the statement names, the way Postgres
      // would, so what the export holds follows from the route's projection.
      const projection = sql.slice(0, sql.indexOf("FROM device_trust"));
      return {
        rows: [
          Object.fromEntries(
            Object.entries(DEVICE_TRUST_ROW).filter(([column]) =>
              new RegExp(`\\b${column}\\b`).test(projection),
            ),
          ),
        ],
      };
    }
    if (/FROM users WHERE id = \$1/.test(sql)) {
      return {
        rows: hasUserRow ? [{ id: 42, email: "user@example.com" }] : [],
      };
    }
    return { rows: [] };
  });
}

describe("GET /api/v3/data-request", () => {
  it("requires authentication", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await GET();
    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  // The stored copy is the customer's whole account in one file. Staff who
  // need it have the admin panel's export, which is audited.
  it("refuses while staff impersonate the user, reading nothing", async () => {
    mockGetSession.mockResolvedValue({ ...SESSION, impersonatedBy: 2 });
    const res = await GET();
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.impersonationBlocked).toBe(true);
    expect(json).not.toHaveProperty("data");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("reports no data and an open cooldown when nothing has ever been exported", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await GET();
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({
      hasData: false,
      canDownloadNew: true,
      lastDownloadAt: null,
    });
    expect(mockQuery.mock.calls[0][1]).toEqual([42]);
  });

  it("blocks a new download while inside the 30-day cooldown", async () => {
    const recentDownload = new Date(Date.now() - 1000).toISOString();
    mockQuery.mockResolvedValueOnce({
      rows: [{ downloaded_at: recentDownload }],
    });
    const res = await GET();
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.hasData).toBe(true);
    expect(json.canDownloadNew).toBe(false);
    expect(json.cooldownEndsAt).toBeTruthy();
  });

  it("allows a new download once the cooldown has elapsed", async () => {
    const oldDownload = new Date(
      Date.now() - 31 * 24 * 60 * 60 * 1000,
    ).toISOString();
    mockQuery.mockResolvedValueOnce({
      rows: [{ downloaded_at: oldDownload }],
    });
    const res = await GET();
    const json = await res.json();

    expect(json.canDownloadNew).toBe(true);
  });

  // device_trust.device_fingerprint is the raw value of the "remember this
  // device" cookie: whoever holds it skips the second factor on that account.
  // Exports written before it was dropped from the projection still carry it
  // in data_requests.data, so the stored copy is scrubbed on the way out and
  // written back without it.
  it("serves a stored export without the device trust tokens, and scrubs the stored copy", async () => {
    const stored = {
      exportedAt: "2026-01-01T00:00:00.000Z",
      account: { id: 42 },
      deviceTrust: [
        {
          id: 1,
          device_fingerprint: FIXTURE_FINGERPRINT,
          device_name: "Laptop",
        },
        { id: 2, device_fingerprint: `${FIXTURE_FINGERPRINT}2` },
      ],
    };
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          data: JSON.stringify(stored, null, 2),
          downloaded_at: new Date(Date.now() - 1000).toISOString(),
        },
      ],
    });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 });

    const res = await GET();
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(typeof json.data).toBe("string");
    expect(json.data).not.toContain(FIXTURE_FINGERPRINT);
    const served = JSON.parse(json.data);
    expect(served.deviceTrust).toEqual([
      { id: 1, device_name: "Laptop" },
      { id: 2 },
    ]);
    expect(served.account).toEqual({ id: 42 });

    const writeBack = mockQuery.mock.calls.find((c) =>
      /UPDATE data_requests SET data/.test(String(c[0])),
    );
    expect(writeBack).toBeDefined();
    expect(writeBack![1][0]).toBe(42);
    expect(String(writeBack![1][1])).not.toContain(FIXTURE_FINGERPRINT);
    // Only over the copy that was read, so an export saved in between (which
    // holds no token) is not replaced with this older one.
    expect(String(writeBack![0])).toMatch(/AND data = \$3/);
    expect(writeBack![1][2]).toBe(JSON.stringify(stored, null, 2));
  });

  it("leaves a stored export with no device trust tokens untouched", async () => {
    const data = JSON.stringify({ deviceTrust: [{ id: 1 }] }, null, 2);
    mockQuery.mockResolvedValueOnce({
      rows: [{ data, downloaded_at: new Date().toISOString() }],
    });

    const json = await (await GET()).json();

    expect(json.data).toBe(data);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("opens a stored copy that is ciphertext and serves the export it holds", async () => {
    await withEncryptionKey(async () => {
      const { encryptApiKey } = await import("@/lib/auth/crypto");
      const data = JSON.stringify({ webhooks: [{ url: SECRET_URL }] }, null, 2);
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            data: encryptApiKey(data),
            downloaded_at: new Date().toISOString(),
          },
        ],
      });

      const json = await (await GET()).json();

      expect(json.data).toBe(data);
      expect(mockQuery).toHaveBeenCalledTimes(1);
    });
  });

  it("still serves a plaintext copy stored before the export was encrypted", async () => {
    await withEncryptionKey(async () => {
      const data = JSON.stringify({ webhooks: [{ url: SECRET_URL }] }, null, 2);
      mockQuery.mockResolvedValueOnce({
        rows: [{ data, downloaded_at: new Date().toISOString() }],
      });

      expect((await (await GET()).json()).data).toBe(data);
    });
  });

  it("serves nothing for a stored copy that does not decrypt, rather than the ciphertext", async () => {
    await withEncryptionKey(async () => {
      const { encryptApiKey } = await import("@/lib/auth/crypto");
      const foreign = encryptApiKey("{}");
      process.env.API_KEY_ENCRYPTION_KEY = "b".repeat(64);
      vi.spyOn(console, "error").mockImplementation(() => {});
      mockQuery.mockResolvedValueOnce({
        rows: [{ data: foreign, downloaded_at: new Date().toISOString() }],
      });

      const json = await (await GET()).json();

      expect(json.hasData).toBe(true);
      expect(json.data).toBeNull();
      expect(JSON.stringify(json)).not.toContain(foreign);
    });
  });

  it("writes the scrubbed copy back encrypted, guarded on the ciphertext it read", async () => {
    await withEncryptionKey(async () => {
      const { decryptApiKey, encryptApiKey } =
        await import("@/lib/auth/crypto");
      const plaintext = JSON.stringify(
        {
          deviceTrust: [{ id: 1, device_fingerprint: FIXTURE_FINGERPRINT }],
          webhooks: [{ url: SECRET_URL }],
        },
        null,
        2,
      );
      const ciphertext = encryptApiKey(plaintext);
      mockQuery.mockResolvedValueOnce({
        rows: [{ data: ciphertext, downloaded_at: new Date().toISOString() }],
      });
      mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 });

      const json = await (await GET()).json();
      expect(json.data).not.toContain(FIXTURE_FINGERPRINT);
      expect(JSON.parse(json.data).webhooks[0].url).toBe(SECRET_URL);

      const writeBack = mockQuery.mock.calls.find((c) =>
        /UPDATE data_requests SET data/.test(String(c[0])),
      );
      const written = String(writeBack![1][1]);
      expect(written).not.toContain(SECRET_URL);
      expect(written).not.toContain("deviceTrust");
      expect(decryptApiKey(written)).toBe(json.data);
      expect(writeBack![1][2]).toBe(ciphertext);
    });
  });

  it("fails open to the 'no data yet' shape on a database error", async () => {
    mockQuery.mockRejectedValueOnce(new Error("db down"));
    const res = await GET();
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({
      hasData: false,
      canDownloadNew: true,
      lastDownloadAt: null,
    });
  });
});

describe("POST /api/v3/data-request", () => {
  it("requires authentication", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await POST(postRequest());
    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("refuses while staff impersonate the user, gathering nothing and mailing nobody", async () => {
    mockGetSession.mockResolvedValue({ ...SESSION, impersonatedBy: 2 });
    const res = await POST(postRequest());
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.impersonationBlocked).toBe(true);
    expect(json.error).toMatch(/Exporting your data is not available/);
    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockSendNotificationEmail).not.toHaveBeenCalled();
  });

  it("rejects a new request within the 30-day cooldown without gathering any data", async () => {
    const recentDownload = new Date(Date.now() - 1000).toISOString();
    mockQuery.mockResolvedValueOnce({
      rows: [{ downloaded_at: recentDownload }],
    });

    const res = await POST(postRequest());
    const json = await res.json();

    expect(res.status).toBe(429);
    expect(json.error).toMatch(/once every 30 days/);
    // The cooldown check is the only query issued: the 18-query data
    // fan-out never runs, so a user cannot spam exports.
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("uses singular 'day' when exactly one day remains", async () => {
    // 29 days + a few seconds ago -> just under 1 day left, rounds up to 1.
    const almostExpired = new Date(
      Date.now() - (29 * 24 * 60 * 60 * 1000 + 5000),
    ).toISOString();
    mockQuery.mockResolvedValueOnce({
      rows: [{ downloaded_at: almostExpired }],
    });

    const res = await POST(postRequest());
    const json = await res.json();

    expect(res.status).toBe(429);
    expect(json.error).toContain("1 day.");
    expect(json.error).not.toContain("1 days");
  });

  it("gathers and returns the full export, scoping every query to the caller's user id", async () => {
    routeQueries({ priorDownloadAt: null, updateRowCount: 1 });

    const res = await POST(postRequest());
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data.account).toEqual({ id: 42, email: "user@example.com" });
    expect(json.data).toHaveProperty("scanHistory");
    expect(json.data).toHaveProperty("apiKeys");
    expect(json.data).toHaveProperty("billingHistory");
    expect(json.data).toHaveProperty("adminNotesAboutYou");
    // GDPR audit (2026-08): these categories existed as real, current
    // tables tied to the caller's user_id but were missing from the
    // export entirely (Art. 15/20 completeness gap).
    expect(json.data).toHaveProperty("aiConfig");
    expect(json.data).toHaveProperty("aiConversations");
    expect(json.data).toHaveProperty("scanFindingFeedback");
    expect(json.data).toHaveProperty("inAppNotifications");
    expect(json.data).toHaveProperty("browserSessions");
    // GDPR audit follow-up: github_connections and security_alerts were
    // also real, current tables tied to the caller's user_id but missing
    // from the export.
    expect(json.data).toHaveProperty("githubConnection");
    expect(json.data).toHaveProperty("securityAlerts");
    expect(json.data.dataExportVersion).toBeDefined();

    // Cross-user leak check: every single query this request issued -
    // cooldown check, all data-gathering queries, and the final
    // UPDATE - was scoped to this caller's own id, never anyone else's.
    expect(mockQuery.mock.calls.length).toBeGreaterThan(20);
    for (const call of mockQuery.mock.calls) {
      const params = call[1] as unknown[];
      expect(params[0]).toBe(42);
    }
  });

  /** routeQueries, plus an answer for the statements one test is about. */
  function routeQueriesWith(
    extra: (sql: string) => { rows: unknown[] } | undefined,
  ) {
    routeQueries({ priorDownloadAt: null });
    const base = mockQuery.getMockImplementation()!;
    mockQuery.mockImplementation(
      async (sql: string, params?: unknown[]) =>
        extra(sql) ?? base(sql, params),
    );
  }

  // The chat writes its tool-call audit into usage.toolAudit, so the export
  // carries it through the usage column it already selects, with no query of
  // its own (owner decision T9: tool-call audit rows are in the data export).
  it("exports a chat event's tool-call audit with its usage", async () => {
    const toolAudit = [
      { tool: "get_my_account", at: "2026-11-01T00:00:00.000Z", ok: true },
    ];
    routeQueriesWith((sql) =>
      sql.includes("FROM ai_chat_events")
        ? {
            rows: [
              {
                conversation_id: 3,
                session_id: "s1",
                message_index: 1,
                model: "m",
                provider: "p",
                usage: { totalTokens: 12, toolAudit },
                finish_reason: "stop",
                tool_calls: [{ name: "get_my_account" }],
                error: null,
                created_at: "2026-11-01T00:00:00.000Z",
              },
            ],
          }
        : undefined,
    );

    const json = await (await POST(postRequest())).json();

    expect(json.data.aiChatEvents).toEqual([
      expect.objectContaining({
        usage: { totalTokens: 12, toolAudit },
        tool_calls: [{ name: "get_my_account" }],
      }),
    ]);
    const sql = String(
      mockQuery.mock.calls.find((c) =>
        String(c[0]).includes("FROM ai_chat_events"),
      )?.[0],
    );
    expect(sql).toContain("e.usage");
    expect(sql).toContain("e.tool_calls");
  });

  // The log now also holds what the platform did (worker, billing and
  // security events). This list promised staff actions on the account, and
  // stays exactly that: the staff-era names, by name and time only.
  it("lists only staff-era audit names about the caller, by name and time", async () => {
    routeQueriesWith(() => undefined);
    await POST(postRequest());
    const call = mockQuery.mock.calls.find((c) =>
      String(c[0]).includes("FROM admin_audit_log"),
    ) as [string, unknown[]];
    expect(call[0]).toMatch(/SELECT action, created_at\s+FROM admin_audit_log/);
    expect(call[0]).toContain(
      "target_user_id = $1 AND action = ANY($3::text[])",
    );
    const names = call[1][2] as string[];
    expect(names).toEqual(expect.arrayContaining(["set_role", "disable_user"]));
    expect(names).not.toContain("worker.failing");
    expect(names).not.toContain("billing.payment_failed");
  });

  // Owner decision D4: the person's own export lists the flagged events about
  // them, by name and time, never details, metadata or who acted.
  it("exports the caller's security events by name and time, with no metadata or actor", async () => {
    const lockedAt = "2026-11-20T08:00:00.000Z";
    routeQueriesWith((sql) =>
      sql.includes("FROM admin_audit_log") && sql.includes("actor_kind")
        ? {
            rows: [{ action: "security.login_locked", created_at: lockedAt }],
          }
        : undefined,
    );

    const json = await (await POST(postRequest())).json();

    expect(json.data.securityEvents).toEqual([
      { action: "security.login_locked", created_at: lockedAt },
    ]);
    const [sql, params] = mockQuery.mock.calls.find(
      (c) =>
        String(c[0]).includes("FROM admin_audit_log") &&
        String(c[0]).includes("actor_kind"),
    ) as [string, unknown[]];
    expect(sql).toMatch(/SELECT action, created_at\s+FROM admin_audit_log/);
    expect(sql).not.toMatch(/details|metadata|admin_email|actor_label/);
    expect(sql).toContain(
      "(target_user_id = $1 OR (admin_id = $1 AND actor_kind = 'user'))",
    );
    const names = params[2] as string[];
    expect(names).toEqual(
      expect.arrayContaining([
        "security.login_locked",
        "billing.payment_failed",
        "billing.plan_changed",
        "api_key.rotated",
        "schedule.deactivated",
        "domain.reverify_downgraded",
      ]),
    );
    // Staff actions stay in adminActionsOnYourAccount; operational events
    // that are not about a person are never listed.
    expect(names).not.toContain("set_role");
    expect(names).not.toContain("worker.failing");
    expect(names).not.toContain("billing.dispute_opened");
  });

  it("exports each webhook's URL opened from its encrypted column, never the ciphertext (enc-2)", async () => {
    const SECRET_URL = "https://discord.com/api/webhooks/1/s3cr3t-token";
    const previous = process.env.API_KEY_ENCRYPTION_KEY;
    process.env.API_KEY_ENCRYPTION_KEY = "a".repeat(64);
    try {
      const { encryptApiKey } = await import("@/lib/auth/crypto");
      const ciphertext = encryptApiKey(SECRET_URL);
      routeQueries({ priorDownloadAt: null, updateRowCount: 1 });
      const base = mockQuery.getMockImplementation()!;
      mockQuery.mockImplementation(async (sql: string, params: unknown[]) => {
        if (/FROM webhook_deliveries/.test(sql)) {
          return {
            rows: [
              {
                id: 1,
                event_type: "scan.completed",
                webhook_id: 9,
                webhook_name: "Ops",
                webhook_url: "",
                webhook_url_encrypted: ciphertext,
              },
            ],
          };
        }
        if (/FROM webhooks WHERE user_id/.test(sql)) {
          return {
            rows: [
              {
                id: 9,
                url: "",
                url_encrypted: ciphertext,
                url_host: "discord.com",
                name: "Ops",
              },
            ],
          };
        }
        return base(sql, params);
      });

      const json = await (await POST(postRequest())).json();

      expect(json.data.webhooks[0].url).toBe(SECRET_URL);
      expect(json.data.webhooks[0].url_host).toBe("discord.com");
      expect(json.data.webhookDeliveries[0].webhook_url).toBe(SECRET_URL);
      const exported = JSON.stringify(json.data);
      expect(exported).not.toContain(ciphertext);
      expect(exported).not.toContain("url_encrypted");
    } finally {
      if (previous === undefined) delete process.env.API_KEY_ENCRYPTION_KEY;
      else process.env.API_KEY_ENCRYPTION_KEY = previous;
    }
  });

  // The export opens every webhook address, so a plaintext stored copy would
  // put back in the database exactly what url_encrypted took out of it.
  it.each([
    ["an existing row", 1],
    ["a new row", 0],
  ])(
    "stores the copy for re-download encrypted, in %s",
    async (_label, updateRowCount) => {
      await withEncryptionKey(async () => {
        const { decryptApiKey, encryptApiKey } =
          await import("@/lib/auth/crypto");
        const ciphertext = encryptApiKey(SECRET_URL);
        routeQueries({ priorDownloadAt: null, updateRowCount });
        const base = mockQuery.getMockImplementation()!;
        mockQuery.mockImplementation(async (sql: string, params: unknown[]) => {
          if (/FROM webhooks WHERE user_id/.test(sql)) {
            return {
              rows: [
                { id: 9, url: "", url_encrypted: ciphertext, name: "Ops" },
              ],
            };
          }
          return base(sql, params);
        });

        const json = await (await POST(postRequest())).json();
        expect(json.data.webhooks[0].url).toBe(SECRET_URL);

        const write = mockQuery.mock.calls.find(
          (c) =>
            /(UPDATE|INSERT INTO) data_requests/.test(String(c[0])) &&
            (updateRowCount === 1 || /INSERT/.test(String(c[0]))),
        );
        const stored = String(write![1][1]);
        expect(stored).not.toContain(SECRET_URL);
        expect(stored).not.toContain("user@example.com");
        expect(stored.startsWith("{")).toBe(false);
        expect(decryptApiKey(stored)).toBe(JSON.stringify(json.data, null, 2));
      });
    },
  );

  it("never writes a device trust token into the export or its stored copy", async () => {
    routeQueries({ priorDownloadAt: null });

    const res = await POST(postRequest());
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.data.deviceTrust).toEqual([
      {
        id: 1,
        device_name: "Laptop",
        ip_address: "203.0.113.1",
        user_agent: "vitest",
        last_used_at: "2026-01-02T00:00:00.000Z",
        created_at: "2026-01-01T00:00:00.000Z",
        expires_at: "2026-02-01T00:00:00.000Z",
      },
    ]);
    expect(JSON.stringify(json)).not.toContain(FIXTURE_FINGERPRINT);
    const stored = mockQuery.mock.calls.find((c) =>
      /UPDATE data_requests SET data/.test(String(c[0])),
    );
    expect(String(stored![1][1])).not.toContain(FIXTURE_FINGERPRINT);
  });

  it("folds case on the two address-keyed reads and needs a verified address for both", async () => {
    routeQueries({});
    await POST(postRequest());
    const sqls = mockQuery.mock.calls.map(([sql]) =>
      String(sql).replace(/[ \n]+/g, " "),
    );
    const fromTable = (table: string) =>
      sqls.find((sql) => sql.includes(`FROM ${table} `));
    expect(fromTable("email_logs")).toContain(
      "LOWER(recipient) = LOWER((SELECT email FROM users WHERE id = $1 AND email_verified_at IS NOT NULL))",
    );
    expect(fromTable("contact_submissions")).toContain(
      "LOWER(email) = LOWER((SELECT email FROM users WHERE id = $1 AND email_verified_at IS NOT NULL))",
    );
  });

  // A profile email change waits in pending_email until its link is opened.
  // It is an address the person typed, so the account section carries it.
  it("exports the pending email address with the account", async () => {
    routeQueries({});
    await POST(postRequest());
    const account = mockQuery.mock.calls
      .map(([sql]) => String(sql).replace(/[ \n]+/g, " "))
      .find(
        (sql) =>
          sql.includes("FROM users WHERE id = $1 ") &&
          sql.includes("email_verified_at, tos_accepted_at"),
      );
    expect(account).toMatch(/SELECT id, email, pending_email, name/);
  });

  it("never includes the encrypted AI API key in the export", async () => {
    routeQueries({
      priorDownloadAt: null,
      aiConfigRow: {
        use_vulnradar_ai: false,
        ai_disabled: false,
        provider: "openai",
        model_id: "gpt-4o-mini",
        base_url: "https://api.openai.com/v1",
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
      },
    });

    const res = await POST(postRequest());
    const json = await res.json();

    expect(json.data.aiConfig).toEqual({
      use_vulnradar_ai: false,
      ai_disabled: false,
      provider: "openai",
      model_id: "gpt-4o-mini",
      base_url: "https://api.openai.com/v1",
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
    });
    expect(JSON.stringify(json.data.aiConfig)).not.toContain(
      "api_key_encrypted",
    );

    const aiConfigQuery = mockQuery.mock.calls.find((c) =>
      (c[0] as string).includes("FROM user_ai_configs"),
    );
    expect(aiConfigQuery?.[0]).not.toContain("api_key_encrypted");
  });

  it("never includes the encrypted GitHub access token in the export", async () => {
    routeQueries({
      priorDownloadAt: null,
      githubConnectionRow: {
        github_user_id: 123456,
        github_username: "octocat",
        scopes: "repo",
        selected_repos: ["octocat/hello-world"],
        connected_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
      },
    });

    const res = await POST(postRequest());
    const json = await res.json();

    expect(json.data.githubConnection).toEqual({
      github_user_id: 123456,
      github_username: "octocat",
      scopes: "repo",
      selected_repos: ["octocat/hello-world"],
      connected_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
    });
    expect(JSON.stringify(json.data.githubConnection)).not.toContain(
      "access_token",
    );

    const githubQuery = mockQuery.mock.calls.find((c) =>
      (c[0] as string).includes("FROM github_connections"),
    );
    expect(githubQuery?.[0]).not.toContain("access_token_encrypted");
  });

  it("exports null githubConnection when the caller never connected GitHub", async () => {
    routeQueries({ priorDownloadAt: null, githubConnectionRow: null });

    const res = await POST(postRequest());
    const json = await res.json();

    expect(json.data.githubConnection).toBeNull();
  });

  it("includes the subject's own security alerts, with the resolving admin surfaced as an email rather than a bare id", async () => {
    routeQueries({
      priorDownloadAt: null,
      securityAlertsRows: [
        {
          id: 1,
          alert_type: "new_device_login",
          severity: "medium",
          description: "Login from a new device",
          details: { country: "US" },
          ip_address: "203.0.113.9",
          user_agent: "curl/8.0",
          resolved_at: null,
          created_at: "2026-01-01T00:00:00.000Z",
          action_taken: null,
          resolved_by_email: null,
        },
      ],
    });

    const res = await POST(postRequest());
    const json = await res.json();

    expect(json.data.securityAlerts).toEqual([
      expect.objectContaining({
        alert_type: "new_device_login",
        ip_address: "203.0.113.9",
        user_agent: "curl/8.0",
      }),
    ]);

    const alertsQuery = mockQuery.mock.calls.find((c) =>
      (c[0] as string).includes("FROM security_alerts"),
    );
    expect(alertsQuery?.[0]).toContain("resolved_by_email");
    expect(alertsQuery?.[0]).not.toContain("SELECT *");
  });

  it("exports an empty securityAlerts array when the caller has none", async () => {
    routeQueries({ priorDownloadAt: null, securityAlertsRows: [] });

    const res = await POST(postRequest());
    const json = await res.json();

    expect(json.data.securityAlerts).toEqual([]);
  });

  it("exports null aiConfig when the caller has no custom AI configuration", async () => {
    routeQueries({ priorDownloadAt: null, aiConfigRow: null });

    const res = await POST(postRequest());
    const json = await res.json();

    expect(json.data.aiConfig).toBeNull();
  });

  it("gathers a fresh export once a prior download's cooldown has elapsed", async () => {
    const oldDownload = new Date(
      Date.now() - 31 * 24 * 60 * 60 * 1000,
    ).toISOString();
    routeQueries({ priorDownloadAt: oldDownload, updateRowCount: 1 });

    const res = await POST(postRequest());
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data.account).toEqual({ id: 42, email: "user@example.com" });
  });

  it("exports a null account when the user row is unexpectedly missing", async () => {
    routeQueries({ priorDownloadAt: null, hasUserRow: false });

    const res = await POST(postRequest());
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.data.account).toBeNull();
  });

  it("inserts a new data_requests row when no existing row was updated", async () => {
    routeQueries({ priorDownloadAt: null, updateRowCount: 0 });

    await POST(postRequest());

    const insertCalls = mockQuery.mock.calls.filter((c) =>
      /INSERT INTO data_requests/.test(c[0] as string),
    );
    expect(insertCalls).toHaveLength(1);
    expect(insertCalls[0][1]).toEqual([42, expect.any(String)]);
  });

  it("does not insert a new row when the UPDATE already touched one", async () => {
    routeQueries({ priorDownloadAt: null, updateRowCount: 1 });

    await POST(postRequest());

    const insertCalls = mockQuery.mock.calls.filter((c) =>
      /INSERT INTO data_requests/.test(c[0] as string),
    );
    expect(insertCalls).toHaveLength(0);
  });

  it("exports the referral section: code, clicks, rows as referrer and the code used", async () => {
    routeQueries();
    const base = mockQuery.getMockImplementation()!;
    mockQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (/FROM referral_codes WHERE user_id/.test(sql)) {
        return { rows: [{ code: "7K3M9QXR", terms_version: "1.0" }] };
      }
      if (/FROM referral_click_days/.test(sql)) {
        return { rows: [{ day: "2026-12-01", clicks: 4 }] };
      }
      if (/FROM referrals WHERE referrer_user_id/.test(sql)) {
        return { rows: [{ state: "paid", reward_cents: 500 }] };
      }
      if (/FROM referrals WHERE referee_user_id/.test(sql)) {
        return { rows: [{ code: "A2B3C4D5", discount_cents: 250 }] };
      }
      return base(sql, params);
    });
    const json = await (await POST(postRequest())).json();
    expect(json.data.referrals).toEqual({
      code: { code: "7K3M9QXR", terms_version: "1.0" },
      clicksByDay: [{ day: "2026-12-01", clicks: 4 }],
      asReferrer: [{ state: "paid", reward_cents: 500 }],
      asReferee: { code: "A2B3C4D5", discount_cents: 250 },
    });
  });

  it("exports an empty referral section for an account that never took part", async () => {
    routeQueries();
    const json = await (await POST(postRequest())).json();
    expect(json.data.referrals).toEqual({
      code: null,
      clicksByDay: [],
      asReferrer: [],
      asReferee: null,
    });
  });

  it("exports the account's free trials", async () => {
    routeQueries();
    const base = mockQuery.getMockImplementation()!;
    const trial = {
      plan: "pro_supporter",
      billing_interval: "month",
      state: "trialing",
      extra: false,
      trial_end: "2026-12-21T00:00:00.000Z",
    };
    mockQuery.mockImplementation(async (sql: string, params?: unknown[]) =>
      /FROM trial_claims WHERE user_id/.test(sql)
        ? { rows: [trial] }
        : base(sql, params),
    );
    const json = await (await POST(postRequest())).json();
    expect(json.data.trials).toEqual([trial]);
  });

  it("strips id and user_id from the exported notification preferences", async () => {
    routeQueries({
      priorDownloadAt: null,
      notifRow: { id: 9, user_id: 42, email_enabled: true },
    });

    const res = await POST(postRequest());
    const json = await res.json();

    expect(json.data.notificationPreferences).toEqual({
      email_enabled: true,
    });
  });

  it("returns 500 when the data-gathering fan-out fails", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] }); // cooldown check passes
    mockQuery.mockRejectedValue(new Error("db down")); // every fan-out query fails

    const res = await POST(postRequest());
    const json = await res.json();

    expect(res.status).toBe(500);
    expect(json.error).toBe("Failed to export data");
  });

  it("sends a data_requests confirmation email to the requester once the export is ready", async () => {
    routeQueries({ priorDownloadAt: null, updateRowCount: 1 });

    await POST(postRequest());

    expect(mockSendNotificationEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 42,
        userEmail: "user@example.com",
        type: "data_requests",
      }),
    );
  });

  it("still returns the export successfully even if the confirmation email fails to send", async () => {
    routeQueries({ priorDownloadAt: null, updateRowCount: 1 });
    mockSendNotificationEmail.mockRejectedValue(new Error("smtp down"));

    const res = await POST(postRequest());
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
  });
});
