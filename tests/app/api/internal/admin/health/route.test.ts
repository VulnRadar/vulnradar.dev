/**
 * Route-level tests for GET /api/v3/admin/health (Admin > Operations >
 * Overview -- AUDIT-014 qols-02). The two behaviours worth pinning are the
 * ones a unit test of the pure verdict logic cannot reach: per-metric
 * permission gating (a specialist role must not receive counts for a tab it
 * cannot open), and the "one failing check must not take the page down"
 * guarantee, since the whole point of this screen is that it still renders
 * when something is broken.
 *
 * Auth is mocked at the getSession/db boundary, the same way
 * tests/app/api/v3/admin/queue-status/route.test.ts does it.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

// Every setting reads false except the scheduled-scans switch, which ships on.
const mockGetSetting = vi.fn(
  async (key: string) => key === "FEATURE_SCHEDULED_SCANS",
);
vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: (key: string) => mockGetSetting(key),
}));

vi.mock("node:fs/promises", () => ({
  readdir: vi.fn().mockResolvedValue([]),
  stat: vi.fn(),
}));

const { GET } = await import("@/app/api/internal/admin/health/route");

/** Dispatch on SQL text: the metric queries run in one Promise.all, so
 *  there is no fixed order to line mockResolvedValueOnce up against. An
 *  override that is an Error rejects instead of resolving. */
function respondByTable(overrides: Record<string, unknown> = {}) {
  const answer = (key: string, fallback: unknown) => {
    const value = key in overrides ? overrides[key] : fallback;
    return value instanceof Error
      ? Promise.reject(value)
      : Promise.resolve(value);
  };
  const byTable = (sql: string) => {
    if (sql.includes("system_error_logs")) {
      return answer("errorLogs", { rows: [{ n: 2 }] });
    }
    if (sql.includes("email_logs")) {
      return answer("email", { rows: [{ failed: 0, total: 10 }] });
    }
    if (sql.includes("security_alerts")) {
      return answer("alerts", { rows: [{ n: 0, severe: 0 }] });
    }
    if (sql.includes("support_tickets")) {
      return answer("tickets", { rows: [{ awaiting: 1, open: 4 }] });
    }
    if (sql.includes("staff_invites")) {
      return answer("invites", { rows: [{ pending: 0, expired: 0 }] });
    }
    if (sql.includes("worker_failure_state")) {
      return answer("workers", { rows: [] });
    }
    if (sql.includes("scheduled_scans")) {
      return answer("overdue", { rows: [{ n: 0, oldest_at: null }] });
    }
    if (sql.includes("scan_history")) {
      return answer("queue", {
        rows: [{ status: "pending", count: 2, oldest_at: null }],
      });
    }
    return Promise.resolve({ rows: [] });
  };
  mockQuery.mockImplementation(byTable);
  return byTable;
}

function signInAs(role: string, userId = 7) {
  mockGetSession.mockResolvedValue({ userId });
  // The FIRST query requireStaff makes is the role lookup. totp_enabled:
  // true short-circuits the 2FA-enforcement check so it does not issue a
  // second settings query this suite does not care about.
  mockQuery.mockImplementationOnce(() =>
    Promise.resolve({ rows: [{ role, totp_enabled: true }] }),
  );
}

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSession.mockReset();
  mockGetSetting.mockImplementation(
    async (key: string) => key === "FEATURE_SCHEDULED_SCANS",
  );
});

