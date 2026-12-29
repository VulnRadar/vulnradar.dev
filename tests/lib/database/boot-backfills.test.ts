import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Pool } from "pg";
import {
  backfillSubDailyScheduleSlots,
  bootstrapSuperAdmin,
  canonicalizeStoredScanUrls,
  redactSecretSettingAuditRows,
  runBootBackfills,
} from "@/lib/database/boot/backfills";
import { computeNextRunAt } from "@/lib/scanner/schedule-timing";

const mockSyncPlan = vi.hoisted(() => vi.fn());
vi.mock("@/lib/billing/staff-plan", () => ({
  syncPlanForRoleChange: mockSyncPlan,
  reconcileStaffPlans: async () => 0,
}));
vi.mock("@/lib/auth/security-migration", () => ({
  migratePlaintextSecretsToEncrypted: async () => {},
}));
vi.mock("@/lib/uploads/avatar-migration", () => ({
  migrateBase64AvatarsToDatabase: async () => {},
  migrateAvatarFilesToDatabase: async () => {},
}));
vi.mock("@/lib/webhooks/secret", () => ({
  migratePlaintextWebhookSecrets: async () => ({
    encrypted: 0,
    urlsEncrypted: 0,
  }),
}));
const audit = vi.hoisted(() => ({
  recordAuditEvent: vi.fn(async () => {}),
  emitAuditEvent: vi.fn(),
}));
vi.mock("@/lib/audit/record", () => audit);
// Its own query runs on the boot's pool; the module opens the app's.
vi.mock("@/lib/database/db", () => ({ default: {} }));

/**
 * The unit tier fakes the pool, so this proves which rows the backfill
 * chooses to write and what it writes, not what PostgreSQL does with the
 * UPDATE. The statement itself is run against a real database in
 * tests/integration/schedule-slot-backfill.test.ts.
 */

const NOW = new Date("2026-08-12T00:05:00.000Z");

interface FakeRow {
  id: number;
  frequency: string;
  preferred_hour_utc: number;
  preferred_day_of_week: number;
  preferred_day_of_month: number;
  next_run_at: Date;
}

function row(overrides: Partial<FakeRow> & { id: number }): FakeRow {
  return {
    frequency: "hourly",
    preferred_hour_utc: 14,
    preferred_day_of_week: 1,
    preferred_day_of_month: 1,
    next_run_at: new Date("2026-08-12T14:03:00.000Z"),
    ...overrides,
  };
}

function expected(r: FakeRow): Date {
  return computeNextRunAt(
    r.id,
    {
      frequency: r.frequency as "hourly" | "6hourly",
      preferredHourUtc: r.preferred_hour_utc,
      preferredDayOfWeek: r.preferred_day_of_week,
      preferredDayOfMonth: r.preferred_day_of_month,
    },
    NOW,
  );
}

function fakePool(rows: FakeRow[]) {
  const query = vi.fn(async (sql: string) => {
    if (sql.trimStart().startsWith("SELECT")) return { rows };
    return { rows: [], rowCount: 1 };
  });
  return { pool: { query } as unknown as Pool, query };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("backfillSubDailyScheduleSlots", () => {
  it("selects only active hourly and 6hourly rows, never daily or slower", async () => {
    const { pool, query } = fakePool([]);
    await backfillSubDailyScheduleSlots(pool, "App");

    const [sql, params] = query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain("active = true");
    expect(sql).toContain("frequency = ANY($1::text[])");
    expect(params).toEqual([["hourly", "6hourly"]]);
  });

  it("moves a row parked at its anchor hour back to the next real slot", async () => {
    // The shape the bug produced: an hourly schedule anchored at 14, parked at
    // 14:03 when the real next slot is within the hour.
    const parked = row({ id: 7 });
    const { pool, query } = fakePool([parked]);

    await backfillSubDailyScheduleSlots(pool, "App");

    const update = query.mock.calls.find(([sql]) =>
      String(sql).includes("UPDATE scheduled_scans"),
    ) as unknown as [string, unknown[]];
    expect(update).toBeDefined();
    expect(update[1]).toEqual([7, expected(parked).toISOString()]);
    const wait = new Date(update[1][1] as string).getTime() - NOW.getTime();
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(60 * 60_000);
  });

  it("repairs a 6hourly row that skipped its early-day slots", async () => {
    const parked = row({
      id: 11,
      frequency: "6hourly",
      preferred_hour_utc: 20,
      next_run_at: new Date("2026-08-12T20:30:00.000Z"),
    });
    const { pool, query } = fakePool([parked]);

    await backfillSubDailyScheduleSlots(pool, "App");

    const update = query.mock.calls.find(([sql]) =>
      String(sql).includes("UPDATE scheduled_scans"),
    ) as unknown as [string, unknown[]];
    expect(new Date(update[1][1] as string).getUTCHours()).toBe(2);
  });

  it("only ever writes a row EARLIER than it already was", async () => {
    const { pool, query } = fakePool([row({ id: 7 })]);
    await backfillSubDailyScheduleSlots(pool, "App");

    const update = query.mock.calls.find(([sql]) =>
      String(sql).includes("UPDATE scheduled_scans"),
    ) as unknown as [string, unknown[]];
    // The guard lives in the statement so a run that rescheduled the row
    // between the SELECT and the UPDATE is not overwritten.
    expect(update[0]).toContain("next_run_at > $2");
    expect(update[0]).toContain("active = true");
  });

  it("leaves a row that is already on its correct slot alone", async () => {
    const correct = row({ id: 7 });
    correct.next_run_at = expected(correct);
    const { pool, query } = fakePool([correct]);

    await backfillSubDailyScheduleSlots(pool, "App");

    expect(
      query.mock.calls.some(([sql]) =>
        String(sql).includes("UPDATE scheduled_scans"),
      ),
    ).toBe(false);
  });

  it("never postpones a row that is due or overdue", async () => {
    const overdue = row({
      id: 7,
      next_run_at: new Date("2026-08-11T22:00:00.000Z"),
    });
    const { pool, query } = fakePool([overdue]);

    await backfillSubDailyScheduleSlots(pool, "App");

    expect(
      query.mock.calls.some(([sql]) =>
        String(sql).includes("UPDATE scheduled_scans"),
      ),
    ).toBe(false);
  });

  it("skips a row whose frequency is not one the engine knows", async () => {
    const odd = row({ id: 7, frequency: "fortnightly" });
    const { pool, query } = fakePool([odd]);

    await backfillSubDailyScheduleSlots(pool, "App");

    expect(
      query.mock.calls.some(([sql]) =>
        String(sql).includes("UPDATE scheduled_scans"),
      ),
    ).toBe(false);
  });

  it("does not throw when the query fails, so a boot is never stopped", async () => {
    const pool = {
      query: vi.fn(async () => {
        throw new Error("relation does not exist");
      }),
    } as unknown as Pool;

    await expect(
      backfillSubDailyScheduleSlots(pool, "App"),
    ).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalled();
  });
});

describe("canonicalizeStoredScanUrls", () => {
  const BACKSLASH = "\\";

  it("updates only the rows whose parsed form differs, guarded by the old value", async () => {
    const rows = [
      { id: 3, url: `https://evil.example${BACKSLASH}@victim.example/` },
      { id: 7, url: "https://exa\u0001mple.test/" },
    ];
    const query = vi.fn(async (sql: string) =>
      sql.trimStart().startsWith("SELECT") ? { rows } : { rows: [] },
    );
    await canonicalizeStoredScanUrls({ query } as unknown as Pool);

    const updates = query.mock.calls.filter(([sql]) =>
      String(sql).trimStart().startsWith("UPDATE"),
    );
    expect(updates).toEqual([
      [
        "UPDATE scan_history SET url = $2 WHERE id = $1 AND url = $3",
        [3, "https://evil.example/@victim.example/", rows[0].url],
      ],
    ]);
  });

  it("asks for the next page after a full one, starting past its last id", async () => {
    const full = Array.from({ length: 500 }, (_, i) => ({
      id: i + 1,
      url: "https://example.test/",
    }));
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: full })
      .mockResolvedValueOnce({ rows: [] });
    await canonicalizeStoredScanUrls({ query } as unknown as Pool);

    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1][1]).toEqual([500, 500]);
  });

  it("does not throw when the query fails, so a boot is never stopped", async () => {
    const pool = {
      query: vi.fn(async () => {
        throw new Error("relation does not exist");
      }),
    } as unknown as Pool;

    await expect(canonicalizeStoredScanUrls(pool)).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalled();
  });
});