describe("GET /api/v3/admin/health", () => {
  it("requires a staff session", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await GET();
    expect(res.status).toBe(403);
  });

  it("gives an admin every health metric", async () => {
    signInAs("admin");
    respondByTable();

    const res = await GET();
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(Object.keys(json).sort()).toEqual(
      [
        "backup",
        "databaseTls",
        "email",
        "errorLogs",
        "generatedAt",
        "oldAddresses",
        "overdueSchedules",
        "payments",
        "proxyTrust",
        "scanQueue",
        "securityAlerts",
        "staffInvites",
        "supportTickets",
        "workers",
      ].sort(),
    );
    expect(json.supportTickets).toEqual({ awaitingStaff: 1, open: 4 });
  });

  it("omits metrics a support role cannot open the tab for", async () => {
    // support holds MANAGE_SUPPORT_TICKETS but not TRIGGER_MAINTENANCE or
    // VIEW_ERROR_LOGS, so the mail, backup, alert and error rows must not be
    // in the payload at all -- absent, not null, so the client renders no
    // row rather than an "unknown" one.
    signInAs("support");
    respondByTable();

    const json = await (await GET()).json();

    expect(json).toHaveProperty("supportTickets");
    expect(json).not.toHaveProperty("email");
    expect(json).not.toHaveProperty("backup");
    expect(json).not.toHaveProperty("securityAlerts");
    expect(json).not.toHaveProperty("errorLogs");
  });

  // The Staff tab opens for VIEW_AUDIT_LOG, but the invites in it are
  // admin-only, so a moderator was shown an amber row about invites they
  // could neither list nor revoke.
  it.each(["moderator", "security_analyst"])(
    "withholds the staff invite row from %s, which cannot manage invites",
    async (role) => {
      signInAs(role);
      respondByTable({ invites: { rows: [{ pending: 0, expired: 3 }] } });

      const json = await (await GET()).json();

      expect(json).not.toHaveProperty("staffInvites");
      expect(
        mockQuery.mock.calls.some((c) =>
          String(c[0]).includes("staff_invites"),
        ),
      ).toBe(false);
    },
  );

  it.each(["admin", "super_admin"])(
    "gives %s the staff invite row",
    async (role) => {
      signInAs(role);
      respondByTable({ invites: { rows: [{ pending: 1, expired: 2 }] } });

      const json = await (await GET()).json();

      expect(json.staffInvites).toEqual({ pending: 1, expired: 2 });
    },
  );

  it("counts only the newest invite for each address", async () => {
    // An address invited again, or accepted on a later invite, has been dealt
    // with: its older lapsed row must not hold the row amber.
    signInAs("admin");
    respondByTable();

    await GET();

    const sql = String(
      mockQuery.mock.calls.find((c) =>
        String(c[0]).includes("staff_invites"),
      )?.[0],
    );
    expect(sql).toMatch(/DISTINCT ON \(LOWER\(email\)\)/);
    expect(sql).toMatch(/ORDER BY LOWER\(email\), created_at DESC, id DESC/);
    // The accepted filter applies to the newest row, not before choosing it.
    expect(sql.indexOf("WHERE accepted_at IS NULL")).toBeGreaterThan(
      sql.indexOf(") latest"),
    );
  });

  it("returns null for a metric whose query failed instead of failing the request", async () => {
    signInAs("admin");
    // A deployment that has never opened the staff tab may not have the
    // lazily-created staff_invites table yet.
    respondByTable({
      invites: new Error('relation "staff_invites" does not exist'),
    });
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    const res = await GET();
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.staffInvites).toBeNull();
    expect(json.supportTickets).toEqual({ awaitingStaff: 1, open: 4 });
    consoleError.mockRestore();
  });

  it("reads the scan queue into the shape the overview expects", async () => {
    signInAs("admin");
    respondByTable({
      queue: {
        rows: [
          { status: "pending", count: 3, oldest_at: null },
          { status: "running", count: 1, oldest_at: null },
          { status: "completed", count: 40, oldest_at: null },
          { status: "failed", count: 5, oldest_at: null },
        ],
      },
    });

    const json = await (await GET()).json();

    expect(json.scanQueue).toMatchObject({
      pending: 3,
      running: 1,
      completedLast24h: 40,
      failedLast24h: 5,
    });
  });

  // The defect behind the Overview going red on a busy day: Cancel, a quota
  // refusal and a down target all end `failed`, and every one was counted as
  // the engine failing. failedLast24h now counts engine kinds (and a legacy
  // row with no kind) and the rest are reported in their own fields.
  it("counts only engine failures as failures and reports the rest apart", async () => {
    signInAs("admin");
    respondByTable({
      queue: {
        rows: [
          { status: "completed", failure_kind: null, count: 40 },
          { status: "failed", failure_kind: "internal", count: 2 },
          { status: "failed", failure_kind: "timeout", count: 1 },
          { status: "failed", failure_kind: "stale", count: 1 },
          { status: "failed", failure_kind: "interrupted", count: 1 },
          // A row the boot backfill has not classified yet counts: undercounting
          // real failures is the worse mistake for a health check.
          { status: "failed", failure_kind: null, count: 3 },
          { status: "failed", failure_kind: "cancelled", count: 20 },
          { status: "failed", failure_kind: "admin_cancelled", count: 4 },
          { status: "failed", failure_kind: "quota_refused", count: 7 },
          { status: "failed", failure_kind: "not_run", count: 5 },
          { status: "failed", failure_kind: "target_unreachable", count: 9 },
          { status: "failed", failure_kind: "target_timeout", count: 2 },
          { status: "failed", failure_kind: "target_tls", count: 1 },
          { status: "failed", failure_kind: "target_blocked", count: 1 },
          {
            status: "failed",
            failure_kind: "target_redirect_offhost",
            count: 1,
          },
        ],
      },
    });

    const json = await (await GET()).json();

    expect(json.scanQueue).toMatchObject({
      completedLast24h: 40,
      failedLast24h: 8,
      cancelledLast24h: 24,
      refusedLast24h: 12,
      targetFailedLast24h: 14,
    });
  });

  it("asks for the failure kind, so the buckets come from the database", async () => {
    signInAs("admin");
    respondByTable();

    await GET();

    const queueSql = mockQuery.mock.calls
      .map((c) => String(c[0]))
      .find((sql) => sql.includes("FROM scan_history"));
    expect(queueSql).toContain("GROUP BY status, failure_kind");
  });

  it("sums a status that now arrives as several rows", async () => {
    // GROUP BY failure_kind splits one status into one row per kind. Pending
    // and running are always NULL-kind, but the reader must not rely on it.
    signInAs("admin");
    respondByTable({
      queue: {
        rows: [
          {
            status: "pending",
            failure_kind: null,
            count: 2,
            oldest_at: new Date(Date.now() - 5 * 60_000).toISOString(),
          },
          {
            status: "pending",
            failure_kind: "internal",
            count: 1,
            oldest_at: new Date(Date.now() - 60_000).toISOString(),
          },
        ],
      },
    });

    const json = await (await GET()).json();

    expect(json.scanQueue.pending).toBe(3);
    // The older of the two groups wins.
    expect(json.scanQueue.oldestPendingAgeMs).toBeGreaterThan(4 * 60_000);
  });
});

describe("GET /api/v3/admin/health: background workers", () => {
  const ago = (ms: number) => new Date(Date.now() - ms);

  it("returns one entry per registered worker, with nulls for one that never ticked", async () => {
    signInAs("admin");
    respondByTable({
      workers: {
        rows: [
          {
            event: "scheduled_scans_worker_failing",
            consecutive_failures: 4,
            alerted: true,
            last_success_at: ago(3_600_000),
            last_failure_at: ago(60_000),
            last_error: "Every due scheduled scan is failing",
            updated_at: ago(60_000),
          },
        ],
      },
    });

    const json = await (await GET()).json();

    expect(json.workers.workersRun).toBe(true);
    const rows = json.workers.rows;
    // The registry's workers, not only the ones that have a row.
    expect(rows.map((r: { event: string }) => r.event)).toEqual([
      "cleanup_worker_failing",
      "stale_scan_sweep_failing",
      "scheduled_scans_worker_failing",
      "posture_digest_worker_failing",
      "domain_reverify_worker_failing",
      "scheduled_backup_worker_failing",
      "lifecycle_mail_worker_failing",
      "cert_expiry_worker_failing",
      "check_research_worker_failing",
    ]);
    const scans = rows.find(
      (r: { event: string }) => r.event === "scheduled_scans_worker_failing",
    );
    expect(scans).toMatchObject({
      label: "Scheduled scans",
      consecutiveFailures: 4,
      alerted: true,
      lastError: "Every due scheduled scan is failing",
    });
    expect(scans.intervalMs).toBeGreaterThan(0);
    expect(new Date(scans.updatedAt).toString()).not.toBe("Invalid Date");

    const cleanup = rows.find(
      (r: { event: string }) => r.event === "cleanup_worker_failing",
    );
    expect(cleanup).toMatchObject({
      consecutiveFailures: 0,
      alerted: false,
      lastSuccessAt: null,
      lastFailureAt: null,
      lastError: null,
      updatedAt: null,
    });
  });

  it("asks only for the registered events", async () => {
    signInAs("admin");
    respondByTable();

    await GET();

    const call = mockQuery.mock.calls.find((c) =>
      String(c[0]).includes("worker_failure_state"),
    );
    expect(call?.[1]?.[0]).toContain("cleanup_worker_failing");
    expect(call?.[1]?.[0]).toHaveLength(9);
  });

  it("reports overdue schedules with how late the oldest is", async () => {
    signInAs("admin");
    respondByTable({
      overdue: { rows: [{ n: 3, oldest_at: ago(2 * 60 * 60_000) }] },
    });

    const json = await (await GET()).json();

    expect(json.overdueSchedules.count).toBe(3);
    expect(json.overdueSchedules.workersRun).toBe(true);
    expect(json.overdueSchedules.oldestOverdueMs).toBeGreaterThan(119 * 60_000);
  });

  it("does not count schedules as late while the scheduled-scans switch is off", async () => {
    // The worker returns before it claims anything when the feature is off,
    // so every active schedule goes overdue. That is the operator's setting,
    // not an outage, and must not be queried or reported as one.
    signInAs("admin");
    respondByTable({
      overdue: { rows: [{ n: 9, oldest_at: ago(48 * 60 * 60_000) }] },
    });
    mockGetSetting.mockImplementation(async () => false);

    const json = await (await GET()).json();

    expect(json.overdueSchedules).toMatchObject({
      scheduledScansEnabled: false,
      count: 0,
      oldestOverdueMs: null,
    });
    expect(
      mockQuery.mock.calls.some((c) =>
        String(c[0]).includes("FROM scheduled_scans"),
      ),
    ).toBe(false);
  });

  it("says the switch is on when it is", async () => {
    signInAs("admin");
    respondByTable();

    const json = await (await GET()).json();

    expect(json.overdueSchedules.scheduledScansEnabled).toBe(true);
  });

  it("only counts schedules that are active and more than 30 minutes late", async () => {
    signInAs("admin");
    respondByTable();

    await GET();

    const sql = String(
      mockQuery.mock.calls.find((c) =>
        String(c[0]).includes("FROM scheduled_scans"),
      )?.[0],
    );
    expect(sql).toContain("active = true");
    expect(sql).toContain("INTERVAL '30 minutes'");
  });

  it("flags a serverless host so the client does not call a worker that cannot tick stale", async () => {
    signInAs("admin");
    respondByTable();
    vi.stubEnv("VERCEL", "1");
    try {
      const json = await (await GET()).json();
      expect(json.workers.workersRun).toBe(false);
      expect(json.overdueSchedules.workersRun).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("gives the ops role the worker rows it can act on, and not the maintenance ones", async () => {
    // ops holds VIEW_SYSTEM_STATS and VIEW_ERROR_LOGS, not TRIGGER_MAINTENANCE.
    signInAs("ops");
    respondByTable();

    const json = await (await GET()).json();

    expect(json).toHaveProperty("workers");
    expect(json).toHaveProperty("overdueSchedules");
    expect(json).toHaveProperty("scanQueue");
    expect(json).not.toHaveProperty("backup");
    expect(json).not.toHaveProperty("email");
  });

  it("withholds the worker rows from a role without VIEW_SYSTEM_STATS", async () => {
    signInAs("support");
    respondByTable();

    const json = await (await GET()).json();

    expect(json).not.toHaveProperty("workers");
    expect(json).not.toHaveProperty("overdueSchedules");
  });

  it("returns null for the workers read failing without losing the rest", async () => {
    signInAs("admin");
    respondByTable({
      workers: new Error('relation "worker_failure_state" does not exist'),
    });
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    const res = await GET();
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.workers).toBeNull();
    expect(json.overdueSchedules.count).toBe(0);
    consoleError.mockRestore();
  });
});

describe("GET /api/v3/admin/health: database TLS", () => {
  const REMOTE = "postgresql://vr:secret@db.example.com:5432/vulnradar";

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("reports a production install reaching a remote database in plaintext, with the boot warning", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", REMOTE);
    vi.stubEnv("DATABASE_SSL", "false");
    const { databaseTlsWarning } = await import("@/lib/database/pg-ssl.mjs");
    signInAs("admin");
    respondByTable();

    const json = await (await GET()).json();

    expect(json.databaseTls).toEqual({
      encrypted: false,
      remote: true,
      warning: databaseTlsWarning(process.env),
    });
    expect(json.databaseTls.warning).toMatch(/DATABASE_SSL_CA/);
  });

  it("has no warning once the connection is encrypted", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", REMOTE);
    vi.stubEnv("DATABASE_SSL", "true");
    signInAs("admin");
    respondByTable();

    const json = await (await GET()).json();

    expect(json.databaseTls).toEqual({
      encrypted: true,
      remote: true,
      warning: null,
    });
  });

  it("never carries the connection string or the password", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", REMOTE);
    vi.stubEnv("DATABASE_SSL", "false");
    signInAs("admin");
    respondByTable();

    const body = await (await GET()).text();

    expect(body).not.toContain("secret");
    expect(body).not.toContain("db.example.com");
  });

  it("gives it to the ops role, which reads the system stats", async () => {
    signInAs("ops");
    respondByTable();

    const json = await (await GET()).json();

    expect(json).toHaveProperty("databaseTls");
  });

  it("withholds it from a role without VIEW_SYSTEM_STATS", async () => {
    signInAs("support");
    respondByTable();

    const json = await (await GET()).json();

    expect(json).not.toHaveProperty("databaseTls");
  });
});