describe("redactSecretSettingAuditRows", () => {
  function auditPool(rowCount = 0) {
    const query = vi.fn(async (_sql: string, _params?: unknown[]) => ({
      rows: [],
      rowCount,
    }));
    return { pool: { query } as unknown as Pool, query };
  }

  it("rewrites both sentences that quoted a value, for every secret setting", async () => {
    const { pool, query } = auditPool();
    await redactSecretSettingAuditRows(pool);

    expect(query.mock.calls.map(([, params]) => params)).toEqual(
      [
        "ADMIN_ALERT_WEBHOOK_URL",
        "ADMIN_ALERT_WEBHOOK_SECRET",
        "DISCORD_CHANGELOG_WEBHOOK_URL",
        "STAFF_OIDC_CLIENT_SECRET",
      ].flatMap((key) => [
        [
          "system_setting_changed",
          `Changed "${key}" from `,
          `Changed "${key}" (value redacted)`,
        ],
        [
          "system_setting_reset",
          `Reset "${key}" to its default (was `,
          `Reset "${key}" to its default (value redacted)`,
        ],
      ]),
    );
  });

  it("logs nothing however many rows it rewrote, since the rows are the record", async () => {
    await redactSecretSettingAuditRows(auditPool(0).pool);
    await redactSecretSettingAuditRows(auditPool(2).pool);

    expect(console.log).not.toHaveBeenCalled();
  });

  it("does not throw when the query fails, so a boot is never stopped", async () => {
    const pool = {
      query: vi.fn(async () => {
        throw new Error("relation does not exist");
      }),
    } as unknown as Pool;

    await expect(redactSecretSettingAuditRows(pool)).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalled();
  });

  it("is wired into the boot sequence, on the boot's own connection", async () => {
    const { pool, query } = auditPool();
    const clientQuery = vi.fn(async (_config: { text: string }) => ({
      rows: [],
      rowCount: 0,
    }));
    const release = vi.fn();
    Object.assign(pool, {
      connect: async () => ({ query: clientQuery, release }),
    });
    await runBootBackfills(pool, "App");

    expect(
      clientQuery.mock.calls.some(([config]) =>
        config.text.includes("UPDATE admin_audit_log"),
      ),
    ).toBe(true);
    expect(
      query.mock.calls.some(([sql]) => sql.includes("UPDATE admin_audit_log")),
    ).toBe(false);
    expect(release).toHaveBeenCalledWith(true);
  });
});