describe("GET /api/internal/admin/health: proxy trust", () => {
  const untrusted = async () => {
    const front = await import("@/lib/server/http-front.mjs");
    delete (globalThis as Record<symbol, unknown>)[front.FORWARDING_PEERS_SLOT];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    // One stray request is not a proxy: it takes as many as the warning asks for.
    for (let i = 0; i < 20; i++) {
      front.noteForwardingPeer(
        {
          headers: { "x-forwarded-for": "198.51.100.66" },
          socket: { remoteAddress: "203.0.113.7" },
        } as never,
        {},
      );
    }
    warn.mockRestore();
    return front;
  };

  it("names the untrusted proxy and the line to add, never the header", async () => {
    vi.stubEnv("TRUSTED_PROXY_CIDR", "");
    const front = await untrusted();
    signInAs("admin");
    respondByTable();

    const json = await (await GET()).json();

    expect(json.proxyTrust.warning).toContain(
      "TRUSTED_PROXY_CIDR=203.0.113.7/32",
    );
    expect(json.proxyTrust.warning).not.toContain("198.51.100.66");
    delete (globalThis as Record<symbol, unknown>)[front.FORWARDING_PEERS_SLOT];
  });

  it("withholds it, and the address in it, from a role without the maintenance grant", async () => {
    const front = await untrusted();
    signInAs("support");
    respondByTable();

    const json = await (await GET()).json();

    expect(json).not.toHaveProperty("proxyTrust");
    delete (globalThis as Record<symbol, unknown>)[front.FORWARDING_PEERS_SLOT];
  });
});