describe("bootstrapSuperAdmin", () => {
  /**
   * A pool whose boot connection answers the bootstrap's statements. The
   * statements are recorded in order, so the transaction around the promotion
   * and its audit row shows.
   */
  function bootstrapPool(opts: {
    superAdmins?: number;
    candidate?: { id: number; role: string | null };
    failOn?: string;
  }) {
    const sent: string[] = [];
    const release = vi.fn();
    const clientQuery = vi.fn(async (config: { text: string }) => {
      sent.push(config.text);
      if (opts.failOn && config.text.includes(opts.failOn)) {
        throw new Error("relation does not exist");
      }
      if (config.text.includes("role = 'super_admin' LIMIT 1")) {
        return { rows: [], rowCount: opts.superAdmins ?? 0 };
      }
      if (config.text.trimStart().startsWith("SELECT id, role")) {
        return { rows: opts.candidate ? [opts.candidate] : [], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });
    const pool = {
      query: vi.fn(),
      connect: vi.fn(async () => ({ query: clientQuery, release })),
    } as unknown as Pool;
    return { pool, sent, release };
  }

  beforeEach(() => {
    mockSyncPlan.mockReset();
    audit.recordAuditEvent.mockClear();
  });

  it("only considers a verified, non-disabled account, lowest id first", async () => {
    const { pool, sent } = bootstrapPool({});
    await bootstrapSuperAdmin(pool, "App");

    const select = sent.find((sql) => sql.includes("SELECT id, role"));
    expect(select).toContain("disabled_at IS NULL");
    expect(select).toContain("email_verified_at IS NOT NULL");
    expect(select).toContain("ORDER BY id ASC");
  });

  it("promotes and records it as a system event in one transaction, then syncs the plan", async () => {
    const { pool, sent, release } = bootstrapPool({
      candidate: { id: 7, role: "user" },
    });
    await bootstrapSuperAdmin(pool, "App");

    const update = sent.findIndex((sql) => sql.includes("UPDATE users"));
    expect(sent[2]).toBe("BEGIN");
    expect(update).toBeGreaterThan(2);
    expect(sent.at(-1)).toBe("COMMIT");
    expect(audit.recordAuditEvent).toHaveBeenCalledTimes(1);
    const [input, opts] = audit.recordAuditEvent.mock.calls[0] as unknown as [
      Record<string, unknown>,
      { client?: unknown },
    ];
    expect(input).toMatchObject({
      event: "boot.super_admin_bootstrapped",
      targetUserId: 7,
    });
    expect(input).not.toHaveProperty("adminId");
    // On the transaction's own connection, so the row commits with the role.
    expect(opts.client).toBeDefined();
    expect(mockSyncPlan).toHaveBeenCalledWith(7, "user", "super_admin");
    expect(release).toHaveBeenCalledWith(true);
  });

  it("does nothing while any account holds the role", async () => {
    const { pool, sent } = bootstrapPool({
      superAdmins: 1,
      candidate: { id: 7, role: "user" },
    });
    await bootstrapSuperAdmin(pool, "App");

    expect(sent.some((sql) => sql.includes("UPDATE users"))).toBe(false);
    expect(audit.recordAuditEvent).not.toHaveBeenCalled();
    expect(mockSyncPlan).not.toHaveBeenCalled();
  });

  it("writes nothing when no account qualifies", async () => {
    const { pool, sent } = bootstrapPool({});
    await bootstrapSuperAdmin(pool, "App");

    expect(sent.some((sql) => sql.includes("UPDATE users"))).toBe(false);
    expect(audit.recordAuditEvent).not.toHaveBeenCalled();
    expect(mockSyncPlan).not.toHaveBeenCalled();
  });

  it("rolls back and does not throw when a statement fails, so a boot is never stopped", async () => {
    const { pool, sent } = bootstrapPool({
      candidate: { id: 7, role: "user" },
      failOn: "UPDATE users",
    });

    await expect(bootstrapSuperAdmin(pool, "App")).resolves.toBeUndefined();
    expect(sent.at(-1)).toBe("ROLLBACK");
    expect(mockSyncPlan).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalled();
  });
});

describe("boot.backfill_applied", () => {
  beforeEach(() => audit.emitAuditEvent.mockClear());

  it("records a backfill that moved rows, by name and count", async () => {
    const parked = row({ id: 7 });
    const { pool } = fakePool([parked]);

    await backfillSubDailyScheduleSlots(pool, "App");
    await vi.dynamicImportSettled();

    expect(audit.emitAuditEvent).toHaveBeenCalledTimes(1);
    expect(audit.emitAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "boot.backfill_applied",
        metadata: { name: "sub_daily_schedule_slots", count: 1 },
      }),
    );
  });

  it("records nothing for a boot with nothing to heal", async () => {
    const { pool } = fakePool([]);

    await backfillSubDailyScheduleSlots(pool, "App");
    await vi.dynamicImportSettled();

    expect(audit.emitAuditEvent).not.toHaveBeenCalled();
  });
});