describe("GET /api/internal/admin/health: payments", () => {
  /** The three ledger reads behind the row, told apart by SQL text. */
  function respondWithLedger(ledger: {
    dunning?: unknown;
    disputes?: unknown;
    unmatched?: unknown;
  }) {
    const tables = respondByTable();
    mockQuery.mockImplementation((sql: string) => {
      const pick = (value: unknown) =>
        value instanceof Error
          ? Promise.reject(value)
          : Promise.resolve(value ?? { rows: [] });
      if (sql.includes("subscription_status = 'past_due'")) {
        return pick(ledger.dunning);
      }
      if (sql.includes("'dispute_opened'")) return pick(ledger.disputes);
      if (sql.includes("'unmatched_payment'")) return pick(ledger.unmatched);
      return tables(sql);
    });
  }

  it("gives the billing role the payments row and nothing it cannot open", async () => {
    signInAs("billing");
    respondWithLedger({});

    const json = await (await GET()).json();

    expect(Object.keys(json).sort()).toEqual(["generatedAt", "payments"]);
    expect(json.payments).toEqual({
      pastDue: 0,
      pastLimit: 0,
      openDisputes: 0,
      disputesDueSoon: 0,
      unmatched30d: 0,
    });
  });

  it.each(["support", "moderator", "ops"])(
    "withholds the payments row from %s and never reads the ledger",
    async (role) => {
      signInAs(role);
      respondWithLedger({});

      const json = await (await GET()).json();

      expect(json).not.toHaveProperty("payments");
      expect(
        mockQuery.mock.calls.some((c) =>
          String(c[0]).includes("billing_events"),
        ),
      ).toBe(false);
    },
  );

  it("counts past-due accounts, the ones past the limit and disputes due soon", async () => {
    signInAs("billing");
    const nowSeconds = Math.floor(Date.now() / 1000);
    const dunningRow = (userId: number, attempts: number | null) => ({
      user_id: userId,
      email: `u${userId}@example.test`,
      name: null,
      plan: "pro",
      stripe_customer_id: null,
      stripe_invoice_id: null,
      attempt_count: attempts,
      next_attempt_at: null,
      amount_cents: 1000,
      currency: "usd",
      first_failed_at: null,
      last_failed_at: null,
    });
    const disputeRow = (charge: string, dueInDays: number) => ({
      user_id: 1,
      email: null,
      stripe_charge_id: charge,
      amount_cents: 500,
      currency: "usd",
      reason: "fraudulent",
      occurred_at: new Date(),
      due_by: String(nowSeconds + dueInDays * 24 * 60 * 60),
    });
    respondWithLedger({
      dunning: {
        rows: [dunningRow(1, 1), dunningRow(2, 2), dunningRow(3, null)],
      },
      disputes: { rows: [disputeRow("ch_1", 1), disputeRow("ch_2", 10)] },
    });

    const json = await (await GET()).json();

    expect(json.payments).toEqual({
      pastDue: 3,
      pastLimit: 1,
      openDisputes: 2,
      disputesDueSoon: 1,
      unmatched30d: 0,
    });
  });

  it("returns null for the payments row when the ledger cannot be read", async () => {
    signInAs("admin");
    respondWithLedger({ disputes: new Error("relation does not exist") });
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    const res = await GET();
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.payments).toBeNull();
    expect(json.supportTickets).toEqual({ awaitingStaff: 1, open: 4 });
    consoleError.mockRestore();
  });
});
