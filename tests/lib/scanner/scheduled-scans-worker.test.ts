/**
 * Tests for lib/scanner/scheduled-scans-worker.ts -- the worker that
 * actually executes the scheduled_scans feature (previously a facade: rows
 * could be created/listed/deleted but nothing ever read next_run_at and
 * triggered a scan).
 *
 * Mocked at the database/network boundary: the pg pool (both .query and
 * .connect, since claiming uses a transaction client), validateScanTarget,
 * the planned-category helpers, executeScan itself (its own suite covers
 * its internals), the plan-frequency gate, and outbound email. Real:
 * schedule-timing.ts's computeNextRunAt/jitter and this module's own
 * claim/reschedule/batching logic.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const mockEmitAuditEvent = vi.fn();
vi.mock("@/lib/audit/record", () => ({
  emitAuditEvent: (...args: unknown[]) => mockEmitAuditEvent(...args),
}));

const mockPoolQuery = vi.fn();
const mockClientQuery = vi.fn();
const mockRelease = vi.fn();
const mockConnect = vi.fn(async () => ({
  query: mockClientQuery,
  release: mockRelease,
}));
/**
 * Two statements get their own stand-ins so the dozens of cases that drive
 * mockPoolQuery with a mockImplementation do not each have to answer them:
 * the owner lookup (account still enabled, verified address, still on the
 * schedule's team) and the outcome write, which returns the two streaks the
 * worker decides its emails on. Both default to the ordinary case: an enabled
 * owner on the team, and a write whose streaks are the first of their kind.
 */
const mockOwnerQuery = vi.fn();
const mockOutcomeWrite = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: {
    query: (...args: unknown[]) => {
      const sql = String(args[0]);
      if (sql.includes("AS in_team")) return mockOwnerQuery(...args);
      if (sql.includes("RETURNING consecutive_failures, skipped_streak")) {
        return mockOutcomeWrite(...args);
      }
      return mockPoolQuery(...args);
    },
    connect: () => mockConnect(),
  },
}));

const mockValidateScanTarget = vi.fn();
vi.mock("@/lib/scanner/safe-fetch", () => ({
  validateScanTarget: (...args: unknown[]) => mockValidateScanTarget(...args),
}));

vi.mock("@/lib/scanner/engine", () => ({
  getPlannedSyncCategories: () => ["headers", "ssl"],
}));

vi.mock("@/lib/scanner/async-checks", () => ({
  getPlannedAsyncBranches: () => ["dns", "tls"],
}));

const mockExecuteScan = vi.fn();
vi.mock("@/lib/scanner/execute-scan", () => ({
  executeScan: (...args: unknown[]) => mockExecuteScan(...args),
  normalizeUrl: (input: string) =>
    /^[a-z]+:\/\//i.test(input) ? input : `https://${input}`,
  isRawIpv4: (input: string) => /^(?:\d{1,3}\.){3}\d{1,3}$/.test(input.trim()),
  getProtocolType: () => "http",
}));

/**
 * The worker closes out its own scan_history row when the dispatch throws
 * before executeScan has armed the watchdog that would otherwise release it.
 * Mocked here (finalizeScanFailureQuietly's SQL and its
 * `WHERE status IN ('pending','running')` guard have their own suite in
 * tests/lib/scanner/scan-jobs.test.ts) so these cases assert the contract this
 * module is responsible for: that the row is closed at all.
 */
const mockFinalizeScanFailure = vi.fn();
vi.mock("@/lib/scanner/scan-jobs", () => ({
  finalizeScanFailureQuietly: (...args: unknown[]) =>
    mockFinalizeScanFailure(...args),
}));

const mockGetUserPlanLimits = vi.fn();
vi.mock("@/lib/billing/plan-limits", () => ({
  getUserPlanLimits: (...args: unknown[]) => mockGetUserPlanLimits(...args),
}));

const mockExecuteCrawlScan = vi.fn();
vi.mock("@/lib/scanner/execute-crawl-scan", () => ({
  executeCrawlScan: (...args: unknown[]) => mockExecuteCrawlScan(...args),
}));

const mockSendNotificationEmail = vi.fn();
vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: (...args: unknown[]) =>
    mockSendNotificationEmail(...args),
}));

const mockScheduleDisabledEmail = vi.fn(
  (_locale: string, url: string, reason: string) => ({
    subject: "Scheduled Scan Disabled",
    text: `${url} ${reason}`,
    html: `<p>${url} ${reason}</p>`,
  }),
);
const mockScheduledScanCompleteEmail = vi.fn((..._args: unknown[]) => ({
  subject: "Scheduled Scan Complete",
  text: "text",
  html: "<p>html</p>",
}));
const mockScheduledScanFailedEmail = vi.fn((..._args: unknown[]) => ({
  subject: "Scheduled scan could not run",
  text: "text",
  html: "<p>html</p>",
}));
// The recipient's saved language, so a test can see it reach the builder.
const mockResolveLocale = vi.hoisted(() => vi.fn(async (_r: unknown) => "de"));
vi.mock("@/lib/i18n/recipient-locale", () => ({
  resolveRecipientLocale: mockResolveLocale,
}));
vi.mock("@/lib/email/email", () => ({
  scheduleDisabledEmail: (...args: [string, string, string]) =>
    mockScheduleDisabledEmail(...args),
  scheduledScanCompleteEmail: (...args: unknown[]) =>
    mockScheduledScanCompleteEmail(...args),
  scheduledScanFailedEmail: (...args: unknown[]) =>
    mockScheduledScanFailedEmail(...args),
}));

// The review itself has its own suite; here the queue runs a job at once.
const mockReview = vi.fn();
vi.mock("@/lib/ai/scheduled-review", () => ({
  reviewScheduledScan: (...args: unknown[]) => mockReview(...args),
  queueReview: (_userId: number, job: () => Promise<void>) => {
    reviewJob = job();
  },
}));
let reviewJob: Promise<void> | null = null;

const mockGetSetting = vi.fn();
const mockGetSettings =
  vi.fn<(keys?: readonly string[]) => Promise<Record<string, unknown>>>();
vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: (...args: unknown[]) => mockGetSetting(...args),
  getSettings: (keys?: readonly string[]) => mockGetSettings(keys),
}));

// A scheduled run now goes through the same admin blocklist and daily-quota
// gates a manual scan does. Default both to "allowed" so the existing cases
// exercise the happy path; the dedicated cases below drive the refusals.
const mockCheckAccessRules =
  vi.fn<(url: string) => Promise<{ allowed: boolean; reason?: string }>>();
const mockCanMakeRequest =
  vi.fn<(userId: number) => Promise<{ allowed: boolean; limit: number }>>();
const mockIncrementDailyCountCapped =
  vi.fn<
    (
      userId: number,
      limit: number,
    ) => Promise<{ recorded: boolean; count: number }>
  >();

vi.mock("@/lib/scanner/access-rules", () => ({
  checkAccessRules: (url: string) => mockCheckAccessRules(url),
}));

// The per-target bucket every manual scan counts against, and the
// verified-owner exemption from it. Allowed by default.
const mockCheckTargetScanLimit = vi.fn();
vi.mock("@/lib/rate-limiting/target-limits", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/rate-limiting/target-limits")
  >()),
  checkTargetScanLimit: (...args: unknown[]) =>
    mockCheckTargetScanLimit(...args),
}));
const mockIsUrlOwnedByUser = vi.fn();
vi.mock("@/lib/domains/scope", () => ({
  isUrlOwnedByUser: (...args: unknown[]) => mockIsUrlOwnedByUser(...args),
}));
// The server proof active probes and the per-target exemption need
// (lib/domains/target-proof.ts), which has its own suite.
const mockProveUrlTarget = vi.fn();
vi.mock("@/lib/domains/target-proof", () => ({
  proveUrlTarget: (...args: unknown[]) => mockProveUrlTarget(...args),
}));
const NOT_PROVEN = {
  ok: false,
  code: "DOMAIN_NOT_VERIFIED",
  reason: "Prove the server at 93.184.216.34 is yours.",
};
vi.mock("@/lib/rate-limiting/daily-limits", () => ({
  canMakeRequest: (userId: number) => mockCanMakeRequest(userId),
  incrementDailyCountCapped: (userId: number, limit: number) =>
    mockIncrementDailyCountCapped(userId, limit),
}));

/**
 * The concurrent-scan cap. The worker inserts its 'pending' row through
 * reserveConcurrentScanSlot now (it used to use a bare pool.query and was the
 * one scan entry point with no cap at all), so this stands in for the locked
 * transaction and hands the insert callback a client whose .query is the same
 * mockPoolQuery every other assertion in this file reads.
 */
type ReservationResult =
  | { ok: true; scanId: number }
  | {
      ok: false;
      check: {
        allowed: boolean;
        current: number;
        limit: number;
        message: string;
      };
    };
const mockReserveConcurrentScanSlot =
  vi.fn<
    (
      userId: number,
      insertRow: (client: { query: typeof mockPoolQuery }) => Promise<number>,
    ) => Promise<ReservationResult>
  >();
vi.mock("@/lib/rate-limiting/concurrent-scans", () => ({
  reserveConcurrentScanSlot: (...args: unknown[]) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (mockReserveConcurrentScanSlot as any)(...args),
}));

const {
  claimDueSchedules,
  processSchedule,
  runInBatches,
  runDueSchedules,
  schedulePeriodicScheduledScans,
} = await import("@/lib/scanner/scheduled-scans-worker");
const { CONFIG_SCHEDULE_WORKER_CLAIM_BUFFER_MINUTES } =
  await import("@/lib/config/config-values");

function makeSchedule(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 1,
    user_id: 42,
    url: "https://example.com",
    frequency: "daily",
    preferred_hour_utc: 12,
    preferred_day_of_week: 1,
    preferred_day_of_month: 1,
    team_id: null,
    ...overrides,
  };
}

beforeEach(() => {
  mockEmitAuditEvent.mockReset();
  mockPoolQuery.mockReset();
  mockClientQuery.mockReset();
  mockRelease.mockReset();
  mockConnect.mockClear();
  mockValidateScanTarget.mockReset();
  mockValidateScanTarget.mockResolvedValue({ safe: true });
  mockExecuteScan.mockReset();
  mockExecuteScan.mockResolvedValue(undefined);
  mockFinalizeScanFailure.mockReset();
  mockFinalizeScanFailure.mockResolvedValue(true);
  mockGetUserPlanLimits.mockReset();
  mockGetUserPlanLimits.mockResolvedValue(null);
  mockExecuteCrawlScan.mockReset();
  mockExecuteCrawlScan.mockResolvedValue(undefined);
  mockOwnerQuery.mockReset();
  mockOwnerQuery.mockResolvedValue({
    rows: [{ email: "owner@example.com", in_team: true }],
  });
  mockOutcomeWrite.mockReset();
  mockOutcomeWrite.mockImplementation(
    async (_sql: string, params: unknown[]) => ({
      rows: [
        {
          consecutive_failures: params[4] === "increment" ? 1 : 0,
          skipped_streak: params[5] === "increment" ? 1 : 0,
        },
      ],
    }),
  );
  mockSendNotificationEmail.mockReset();
  mockSendNotificationEmail.mockResolvedValue(undefined);
  mockScheduleDisabledEmail.mockClear();
  mockScheduledScanCompleteEmail.mockClear();
  mockReview.mockReset();
  reviewJob = null;
  mockGetSetting.mockReset();
  mockGetSetting.mockResolvedValue(3);
  mockGetSettings.mockReset();
  mockGetSettings.mockResolvedValue({});
  mockCheckAccessRules.mockReset();
  mockCheckAccessRules.mockResolvedValue({ allowed: true });
  mockCheckTargetScanLimit.mockReset();
  mockCheckTargetScanLimit.mockResolvedValue({
    allowed: true,
    retryAfterSeconds: 0,
    rootDomain: "example.com",
  });
  mockIsUrlOwnedByUser.mockReset();
  mockIsUrlOwnedByUser.mockResolvedValue(false);
  mockProveUrlTarget.mockReset();
  mockProveUrlTarget.mockResolvedValue(NOT_PROVEN);
  mockCanMakeRequest.mockReset();
  mockCanMakeRequest.mockResolvedValue({ allowed: true, limit: 100 });
  mockIncrementDailyCountCapped.mockReset();
  mockIncrementDailyCountCapped.mockResolvedValue({ recorded: true, count: 1 });
  mockReserveConcurrentScanSlot.mockReset();
  mockReserveConcurrentScanSlot.mockImplementation(
    async (
      _userId: number,
      insertRow: (client: { query: typeof mockPoolQuery }) => Promise<number>,
    ) => ({
      ok: true as const,
      scanId: await insertRow({ query: mockPoolQuery }),
    }),
  );

  // Default: every pool.query call succeeds with a generic shape. Tests
  // override specific calls with mockResolvedValueOnce / mockImplementation
  // as needed.
  mockPoolQuery.mockResolvedValue({ rows: [{ id: 1 }], rowCount: 1 });
});

describe("claimDueSchedules", () => {
  it("selects only active, due schedules with FOR UPDATE SKIP LOCKED, ordered oldest-due-first", async () => {
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FOR UPDATE SKIP LOCKED")) return { rows: [] };
      return { rows: [] };
    });

    await claimDueSchedules(50);

    const selectCall = mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes("FOR UPDATE SKIP LOCKED"),
    );
    expect(selectCall).toBeDefined();
    const [sql, params] = selectCall!;
    expect(sql).toContain("WHERE active = true AND next_run_at <= NOW()");
    expect(sql).toContain("ORDER BY next_run_at ASC");
    expect(sql).toContain("FOR UPDATE SKIP LOCKED");
    // team_id has to come back with the claim: processSchedule can only write
    // it onto scan_history if the claim selected it. ref: AUDIT-011#drift-01
    expect(sql).toContain("team_id");
    expect(params).toEqual([50]);
  });

  it("runs the claim inside BEGIN/COMMIT and always releases the client", async () => {
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (sql === "BEGIN" || sql === "COMMIT") return { rows: [] };
      return { rows: [] };
    });

    await claimDueSchedules();

    const calls = mockClientQuery.mock.calls.map(([sql]) => String(sql));
    expect(calls[0]).toBe("BEGIN");
    expect(calls[calls.length - 1]).toBe("COMMIT");
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  it("soft-locks claimed rows by pushing next_run_at forward, in the same transaction", async () => {
    const claimed = [makeSchedule({ id: 10 }), makeSchedule({ id: 11 })];
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FOR UPDATE SKIP LOCKED")) return { rows: claimed };
      return { rows: [] };
    });

    const result = await claimDueSchedules();

    expect(result).toEqual(claimed);
    const lockCall = mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes("make_interval(mins"),
    );
    expect(lockCall).toBeDefined();
    const [lockSql, lockParams] = lockCall!;
    expect(lockSql).toContain("SET next_run_at = NOW() + make_interval");
    expect(lockParams[0]).toEqual([10, 11]);
  });

  it("skips the soft-lock UPDATE entirely when nothing is due", async () => {
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FOR UPDATE SKIP LOCKED")) return { rows: [] };
      return { rows: [] };
    });

    await claimDueSchedules();

    const lockCall = mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes("make_interval(mins"),
    );
    expect(lockCall).toBeUndefined();
  });

  it("rolls back and releases the client (and rethrows) if the transaction fails", async () => {
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (sql === "BEGIN") return { rows: [] };
      if (sql === "ROLLBACK") return { rows: [] };
      if (sql.includes("FOR UPDATE SKIP LOCKED")) {
        throw new Error("connection reset");
      }
      return { rows: [] };
    });

    await expect(claimDueSchedules()).rejects.toThrow("connection reset");
    expect(mockClientQuery.mock.calls.some(([sql]) => sql === "ROLLBACK")).toBe(
      true,
    );
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });
});

describe("processSchedule", () => {
  it("scans a safe, plan-cleared schedule: inserts scan_history with source='scheduled', calls executeScan with silenceRoutineEmail, and stamps last_run_at", async () => {
    const schedule = makeSchedule({ id: 7 });
    const insertCall = { rows: [{ id: 555 }], rowCount: 1 };
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO scan_history")) return insertCall;
      return { rows: [], rowCount: 1 };
    });

    const result = await processSchedule(schedule);

    expect(result).toEqual({ id: 7, outcome: "scanned" });

    const insertArgs = mockPoolQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    );
    expect(insertArgs![1]).toEqual([
      42,
      "https://example.com",
      expect.any(String), // DEFAULT_SCAN_NOTE
      expect.any(Number), // categoriesTotal
      false, // is_public: a scheduled run is private, whatever the account default
      null, // team_id: personal schedule
    ]);
    expect(insertArgs![0]).toContain("'scheduled'");

    expect(mockExecuteScan).toHaveBeenCalledWith(
      expect.objectContaining({
        scanId: 555,
        authedUserId: 42,
        silenceRoutineEmail: true,
      }),
    );

    expect(outcomeWrites()).toEqual([
      expect.objectContaining({ id: 7, ranScan: true }),
    ]);
  });

  // A run starts with nobody watching and no per-run choice, so it must not
  // publish to /host/<hostname> just because the account default is public.
  it.each([
    [true, true],
    [false, false],
    [null, false],
  ])(
    "uses the schedule's own is_public (%s) and falls back to private, never to the account default",
    async (scheduleIsPublic, expected) => {
      const schedule = makeSchedule({ id: 17, is_public: scheduleIsPublic });
      mockPoolQuery.mockImplementation(async (sql: string) => {
        if (sql.includes("SELECT scans_private_by_default")) {
          return { rows: [{ scans_private_by_default: false }] };
        }
        if (sql.includes("INSERT INTO scan_history")) {
          return { rows: [{ id: 558 }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      });

      await processSchedule(schedule);

      const insertArgs = mockPoolQuery.mock.calls.find(([sql]) =>
        String(sql).includes("INSERT INTO scan_history"),
      );
      expect(insertArgs![1].at(-2)).toBe(expected);
    },
  );

  it("claims schedules with their is_public column", async () => {
    mockClientQuery.mockResolvedValue({ rows: [] });

    await claimDueSchedules();

    const claim = mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes("FOR UPDATE SKIP LOCKED"),
    );
    expect(String(claim![0])).toContain("is_public");
  });

  it("creates the scan_history row as private even when the owner's account default is public", async () => {
    const schedule = makeSchedule({ id: 16, user_id: 99 });
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("SELECT scans_private_by_default")) {
        return { rows: [{ scans_private_by_default: false }] };
      }
      if (sql.includes("INSERT INTO scan_history")) {
        return { rows: [{ id: 557 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });

    const result = await processSchedule(schedule);

    expect(result.outcome).toBe("scanned");
    const insertArgs = mockPoolQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    );
    expect(insertArgs![1].at(-2)).toBe(false);
  });

  it("creates the scan_history row as private when the owner's account has scans_private_by_default set", async () => {
    const schedule = makeSchedule({ id: 15, user_id: 99 });
    const insertCall = { rows: [{ id: 556 }], rowCount: 1 };
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("SELECT scans_private_by_default")) {
        return { rows: [{ scans_private_by_default: true }] };
      }
      if (sql.includes("INSERT INTO scan_history")) return insertCall;
      return { rows: [], rowCount: 1 };
    });

    const result = await processSchedule(schedule);

    expect(result.outcome).toBe("scanned");
    const insertArgs = mockPoolQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    );
    // is_public is the second-to-last parameter now that team_id trails it.
    expect(insertArgs![1].at(-2)).toBe(false);
  });

  // ref: AUDIT-011#drift-01. Every manual scan route writes scan_history.team_id
  // and every team-scoped history read filters on it, so a scheduled run of a
  // TEAM schedule that dropped the column produced a row only the schedule's
  // owner could see. These two cases pin both directions.
  it("carries the schedule's team_id onto the scan_history row it inserts", async () => {
    const schedule = makeSchedule({ id: 31, team_id: 8 });
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO scan_history")) {
        return { rows: [{ id: 900 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });

    const result = await processSchedule(schedule);

    expect(result.outcome).toBe("scanned");
    const insertArgs = mockPoolQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    );
    expect(String(insertArgs![0])).toContain("team_id");
    expect(insertArgs![1].at(-1)).toBe(8);
  });

  it("writes a null team_id for a personal schedule rather than omitting the column", async () => {
    const schedule = makeSchedule({ id: 32, team_id: null });
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO scan_history")) {
        return { rows: [{ id: 901 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });

    await processSchedule(schedule);

    const insertArgs = mockPoolQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    );
    expect(insertArgs![1].at(-1)).toBeNull();
  });

  it("sends the schedules-typed 'scan complete' email once the run lands as completed", async () => {
    const schedule = makeSchedule({ id: 20, frequency: "daily" });
    const insertCall = { rows: [{ id: 555 }], rowCount: 1 };
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO scan_history")) return insertCall;
      if (sql.includes("SELECT summary, duration, status")) {
        return {
          rows: [
            {
              summary: JSON.stringify({
                critical: 0,
                high: 1,
                medium: 2,
                low: 0,
                info: 0,
                total: 3,
              }),
              duration: 1200,
              status: "completed",
            },
          ],
        };
      }
      if (sql.includes("SELECT email FROM users")) {
        return { rows: [{ email: "owner@example.com" }] };
      }
      return { rows: [], rowCount: 1 };
    });

    await processSchedule(schedule);

    expect(mockScheduledScanCompleteEmail).toHaveBeenCalledWith(
      "de",
      "daily",
      "https://example.com",
      expect.objectContaining({ total: 3, high: 1 }),
      1200,
      555,
      null,
    );
    expect(mockSendNotificationEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 42,
        userEmail: "owner@example.com",
        type: "schedules",
      }),
    );
  });

  it.each([
    [
      "deletes the results it replaces once the new one is in",
      true,
      "completed",
      1,
    ],
    ["deletes nothing when the option is off", false, "completed", 0],
    ["deletes nothing when the run failed", true, "failed", 0],
  ])("keep only the newest: %s", async (_, keep, status, purges) => {
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO scan_history"))
        return { rows: [{ id: 557 }], rowCount: 1 };
      if (sql.includes("SELECT summary, duration, status"))
        return { rows: [{ summary: "{}", duration: 900, status }] };
      return { rows: [], rowCount: 1 };
    });

    await processSchedule(makeSchedule({ id: 27, keep_latest_only: keep }));

    const purge = mockPoolQuery.mock.calls.filter(([sql]) =>
      String(sql).includes("DELETE FROM scan_history"),
    );
    expect(purge).toHaveLength(purges);
    if (purges > 0) {
      const [userId, urls, keptId] = purge[0][1];
      expect([userId, keptId]).toEqual([42, 557]);
      expect(urls).toContain("https://example.com/");
    }
  });

  describe("AI review", () => {
    const run = async (
      schedule: Record<string, unknown>,
      status = "completed",
    ) => {
      mockPoolQuery.mockImplementation(async (sql: string) => {
        if (sql.includes("INSERT INTO scan_history"))
          return { rows: [{ id: 558 }], rowCount: 1 };
        if (sql.includes("SELECT summary, duration, status"))
          return { rows: [{ summary: "{}", duration: 900, status }] };
        return { rows: [], rowCount: 1 };
      });
      await processSchedule(makeSchedule({ id: 28, ...schedule }));
      await reviewJob;
    };
    const emailedSummary = () =>
      mockScheduledScanCompleteEmail.mock.calls[0]?.[6];
    const notes = () =>
      mockPoolQuery.mock.calls
        .filter(([sql]) => String(sql).includes("last_outcome_reason IS NULL"))
        .map(([, params]) => params);

    it("puts the summary in the report email", async () => {
      mockReview.mockResolvedValue({ summary: "All good.", problem: null });
      await run({ ai_review: true });
      expect(mockReview).toHaveBeenCalledWith(558, 42);
      expect(emailedSummary()).toBe("All good.");
      expect(notes()).toEqual([]);
    });

    it("still reports the scan, and says why, when the review fails", async () => {
      mockReview.mockRejectedValue(new Error("db down"));
      await run({ ai_review: true });
      expect(mockSendNotificationEmail).toHaveBeenCalledTimes(1);
      expect(emailedSummary()).toBeNull();
      expect(notes()).toEqual([
        [28, expect.stringMatching(/^The AI review did not finish/)],
      ]);
    });

    it("reviews nothing when the option is off or the run failed", async () => {
      await run({ ai_review: false });
      await run({ ai_review: true }, "failed");
      expect(mockReview).not.toHaveBeenCalled();
    });
  });

  it("sends no report email for a watched site, and still runs the scan with the alert path open", async () => {
    const schedule = makeSchedule({ id: 26, frequency: "weekly", watch: true });
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO scan_history")) {
        return { rows: [{ id: 556 }], rowCount: 1 };
      }
      if (sql.includes("SELECT summary, duration, status")) {
        return {
          rows: [
            {
              summary: JSON.stringify({ critical: 1, total: 1 }),
              duration: 900,
              status: "completed",
            },
          ],
        };
      }
      if (sql.includes("SELECT email FROM users")) {
        return { rows: [{ email: "owner@example.com" }] };
      }
      return { rows: [], rowCount: 1 };
    });

    await processSchedule(schedule);

    expect(mockScheduledScanCompleteEmail).not.toHaveBeenCalled();
    expect(mockSendNotificationEmail).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "schedules" }),
    );
    // The new-serious-finding alert and the certificate warning are sent by the
    // scan itself, which a watch never silences beyond the routine email.
    expect(mockExecuteScan).toHaveBeenCalledWith(
      expect.objectContaining({ silenceRoutineEmail: true }),
    );
  });

  /**
   * A failed run used to be silent. executeScan does not throw for an ordinary
   * failure (target down, DNS gone, timed out): it records the failure and
   * returns, so the only branch here was the success one, and a schedule could
   * fail every hour for a month while its owner believed their site was being
   * watched.
   */
  it("emails the owner the first time a scheduled run fails", async () => {
    const schedule = makeSchedule({ id: 21, frequency: "daily" });
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO scan_history"))
        return { rows: [{ id: 556 }], rowCount: 1 };
      if (sql.includes("SELECT summary, duration, status")) {
        return {
          rows: [
            {
              summary: null,
              duration: 0,
              status: "failed",
              error_message: "getaddrinfo ENOTFOUND example.com",
            },
          ],
        };
      }
      return { rows: [], rowCount: 1 };
    });

    await processSchedule(schedule);

    expect(outcomeWrites()[0]).toMatchObject({
      outcome: "failed",
      failures: "increment",
    });
    expect(mockScheduledScanFailedEmail).toHaveBeenCalledTimes(1);
    const [locale, frequency, url, reason] = mockScheduledScanFailedEmail.mock
      .calls[0] as unknown as string[];
    // The owner's language by their id, and the frequency as its key: the
    // builder names it in that language.
    expect(locale).toBe("de");
    expect(mockResolveLocale).toHaveBeenCalledWith({ userId: 42 });
    expect(frequency).toBe("daily");
    expect(url).toBe("https://example.com");
    // Sanitised, never the raw resolver error.
    expect(reason).not.toContain("ENOTFOUND");
    expect(mockSendNotificationEmail).toHaveBeenCalledWith(
      expect.objectContaining({ type: "schedules" }),
    );
    expect(mockEmitAuditEvent).toHaveBeenCalledTimes(1);
    expect(mockEmitAuditEvent).toHaveBeenCalledWith({
      event: "schedule.run_failed",
      targetUserId: 42,
      targetRef: 21,
      metadata: { scheduleId: 21, failureKind: "scan_failed", streak: 1 },
    });
  });

  it("stays quiet on the second and later failures in a row", async () => {
    const schedule = makeSchedule({ id: 22, frequency: "daily" });
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO scan_history"))
        return { rows: [{ id: 557 }], rowCount: 1 };
      if (sql.includes("SELECT summary, duration, status")) {
        return {
          rows: [
            {
              summary: null,
              duration: 0,
              status: "failed",
              error_message: "timed out",
            },
          ],
        };
      }
      return { rows: [], rowCount: 1 };
    });
    mockOutcomeWrite.mockResolvedValue({
      rows: [{ consecutive_failures: 7, skipped_streak: 0 }],
    });

    await processSchedule(schedule);

    // A schedule against a host that is down must send one email, not one per
    // run for as long as it stays down.
    expect(mockScheduledScanFailedEmail).not.toHaveBeenCalled();
    expect(mockEmitAuditEvent).not.toHaveBeenCalled();
  });

  it("treats a run whose page could not be fetched as a failure", async () => {
    // A scan of a site that is down now completes (DNS, TLS and reputation
    // still run) with the page marked unreachable. For a schedule that is the
    // outage its owner is watching for, so it alerts like a failed run did.
    const schedule = makeSchedule({ id: 24, frequency: "daily" });
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO scan_history"))
        return { rows: [{ id: 559 }], rowCount: 1 };
      if (sql.includes("SELECT summary, duration, status")) {
        return {
          rows: [
            {
              summary: JSON.stringify({ total: 2 }),
              duration: 900,
              status: "completed",
              error_message: null,
              failure_kind: null,
              page_unreachable: {
                code: "unreachable",
                message: "The site did not answer.",
              },
            },
          ],
        };
      }
      return { rows: [], rowCount: 1 };
    });

    await processSchedule(schedule);

    expect(mockScheduledScanFailedEmail).toHaveBeenCalledTimes(1);
    expect(
      (mockScheduledScanFailedEmail.mock.calls[0] as unknown as string[])[3],
    ).toBe("The site did not answer.");
    // Not "completed", and the streak goes up rather than being reset.
    expect(mockScheduledScanCompleteEmail).not.toHaveBeenCalled();
    expect(outcomeWrites()[0]).toMatchObject({
      outcome: "failed",
      failures: "increment",
      reason: "The site did not answer.",
    });
    expect(mockEmitAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "schedule.run_failed",
        metadata: expect.objectContaining({ failureKind: "page_unreachable" }),
      }),
    );
  });

  it("tags the run as a scheduled scan", async () => {
    const schedule = makeSchedule({ id: 25 });
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO scan_history"))
        return { rows: [{ id: 560 }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    });
    await processSchedule(schedule);
    expect(mockExecuteScan).toHaveBeenCalledWith(
      expect.objectContaining({ source: "scheduled" }),
    );
  });

  it("clears the failure streak after a run that works", async () => {
    const schedule = makeSchedule({ id: 23, frequency: "daily" });
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO scan_history"))
        return { rows: [{ id: 558 }], rowCount: 1 };
      if (sql.includes("SELECT summary, duration, status")) {
        return {
          rows: [
            {
              summary: JSON.stringify({ total: 0 }),
              duration: 900,
              status: "completed",
              error_message: null,
            },
          ],
        };
      }
      if (sql.includes("SELECT email FROM users")) {
        return { rows: [{ email: "owner@example.com" }] };
      }
      return { rows: [], rowCount: 1 };
    });

    await processSchedule(schedule);

    expect(outcomeWrites()).toEqual([
      expect.objectContaining({ id: 23, failures: "reset" }),
    ]);
  });

  it("sends the failure email, not the schedule-complete one, when the run never reached 'completed' (e.g. watchdog timeout)", async () => {
    const schedule = makeSchedule({ id: 21 });
    const insertCall = { rows: [{ id: 556 }], rowCount: 1 };
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO scan_history")) return insertCall;
      if (sql.includes("SELECT summary, duration, status")) {
        return { rows: [{ summary: null, duration: 0, status: "failed" }] };
      }
      return { rows: [], rowCount: 1 };
    });

    await processSchedule(schedule);

    expect(mockScheduledScanCompleteEmail).not.toHaveBeenCalled();
    expect(mockScheduledScanFailedEmail).toHaveBeenCalledTimes(1);
  });

  it("deactivates and emails the owner when the target now fails the safety check, without ever calling executeScan", async () => {
    const schedule = makeSchedule({ id: 8, url: "http://169.254.169.254/" });
    mockValidateScanTarget.mockResolvedValueOnce({
      safe: false,
      reason: "Private IP address blocked",
    });
    const result = await processSchedule(schedule);

    expect(result).toEqual({
      id: 8,
      outcome: "blocked",
      detail: "Private IP address blocked",
    });
    expect(mockExecuteScan).not.toHaveBeenCalled();

    const deactivateCall = mockPoolQuery.mock.calls.find(([sql]) =>
      String(sql).includes("SET active = false"),
    );
    expect(deactivateCall).toBeDefined();
    expect(deactivateCall![1]).toEqual([8, "Private IP address blocked"]);

    expect(mockScheduleDisabledEmail).toHaveBeenCalledWith(
      "de",
      "http://169.254.169.254/",
      "Private IP address blocked",
    );
    expect(mockSendNotificationEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 42,
        userEmail: "owner@example.com",
        type: "schedules",
      }),
    );
  });

  it("records the deactivation as a system event against the owner", async () => {
    const schedule = makeSchedule({ id: 8, url: "http://169.254.169.254/" });
    mockValidateScanTarget.mockResolvedValueOnce({
      safe: false,
      reason: "Private IP address blocked",
    });
    await processSchedule(schedule);

    expect(mockEmitAuditEvent).toHaveBeenCalledTimes(1);
    expect(mockEmitAuditEvent).toHaveBeenCalledWith({
      event: "schedule.deactivated",
      targetUserId: 42,
      targetRef: 8,
      metadata: { scheduleId: 8, reason: "Private IP address blocked" },
    });
  });

  it("still deactivates an unsafe target whose owner has no verified address to tell", async () => {
    const schedule = makeSchedule({ id: 9 });
    mockValidateScanTarget.mockResolvedValueOnce({
      safe: false,
      reason: "blocked",
    });
    mockOwnerQuery.mockResolvedValue({
      rows: [{ email: null, in_team: true }],
    });

    const result = await processSchedule(schedule);

    expect(result.outcome).toBe("blocked");
    expect(deactivations()).toHaveLength(1);
    expect(mockSendNotificationEmail).not.toHaveBeenCalled();
  });

  it("defers (reschedules, does not deactivate) a schedule past the plan's monitored-site count", async () => {
    const schedule = makeSchedule({ id: 12 });
    planWatching(2, 2);

    const result = await processSchedule(schedule);

    expect(result).toMatchObject({ id: 12, outcome: "plan_gated" });
    expect(mockExecuteScan).not.toHaveBeenCalled();
    const count = mockPoolQuery.mock.calls.find(([sql]) =>
      String(sql).includes("AS ahead"),
    );
    expect(count?.[1]).toEqual([42, 12]);

    // Rescheduled (next_run_at written) but NOT deactivated and NOT
    // stamped as a completed run (no last_run_at).
    expect(deactivations()).toHaveLength(0);
    expect(outcomeWrites()).toEqual([
      expect.objectContaining({ outcome: "plan_gated", ranScan: false }),
    ]);
  });

  it("runs a schedule that is still inside the plan's monitored-site count", async () => {
    planWatching(2, 1);

    const result = await processSchedule(makeSchedule({ id: 13 }));

    expect(result).toEqual({ id: 13, outcome: "scanned" });
    expect(mockExecuteScan).toHaveBeenCalled();
  });

  it("skips the count query when the plan limit is -1 or billing is off", async () => {
    mockGetUserPlanLimits.mockResolvedValue({
      scheduledScans: -1,
      scheduleMinIntervalHours: 1,
    });
    await processSchedule(makeSchedule({ id: 14 }));
    mockGetUserPlanLimits.mockResolvedValue(null);
    await processSchedule(makeSchedule({ id: 15 }));

    expect(
      mockPoolQuery.mock.calls.some(([sql]) =>
        String(sql).includes("AS ahead"),
      ),
    ).toBe(false);
    expect(mockExecuteScan).toHaveBeenCalledTimes(2);
  });

  it("slows a schedule that runs faster than the plan allows to the fastest pace it does", async () => {
    const schedule = makeSchedule({ id: 16, frequency: "hourly" });
    planWatching(10, 0, 24);

    const result = await processSchedule(schedule);

    expect(result).toEqual({ id: 16, outcome: "scanned" });
    expect(schedule.frequency).toBe("daily");
    const update = mockPoolQuery.mock.calls.find(([sql]) =>
      String(sql).includes("UPDATE scheduled_scans SET frequency"),
    );
    expect(update?.[1]).toEqual([16, "daily"]);
    // The next run is computed at the slowed pace: the daily slot, not the
    // next hour. Compared with the daily slot itself rather than a distance
    // from now, which depends on the time of day the suite runs at.
    const { computeNextRunAt } = await import("@/lib/scanner/schedule-timing");
    expect(writtenNextRunAt()!.getTime()).toBe(
      computeNextRunAt(16, {
        frequency: "daily",
        preferredHourUtc: 12,
        preferredDayOfWeek: 1,
        preferredDayOfMonth: 1,
      }).getTime(),
    );
  });

  it("leaves a schedule alone when its pace is within what the plan allows", async () => {
    planWatching(10, 0, 6);

    await processSchedule(makeSchedule({ id: 17, frequency: "6hourly" }));

    expect(
      mockPoolQuery.mock.calls.some(([sql]) =>
        String(sql).includes("UPDATE scheduled_scans SET frequency"),
      ),
    ).toBe(false);
  });

  // AUDIT-014#abuse-04: scheduled runs were entirely unmetered. They neither
  // checked nor charged dailyScans, so an account with unlimited hourly
  // schedules could run unbounded full scans against a finite daily cap while
  // the usage figure it saw stayed at zero. AUDIT-013#cov-05 separately found
  // that no test anywhere asserted a scan path charges quota, which is why
  // this went unnoticed; these three cases close that gap.
  it("charges the daily scan quota before running, like every manual scan path", async () => {
    const schedule = makeSchedule({ id: 30, user_id: 77 });

    const result = await processSchedule(schedule);

    expect(result).toEqual({ id: 30, outcome: "scanned" });
    expect(mockCanMakeRequest).toHaveBeenCalledWith(77);
    expect(mockIncrementDailyCountCapped).toHaveBeenCalledWith(77, 100);
    expect(mockExecuteScan).toHaveBeenCalled();
  });

  // The quota is CHECKED before the slot reservation and CHARGED inside it,
  // the ordering POST /api/v3/scan uses. Charging first (what this worker did)
  // burned a scan from the day's allowance for a run that the capacity gate
  // then refused, with no refund path.
  it("charges the daily quota only after the concurrency slot is reserved", async () => {
    const order: string[] = [];
    mockReserveConcurrentScanSlot.mockImplementation(
      async (
        _userId: number,
        insertRow: (client: { query: typeof mockPoolQuery }) => Promise<number>,
      ) => {
        order.push("reserve");
        return {
          ok: true as const,
          scanId: await insertRow({ query: mockPoolQuery }),
        };
      },
    );
    mockIncrementDailyCountCapped.mockImplementation(async () => {
      order.push("charge");
      return { recorded: true, count: 1 };
    });

    await processSchedule(makeSchedule({ id: 33 }));

    expect(order).toEqual(["reserve", "charge"]);
  });

  it("skips the run and reschedules when the account is over its daily quota, without deactivating the schedule", async () => {
    const schedule = makeSchedule({ id: 31, user_id: 78 });
    mockCanMakeRequest.mockResolvedValue({ allowed: false, limit: 100 });

    const result = await processSchedule(schedule);

    expect(result).toMatchObject({ id: 31, outcome: "quota_gated" });
    expect(mockExecuteScan).not.toHaveBeenCalled();
    // Nothing was inserted and nothing was charged: an over-quota schedule
    // must not leave a 'pending' row holding a concurrency slot.
    expect(mockReserveConcurrentScanSlot).not.toHaveBeenCalled();
    expect(mockIncrementDailyCountCapped).not.toHaveBeenCalled();

    // Being over quota is temporary, so the schedule stays active and simply
    // runs again next cadence -- the same treatment the plan gate gets.
    expect(deactivations()).toHaveLength(0);
    expect(outcomeWrites()).toEqual([
      expect.objectContaining({ outcome: "quota_gated" }),
    ]);
  });

  // The worker inserted its 'pending' row with a bare pool.query and never
  // referenced concurrent-scans.ts, so it was the one scan entry point of five
  // with no capacity cap -- while its rows still COUNTED toward the cap, so a
  // batch of due schedules could occupy every slot and starve the owner's own
  // manual scan.
  it("inserts the scan_history row through the concurrency reservation, not a bare pool.query", async () => {
    const schedule = makeSchedule({ id: 40, user_id: 91, team_id: 4 });
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO scan_history")) {
        return { rows: [{ id: 777 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });

    const result = await processSchedule(schedule);

    expect(result).toEqual({ id: 40, outcome: "scanned" });
    expect(mockReserveConcurrentScanSlot).toHaveBeenCalledTimes(1);
    expect(mockReserveConcurrentScanSlot.mock.calls[0][0]).toBe(91);
    // The row it inserts is still the same one, team_id and all -- the
    // reservation only changes which client issues it.
    const insertArgs = mockPoolQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    );
    expect(insertArgs![1].at(-1)).toBe(4);
    expect(mockExecuteScan).toHaveBeenCalledWith(
      expect.objectContaining({ scanId: 777 }),
    );
  });

  it("defers the run when the account is already at its concurrent-scan cap, without scanning, charging or deactivating", async () => {
    const schedule = makeSchedule({ id: 41, user_id: 92 });
    mockReserveConcurrentScanSlot.mockResolvedValue({
      ok: false as const,
      check: {
        allowed: false,
        current: 2,
        limit: 2,
        message: "You already have 2 scan(s) running.",
      },
    });

    const result = await processSchedule(schedule);

    expect(result).toEqual({
      id: 41,
      outcome: "concurrency_gated",
      detail: "You already have 2 scan(s) running.",
    });
    expect(mockExecuteScan).not.toHaveBeenCalled();
    // Being at capacity is transient, exactly like the plan and quota gates:
    // retried shortly, never deactivated. And the quota is not charged for a
    // scan that did not run.
    expect(mockIncrementDailyCountCapped).not.toHaveBeenCalled();
    expect(deactivations()).toHaveLength(0);
    expect(outcomeWrites()).toEqual([
      expect.objectContaining({ outcome: "concurrency_gated" }),
    ]);
  });

  it("defers a run whose target is over the per-target limit, without scanning, charging or deactivating", async () => {
    const schedule = makeSchedule({ id: 33, user_id: 79 });
    mockCheckTargetScanLimit.mockResolvedValue({
      allowed: false,
      retryAfterSeconds: 900,
      rootDomain: "example.com",
    });

    const result = await processSchedule(schedule);

    expect(result.id).toBe(33);
    expect(result.outcome).toBe("target_gated");
    expect(result.detail).toMatch(/example\.com is temporarily rate limited/);
    expect(mockProveUrlTarget).toHaveBeenCalledWith(
      expect.stringContaining("example.com"),
      79,
    );
    expect(mockExecuteScan).not.toHaveBeenCalled();
    expect(mockReserveConcurrentScanSlot).not.toHaveBeenCalled();
    expect(mockIncrementDailyCountCapped).not.toHaveBeenCalled();
    expect(deactivations()).toHaveLength(0);
    expect(outcomeWrites()).toEqual([
      expect.objectContaining({ outcome: "target_gated" }),
    ]);
  });

  it("lets the proven owner of the server run past the per-target limit", async () => {
    const schedule = makeSchedule({ id: 34, user_id: 80 });
    mockCheckTargetScanLimit.mockResolvedValue({
      allowed: false,
      retryAfterSeconds: 900,
      rootDomain: "example.com",
    });
    mockProveUrlTarget.mockResolvedValue({ ok: true, target: {} });

    const result = await processSchedule(schedule);

    expect(result.outcome).toBe("scanned");
    expect(mockExecuteScan).toHaveBeenCalled();
  });

  it("does not ask about ownership when the target is under its limit", async () => {
    await processSchedule(makeSchedule({ id: 35 }));

    expect(mockCheckTargetScanLimit).toHaveBeenCalled();
    expect(mockIsUrlOwnedByUser).not.toHaveBeenCalled();
    expect(mockProveUrlTarget).not.toHaveBeenCalled();
  });

  it("stops scanning a target an admin blocklisted after the schedule was created", async () => {
    const schedule = makeSchedule({ id: 32 });
    mockCheckAccessRules.mockResolvedValue({
      allowed: false,
      reason: "Abuse report #4411 from J. Doe",
      refusal: "BLOCKED_BY_ADMIN",
    } as { allowed: boolean; reason?: string });

    const result = await processSchedule(schedule);

    // The owner is told which kind of rule, never the admin's own reason:
    // the detail is what their email and watch card say.
    expect(result).toEqual({
      id: 32,
      outcome: "blocked",
      detail:
        "An admin of this server has blocked scans of this site. If you think that is a mistake, contact support.",
    });
    expect(JSON.stringify(mockPoolQuery.mock.calls)).not.toContain(
      "Abuse report",
    );
    expect(mockExecuteScan).not.toHaveBeenCalled();
    expect(mockIncrementDailyCountCapped).not.toHaveBeenCalled();
  });

  it("fails the run but keeps the schedule on when the access rules cannot be read", async () => {
    const schedule = makeSchedule({ id: 33 });
    mockCheckAccessRules.mockResolvedValue({
      allowed: false,
      reason: "Access rules temporarily unavailable",
      refusal: "RULES_UNAVAILABLE",
    } as { allowed: boolean; reason?: string });

    const result = await processSchedule(schedule);

    expect(result).toEqual({
      id: 33,
      outcome: "error",
      detail:
        "Scanning is paused because the scanner cannot check its rules right now. Try again in a minute.",
    });
    expect(deactivations()).toHaveLength(0);
    expect(mockExecuteScan).not.toHaveBeenCalled();
    expect(mockIncrementDailyCountCapped).not.toHaveBeenCalled();
  });

  it("never throws even when scan_history insert fails -- logs, reschedules at the normal cadence, and reports the error outcome (failure isolation)", async () => {
    const schedule = makeSchedule({ id: 13 });
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO scan_history")) {
        throw new Error("connection terminated unexpectedly");
      }
      return { rows: [], rowCount: 1 };
    });

    const result = await processSchedule(schedule);

    expect(result.outcome).toBe("error");
    expect(result.detail).toContain("connection terminated");
    expect(mockExecuteScan).not.toHaveBeenCalled();

    // Rescheduled at the normal cadence (not deactivated) after the failure,
    // and neither streak moves: this was our failure, not the site's.
    expect(deactivations()).toHaveLength(0);
    expect(outcomeWrites()).toEqual([
      expect.objectContaining({
        outcome: "failed",
        failures: "keep",
        skips: "keep",
      }),
    ]);
  });

  it("never throws when executeScan itself throws", async () => {
    const schedule = makeSchedule({ id: 14 });
    mockExecuteScan.mockRejectedValueOnce(new Error("scan blew up"));

    const result = await processSchedule(schedule);

    expect(result.outcome).toBe("error");
    expect(result.detail).toContain("scan blew up");
  });

  // The row is inserted 'pending' before the scan starts, and executeScan only
  // arms the watchdog that would eventually release it after its own settings
  // read. A throw in between left the row 'pending' with nothing left in the
  // process to touch it: it holds one of the owner's concurrent-scan slots
  // until a restart, and their dashboard shows a scan that never finishes.
  it("fails the scan_history row it created when the dispatch throws before the watchdog exists", async () => {
    const schedule = makeSchedule({ id: 15 });
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO scan_history")) {
        return { rows: [{ id: 909 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });
    mockExecuteScan.mockRejectedValueOnce(
      new Error("settings resolution failed"),
    );

    const result = await processSchedule(schedule);

    expect(result.outcome).toBe("error");
    expect(mockFinalizeScanFailure).toHaveBeenCalledWith(
      909,
      expect.stringContaining("settings resolution failed"),
    );
  });

  // The charge runs inside the reservation now, so a throw there rolls the
  // row back with the transaction: there is nothing left pending to close.
  it("runs nothing when the quota charge throws inside the reservation", async () => {
    const schedule = makeSchedule({ id: 16 });
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO scan_history")) {
        return { rows: [{ id: 910 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });
    mockIncrementDailyCountCapped.mockRejectedValueOnce(
      new Error("connection terminated unexpectedly"),
    );

    const result = await processSchedule(schedule);

    expect(result.outcome).toBe("error");
    expect(mockExecuteScan).not.toHaveBeenCalled();
    expect(mockFinalizeScanFailure).not.toHaveBeenCalled();
  });

  it("has no row to fail when the failure happened before one was created", async () => {
    const schedule = makeSchedule({ id: 17 });
    mockCheckAccessRules.mockRejectedValueOnce(new Error("blocklist read"));

    const result = await processSchedule(schedule);

    expect(result.outcome).toBe("error");
    expect(mockFinalizeScanFailure).not.toHaveBeenCalled();
  });
});

describe("runInBatches (bounded concurrency)", () => {
  it("never runs more than batchSize items concurrently", async () => {
    let current = 0;
    let maxConcurrent = 0;
    const worker = async (item: number) => {
      current++;
      maxConcurrent = Math.max(maxConcurrent, current);
      await new Promise((resolve) => setTimeout(resolve, 5));
      current--;
      return item * 2;
    };

    const items = Array.from({ length: 11 }, (_, i) => i + 1);
    const results = await runInBatches(items, 3, worker);

    expect(maxConcurrent).toBeLessThanOrEqual(3);
    expect(results).toEqual(items.map((i) => i * 2));
  });

  it("processes every item exactly once even when batchSize does not evenly divide the item count", async () => {
    const seen: number[] = [];
    const worker = async (item: number) => {
      seen.push(item);
      return item;
    };
    const items = [1, 2, 3, 4, 5, 6, 7];
    await runInBatches(items, 3, worker);
    expect(seen.sort((a, b) => a - b)).toEqual(items);
  });

  it("treats a batchSize larger than the item count as running everything in one batch", async () => {
    let current = 0;
    let maxConcurrent = 0;
    const worker = async (item: number) => {
      current++;
      maxConcurrent = Math.max(maxConcurrent, current);
      await new Promise((resolve) => setTimeout(resolve, 1));
      current--;
      return item;
    };
    const items = [1, 2, 3];
    await runInBatches(items, 100, worker);
    expect(maxConcurrent).toBe(3);
  });

  it("clamps a zero or negative batchSize up to 1 instead of looping forever or dividing by zero", async () => {
    const seen: number[] = [];
    const worker = async (item: number) => {
      seen.push(item);
      return item;
    };
    await runInBatches([1, 2, 3], 0, worker);
    expect(seen).toEqual([1, 2, 3]);
  });

  it("returns an empty array for an empty item list without calling the worker", async () => {
    const worker = vi.fn(async (x: number) => x);
    const results = await runInBatches([], 5, worker);
    expect(results).toEqual([]);
    expect(worker).not.toHaveBeenCalled();
  });

  it("hands beforeBatch the not-yet-started items, and skips the first batch", async () => {
    const seen: number[][] = [];
    const worker = async (item: number) => item;
    await runInBatches([1, 2, 3, 4, 5], 2, worker, async (pending) => {
      seen.push([...pending]);
    });
    // The first batch's turn comes immediately after whatever the caller did
    // to set the batch up, so only batches two and three get the callback.
    expect(seen).toEqual([[3, 4, 5], [5]]);
  });

  it("runs beforeBatch before the batch it belongs to, not after", async () => {
    const order: string[] = [];
    await runInBatches(
      [1, 2],
      1,
      async (item) => {
        order.push(`work:${item}`);
        return item;
      },
      async (pending) => {
        order.push(`before:${pending.join(",")}`);
      },
    );
    expect(order).toEqual(["work:1", "before:2", "work:2"]);
  });
});

describe("runDueSchedules (end to end: claim + bounded-concurrency processing)", () => {
  // AUDIT-012#logic-07: FEATURE_SCHEDULED_SCANS used to gate only schedule
  // CREATION, so turning it off in /admin left every existing schedule
  // running. The kill switch has to stop the worker too.
  it("claims and runs nothing while FEATURE_SCHEDULED_SCANS is off", async () => {
    mockGetSetting.mockImplementation(async (key: string) =>
      key === "FEATURE_SCHEDULED_SCANS" ? false : 3,
    );
    mockClientQuery.mockImplementation(async () => ({ rows: [] }));

    const stats = await runDueSchedules();

    expect(stats).toEqual({
      processed: 0,
      scanned: 0,
      blocked: 0,
      planGated: 0,
      quotaGated: 0,
      concurrencyGated: 0,
      targetGated: 0,
      errors: 0,
    });
    // The claim transaction never even opened, so no due row was soft-locked
    // and pushed forward: flipping the switch back on resumes the normal
    // cadence rather than skipping an occurrence.
    expect(mockClientQuery).not.toHaveBeenCalled();
    expect(mockGetSetting).not.toHaveBeenCalledWith(
      "SCHEDULE_WORKER_CLAIM_LIMIT",
    );
  });

  it("reports an all-zero pass when nothing is due, without touching the concurrency setting", async () => {
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FOR UPDATE SKIP LOCKED")) return { rows: [] };
      return { rows: [] };
    });

    const stats = await runDueSchedules();

    expect(stats).toEqual({
      processed: 0,
      scanned: 0,
      blocked: 0,
      planGated: 0,
      quotaGated: 0,
      concurrencyGated: 0,
      targetGated: 0,
      errors: 0,
    });
    // SCHEDULE_WORKER_CLAIM_LIMIT is read unconditionally -- it bounds the
    // claim query itself, so there's no way to know anything is due without
    // it. SCHEDULE_WORKER_BATCH_CONCURRENCY only matters once there's work
    // to batch, so that one should still be skipped on the empty path.
    expect(mockGetSetting).toHaveBeenCalledWith("SCHEDULE_WORKER_CLAIM_LIMIT");
    expect(mockGetSetting).not.toHaveBeenCalledWith(
      "SCHEDULE_WORKER_BATCH_CONCURRENCY",
    );
  });

  it("never runs more concurrent scans than SCHEDULE_WORKER_BATCH_CONCURRENCY, even with a large due backlog", async () => {
    const DUE_COUNT = 9;
    const CONCURRENCY = 2;
    mockGetSetting.mockResolvedValue(CONCURRENCY);

    const claimed = Array.from({ length: DUE_COUNT }, (_, i) =>
      makeSchedule({ id: i + 1 }),
    );
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FOR UPDATE SKIP LOCKED")) return { rows: claimed };
      return { rows: [] };
    });

    let current = 0;
    let maxConcurrent = 0;
    mockValidateScanTarget.mockImplementation(async () => {
      current++;
      maxConcurrent = Math.max(maxConcurrent, current);
      await new Promise((resolve) => setTimeout(resolve, 5));
      current--;
      return { safe: true };
    });
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO scan_history")) {
        return { rows: [{ id: 1 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });

    const stats = await runDueSchedules();

    expect(maxConcurrent).toBeLessThanOrEqual(CONCURRENCY);
    expect(stats.processed).toBe(DUE_COUNT);
    expect(stats.scanned).toBe(DUE_COUNT);
    expect(mockExecuteScan).toHaveBeenCalledTimes(DUE_COUNT);
  });

  it("isolates failures: one schedule erroring, one blocked, and one scanned all resolve independently in the same pass", async () => {
    mockGetSetting.mockResolvedValue(5);
    const claimed = [
      makeSchedule({ id: 1, url: "https://good.example.com" }),
      makeSchedule({ id: 2, url: "https://bad-target.example.com" }),
      makeSchedule({ id: 3, url: "https://erroring.example.com" }),
    ];
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FOR UPDATE SKIP LOCKED")) return { rows: claimed };
      return { rows: [] };
    });

    mockValidateScanTarget.mockImplementation(async (url: string) => {
      if (url.includes("bad-target")) {
        return { safe: false, reason: "blocked host" };
      }
      return { safe: true };
    });

    mockPoolQuery.mockImplementation(
      async (sql: string, params?: unknown[]) => {
        if (sql.includes("INSERT INTO scan_history")) {
          const url = params?.[1] as string;
          if (url.includes("erroring")) {
            throw new Error("db exploded");
          }
          return { rows: [{ id: 1 }], rowCount: 1 };
        }
        if (sql.includes("SELECT email FROM users")) {
          return { rows: [{ email: "owner@example.com" }] };
        }
        return { rows: [], rowCount: 1 };
      },
    );

    const stats = await runDueSchedules();

    expect(stats).toEqual({
      processed: 3,
      scanned: 1,
      blocked: 1,
      planGated: 0,
      quotaGated: 0,
      concurrencyGated: 0,
      targetGated: 0,
      errors: 1,
    });
    // Only the safe, non-erroring schedule actually reached executeScan.
    expect(mockExecuteScan).toHaveBeenCalledTimes(1);
  });

  // The stats tally covered four of the five (now six) outcomes, so a pass in
  // which every due schedule was over quota logged "0 scanned, 0 disabled,
  // 0 deferred, 0 errored (of N due)" -- which reads as a broken worker, not
  // as N accounts at their cap. Every outcome now has a counter.
  it("counts a quota-gated, a capacity-gated and a target-gated schedule instead of dropping them from the tally", async () => {
    mockGetSetting.mockResolvedValue(5);
    const claimed = [
      makeSchedule({ id: 1, user_id: 1 }),
      makeSchedule({ id: 2, user_id: 2 }),
      makeSchedule({ id: 3, user_id: 3, url: "https://busy.test" }),
    ];
    mockCheckTargetScanLimit.mockImplementation(async (url: string) => ({
      allowed: !url.includes("busy.test"),
      retryAfterSeconds: 60,
      rootDomain: new URL(url).hostname,
    }));
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FOR UPDATE SKIP LOCKED")) return { rows: claimed };
      return { rows: [] };
    });
    mockCanMakeRequest.mockImplementation(async (userId: number) => ({
      allowed: userId !== 1,
      limit: 100,
    }));
    mockReserveConcurrentScanSlot.mockResolvedValue({
      ok: false as const,
      check: {
        allowed: false,
        current: 1,
        limit: 1,
        message: "at capacity",
      },
    });

    const stats = await runDueSchedules();

    expect(stats).toEqual({
      processed: 3,
      scanned: 0,
      blocked: 0,
      planGated: 0,
      quotaGated: 1,
      concurrencyGated: 1,
      targetGated: 1,
      errors: 0,
    });
    expect(mockExecuteScan).not.toHaveBeenCalled();
  });

  // The soft lock has to outlive the scan it covers. SCAN_TIMEOUT_SECONDS is
  // an admin setting that goes up to an hour and the lock was a hardcoded 15
  // minutes, so raising the scan budget past that gave the next polling tick a
  // row that looked due again while its scan was still running: a second
  // scan_history row for the same occurrence, and the owner's daily quota
  // charged twice.
  it("sizes the claim's soft lock from the live scan budget rather than a fixed 15 minutes", async () => {
    mockGetSetting.mockImplementation(async (key: string) => {
      if (key === "FEATURE_SCHEDULED_SCANS") return true;
      if (key === "SCAN_TIMEOUT_SECONDS") return 3600;
      return 5;
    });
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FOR UPDATE SKIP LOCKED")) {
        return { rows: [makeSchedule({ id: 1 })] };
      }
      return { rows: [] };
    });

    await runDueSchedules();

    const lockCall = mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes("make_interval(mins"),
    );
    expect(lockCall).toBeDefined();
    expect(lockCall![1][1]).toBe(120);
  });

  it("keeps the shipped floor when the configured scan budget is short", async () => {
    mockGetSetting.mockImplementation(async (key: string) => {
      if (key === "FEATURE_SCHEDULED_SCANS") return true;
      if (key === "SCAN_TIMEOUT_SECONDS") return 60;
      return 5;
    });
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FOR UPDATE SKIP LOCKED")) {
        return { rows: [makeSchedule({ id: 1 })] };
      }
      return { rows: [] };
    });

    await runDueSchedules();

    const lockCall = mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes("make_interval(mins"),
    );
    expect(lockCall![1][1]).toBe(CONFIG_SCHEDULE_WORKER_CLAIM_BUFFER_MINUTES);
  });

  // One claim can be 200 rows run 5 at a time, so the last row waits behind
  // roughly forty sequential scans. The lock was stamped once, at claim time,
  // and sized for a single scan, so it expired long before those rows' turn:
  // the next tick claimed them again while this pass still had them queued and
  // every one of them ran twice.
  it("renews the claim on the schedules still queued behind the running batch", async () => {
    mockGetSetting.mockImplementation(async (key: string) => {
      if (key === "FEATURE_SCHEDULED_SCANS") return true;
      if (key === "SCAN_TIMEOUT_SECONDS") return 300;
      return 2;
    });
    const claimed = [1, 2, 3, 4, 5].map((id) => makeSchedule({ id }));
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FOR UPDATE SKIP LOCKED")) return { rows: claimed };
      return { rows: [] };
    });
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO scan_history")) {
        return { rows: [{ id: 1 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });

    await runDueSchedules();

    const renewals = mockPoolQuery.mock.calls.filter(([sql]) =>
      String(sql).includes("make_interval(mins"),
    );
    // Concurrency 2 over 5 rows is three batches, and the first batch's lock
    // is the one claimDueSchedules just stamped, so two renewals.
    expect(renewals).toHaveLength(2);
    expect(renewals[0][1][0]).toEqual([3, 4, 5]);
    expect(renewals[1][1][0]).toEqual([5]);
    // Renewed with the same lock length the claim used, and only for rows the
    // owner has not since deactivated.
    expect(renewals[0][1][1]).toBe(CONFIG_SCHEDULE_WORKER_CLAIM_BUFFER_MINUTES);
    expect(String(renewals[0][0])).toContain("active = true");
  });

  it("finishes the pass when a claim renewal fails rather than abandoning the queued schedules", async () => {
    mockGetSetting.mockImplementation(async (key: string) => {
      if (key === "FEATURE_SCHEDULED_SCANS") return true;
      if (key === "SCAN_TIMEOUT_SECONDS") return 300;
      return 2;
    });
    const claimed = [1, 2, 3].map((id) => makeSchedule({ id }));
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FOR UPDATE SKIP LOCKED")) return { rows: claimed };
      return { rows: [] };
    });
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("make_interval(mins")) {
        throw new Error("connection terminated unexpectedly");
      }
      if (sql.includes("INSERT INTO scan_history")) {
        return { rows: [{ id: 1 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });

    const stats = await runDueSchedules();

    // Losing a lease risks a duplicate run; refusing to scan the rest of the
    // batch guarantees a missed one.
    expect(stats.processed).toBe(3);
    expect(stats.scanned).toBe(3);
  });
});

/** The outcome writes the worker made, decoded from their parameters. */
function outcomeWrites() {
  return mockOutcomeWrite.mock.calls.map(([sql, params]) => ({
    sql: String(sql),
    id: params[0] as number,
    nextRunAt: new Date(params[1] as string),
    outcome: params[2] as string,
    reason: params[3] as string | null,
    failures: params[4] as string,
    skips: params[5] as string,
    ranScan: params[6] as boolean,
  }));
}

/** The next_run_at the worker last wrote, whichever statement wrote it. */
function writtenNextRunAt(): Date | undefined {
  const write = outcomeWrites().at(-1);
  if (write) return write.nextRunAt;
  const legacy = mockPoolQuery.mock.calls
    .filter(([sql]) => /SET next_run_at = \$1/.test(String(sql)))
    .at(-1);
  return legacy ? new Date(legacy[1][0] as string) : undefined;
}

function deactivations() {
  return mockPoolQuery.mock.calls.filter(([sql]) =>
    String(sql).includes("SET active = false"),
  );
}

/**
 * A plan that watches `allowed` sites, with `ahead` active schedules of the
 * same owner ahead of the one being run (the worker's COUNT query).
 */
function planWatching(allowed: number, ahead: number, minIntervalHours = 24) {
  mockGetUserPlanLimits.mockResolvedValue({
    scheduledScans: allowed,
    scheduleMinIntervalHours: minIntervalHours,
  });
  mockPoolQuery.mockImplementation(async (sql: string) =>
    String(sql).includes("AS ahead")
      ? { rows: [{ ahead }], rowCount: 1 }
      : { rows: [{ id: 1 }], rowCount: 1 },
  );
}

function completedRow(overrides: Record<string, unknown> = {}) {
  return {
    rows: [
      {
        summary: JSON.stringify({ total: 0 }),
        duration: 900,
        status: "completed",
        error_message: null,
        failure_kind: null,
        page_unreachable: null,
        ...overrides,
      },
    ],
  };
}

describe("schedulePeriodicScheduledScans (bug-scan-12: no overlapping passes)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not start a pass while the previous one is still running", async () => {
    vi.useFakeTimers();
    const releases: Array<() => void> = [];
    mockExecuteScan.mockImplementation(
      () => new Promise<void>((resolve) => releases.push(resolve)),
    );
    mockGetSetting.mockImplementation(async (key: string) => {
      if (key === "FEATURE_SCHEDULED_SCANS") return true;
      if (key === "SCAN_TIMEOUT_SECONDS") return 300;
      return 5;
    });
    mockClientQuery.mockImplementation(async (sql: string) =>
      sql.includes("FOR UPDATE SKIP LOCKED")
        ? { rows: [makeSchedule({ id: 600 })] }
        : { rows: [] },
    );

    const timer = schedulePeriodicScheduledScans(1000);
    try {
      // Three intervals with the first pass's scan still hanging.
      await vi.advanceTimersByTimeAsync(3500);
      const claims = mockClientQuery.mock.calls.filter(([sql]) =>
        String(sql).includes("FOR UPDATE SKIP LOCKED"),
      );
      expect(claims).toHaveLength(1);
    } finally {
      for (const release of releases) release();
      await vi.advanceTimersByTimeAsync(0);
      clearInterval(timer);
    }
  });
});

describe("rescheduling (bug-scan-11, bug-scan-16)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("retries a capacity-gated run within minutes instead of skipping its whole cadence", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-12T10:00:00.000Z"));
    mockReserveConcurrentScanSlot.mockResolvedValue({
      ok: false as const,
      check: { allowed: false, current: 2, limit: 2, message: "at capacity" },
    });

    const result = await processSchedule(
      makeSchedule({ id: 610, frequency: "daily", preferred_hour_utc: 12 }),
    );

    expect(result.outcome).toBe("concurrency_gated");
    const next = writtenNextRunAt()!;
    const minutesOut = (next.getTime() - Date.now()) / 60_000;
    expect(minutesOut).toBeGreaterThan(0);
    expect(minutesOut).toBeLessThanOrEqual(5);
    // A retry is not a skipped occurrence yet, so no email.
    expect(mockSendNotificationEmail).not.toHaveBeenCalled();
  });

  it("stops retrying after a bounded number of attempts and skips to the next slot", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-12T10:00:00.000Z"));
    mockReserveConcurrentScanSlot.mockResolvedValue({
      ok: false as const,
      check: { allowed: false, current: 2, limit: 2, message: "at capacity" },
    });
    const schedule = makeSchedule({
      id: 611,
      frequency: "daily",
      preferred_hour_utc: 12,
    });

    const nexts: number[] = [];
    for (let i = 0; i < 10; i++) {
      await processSchedule(schedule);
      nexts.push(writtenNextRunAt()!.getTime() - Date.now());
    }

    const retries = nexts.filter((ms) => ms <= 5 * 60_000);
    expect(retries.length).toBeGreaterThan(0);
    expect(retries.length).toBeLessThan(10);
    // The attempt that gives up is a skipped occurrence: recorded and emailed.
    const final = outcomeWrites().find((w) => w.skips === "increment");
    expect(final?.outcome).toBe("concurrency_gated");
    expect(mockScheduledScanFailedEmail).toHaveBeenCalledTimes(1);
  });

  it("tries again within minutes when our own database stopped a run before it began", async () => {
    mockGetUserPlanLimits.mockRejectedValueOnce(new Error("connection lost"));

    const result = await processSchedule(
      makeSchedule({ id: 613, frequency: "daily" }),
    );

    expect(result.outcome).toBe("error");
    expect(writtenNextRunAt()!.getTime() - Date.now()).toBeLessThanOrEqual(
      5 * 60_000,
    );
  });

  it("does not repeat a run that already started, since it was charged", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-12T13:30:00.000Z"));
    mockExecuteScan.mockRejectedValueOnce(new Error("engine fell over"));

    await processSchedule(
      makeSchedule({ id: 614, frequency: "daily", preferred_hour_utc: 12 }),
    );

    expect(writtenNextRunAt()!.getTime() - Date.now()).toBeGreaterThan(
      60 * 60_000,
    );
  });

  it("waits for a full target limit to empty instead of losing the day", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-12T13:30:00.000Z"));
    mockCheckTargetScanLimit.mockResolvedValue({
      allowed: false,
      retryAfterSeconds: 900,
      rootDomain: "example.com",
    });

    await processSchedule(
      makeSchedule({ id: 615, frequency: "daily", preferred_hour_utc: 12 }),
    );

    expect(writtenNextRunAt()!.getTime() - Date.now()).toBe(900_000);
    expect(mockSendNotificationEmail).not.toHaveBeenCalled();
  });

  it("schedules an hourly run that finished 70 minutes late after the time it finished", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-12T10:05:00.000Z"));
    mockExecuteScan.mockImplementation(async () => {
      vi.setSystemTime(new Date("2026-08-12T11:15:00.000Z"));
    });

    await processSchedule(makeSchedule({ id: 612, frequency: "hourly" }));

    expect(writtenNextRunAt()!.getTime()).toBeGreaterThan(Date.now());
  });
});

describe("failure handling (bug-messaging-2, bug-scan-14, bug-messaging-13)", () => {
  it("treats a name that does not resolve as a failed run, not as an unsafe target", async () => {
    mockValidateScanTarget.mockResolvedValue({
      safe: false,
      code: "unreachable",
      reason: "DNS resolution failed: cannot verify target is safe to scan.",
    });

    // A name can fail to resolve for a second, so the run is tried again
    // within minutes first, and nobody is told the site is down over that.
    const schedule = makeSchedule({ id: 620, frequency: "weekly" });
    let result = await processSchedule(schedule);
    const [retry] = outcomeWrites();
    expect(retry).toMatchObject({ outcome: "failed", failures: "keep" });
    expect(retry.nextRunAt.getTime() - Date.now()).toBeLessThanOrEqual(
      5 * 60_000,
    );
    expect(mockScheduledScanFailedEmail).not.toHaveBeenCalled();
    for (let i = 0; i < 5; i++) result = await processSchedule(schedule);

    expect(result.outcome).toBe("unreachable");
    expect(deactivations()).toHaveLength(0);
    expect(mockExecuteScan).not.toHaveBeenCalled();
    const write = outcomeWrites().at(-1)!;
    expect(write).toMatchObject({
      id: 620,
      outcome: "failed",
      failures: "increment",
    });
    expect(write.nextRunAt.getTime()).toBeGreaterThan(Date.now());
    expect(mockScheduledScanFailedEmail).toHaveBeenCalledTimes(1);
    expect(mockScheduleDisabledEmail).not.toHaveBeenCalled();
    expect(mockEmitAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "schedule.run_failed",
        metadata: expect.objectContaining({
          failureKind: "target_unreachable",
        }),
      }),
    );
  });

  it("still deactivates a target that is blocked outright", async () => {
    mockValidateScanTarget.mockResolvedValue({
      safe: false,
      code: "blocked",
      reason: "Private IP address blocked",
    });

    const result = await processSchedule(makeSchedule({ id: 621 }));

    expect(result.outcome).toBe("blocked");
    const [deactivate] = deactivations();
    expect(String(deactivate[0])).toContain("last_outcome = 'blocked'");
    expect(deactivate[1]).toEqual([621, "Private IP address blocked"]);
  });

  it.each(["cancelled", "admin_cancelled"])(
    "leaves the failure streak alone and sends nothing for a %s run",
    async (kind) => {
      mockPoolQuery.mockImplementation(async (sql: string) => {
        if (sql.includes("INSERT INTO scan_history"))
          return { rows: [{ id: 700 }], rowCount: 1 };
        if (sql.includes("SELECT summary, duration, status")) {
          return completedRow({
            status: "failed",
            failure_kind: kind,
            error_message: "Scan cancelled",
          });
        }
        return { rows: [], rowCount: 1 };
      });

      await processSchedule(makeSchedule({ id: 622 }));

      expect(mockScheduledScanFailedEmail).not.toHaveBeenCalled();
      expect(mockScheduledScanCompleteEmail).not.toHaveBeenCalled();
      const [write] = outcomeWrites();
      expect(write.failures).toBe("keep");
      expect(write.ranScan).toBe(true);
    },
  );

  it("records that a run which worked left its port scan out", async () => {
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO scan_history"))
        return { rows: [{ id: 702 }], rowCount: 1 };
      if (sql.includes("SELECT summary, duration, status"))
        return completedRow({ port_scan_skipped: true });
      return { rows: [], rowCount: 1 };
    });

    mockIsUrlOwnedByUser.mockResolvedValueOnce(true);
    await processSchedule(makeSchedule({ id: 624, port_scan: true }));

    expect(outcomeWrites()[0]).toMatchObject({
      outcome: "scanned",
      failures: "reset",
      reason: expect.stringMatching(/^The port scan did not run\./),
    });
  });

  it("clears the failure streak before the success email, so a mail error cannot leave it stuck", async () => {
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO scan_history"))
        return { rows: [{ id: 701 }], rowCount: 1 };
      if (sql.includes("SELECT summary, duration, status"))
        return completedRow();
      return { rows: [], rowCount: 1 };
    });
    const order: string[] = [];
    mockOutcomeWrite.mockImplementation(async () => {
      order.push("record");
      return { rows: [{ consecutive_failures: 0, skipped_streak: 0 }] };
    });
    mockSendNotificationEmail.mockImplementation(async () => {
      order.push("email");
      throw new Error("SMTP down");
    });

    const result = await processSchedule(makeSchedule({ id: 623 }));

    expect(result.outcome).toBe("scanned");
    expect(order).toEqual(["record", "email"]);
    expect(outcomeWrites()[0]).toMatchObject({
      outcome: "scanned",
      failures: "reset",
      skips: "reset",
      ranScan: true,
    });
  });
});

describe("recorded outcomes and skip emails (ux-flows-5, bug-messaging-16)", () => {
  it("records a plan-gated run and emails its owner on the first skip", async () => {
    planWatching(1, 1);

    await processSchedule(makeSchedule({ id: 630 }));

    const [write] = outcomeWrites();
    expect(write).toMatchObject({
      outcome: "plan_gated",
      skips: "increment",
      ranScan: false,
    });
    expect(write.reason).toMatch(/up to 1 sites/);
    expect(mockScheduledScanFailedEmail).toHaveBeenCalledTimes(1);
    expect(mockSendNotificationEmail).toHaveBeenCalledWith(
      expect.objectContaining({ type: "schedules" }),
    );
  });

  it("stays quiet on the second skip in a row", async () => {
    planWatching(1, 1);
    mockOutcomeWrite.mockResolvedValue({
      rows: [{ consecutive_failures: 0, skipped_streak: 2 }],
    });

    await processSchedule(makeSchedule({ id: 631 }));

    expect(mockSendNotificationEmail).not.toHaveBeenCalled();
  });

  it("records a quota-gated and a target-gated run with their reasons", async () => {
    mockCanMakeRequest.mockResolvedValueOnce({ allowed: false, limit: 5 });
    await processSchedule(makeSchedule({ id: 632 }));
    mockCheckTargetScanLimit.mockResolvedValueOnce({
      allowed: false,
      retryAfterSeconds: 60,
      rootDomain: "example.com",
    });
    await processSchedule(makeSchedule({ id: 633 }));

    const writes = outcomeWrites();
    expect(writes.map((w) => w.outcome)).toEqual([
      "quota_gated",
      "target_gated",
    ]);
    expect(writes[1].reason).toMatch(/example\.com/);
  });

  it("records a completed run as scanned and stamps last_run_at", async () => {
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO scan_history"))
        return { rows: [{ id: 702 }], rowCount: 1 };
      if (sql.includes("SELECT summary, duration, status"))
        return completedRow();
      return { rows: [], rowCount: 1 };
    });

    await processSchedule(makeSchedule({ id: 634 }));

    expect(outcomeWrites()).toEqual([
      expect.objectContaining({
        id: 634,
        outcome: "scanned",
        reason: null,
        ranScan: true,
      }),
    ]);
  });
});

describe("owner checks (bug-messaging-9, sec-authz-3, bug-messaging-3)", () => {
  it("claims only schedules whose owner is not disabled", async () => {
    mockClientQuery.mockResolvedValue({ rows: [] });

    await claimDueSchedules();

    const claim = mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes("FOR UPDATE SKIP LOCKED"),
    );
    expect(String(claim![0])).toMatch(/disabled_at IS NULL/);
  });

  it("does not scan for an owner disabled between the claim and the run", async () => {
    mockOwnerQuery.mockResolvedValue({ rows: [] });

    const result = await processSchedule(makeSchedule({ id: 640 }));

    expect(result.outcome).toBe("owner_disabled");
    expect(mockValidateScanTarget).not.toHaveBeenCalled();
    expect(mockReserveConcurrentScanSlot).not.toHaveBeenCalled();
    expect(mockExecuteScan).not.toHaveBeenCalled();
    expect(mockSendNotificationEmail).not.toHaveBeenCalled();
  });

  it("shares the run with the schedule's team only while the owner is still on it", async () => {
    mockOwnerQuery.mockResolvedValue({
      rows: [{ email: "owner@example.com", in_team: false }],
    });
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO scan_history"))
        return { rows: [{ id: 703 }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    });

    await processSchedule(makeSchedule({ id: 641, team_id: 8 }));

    const insert = mockPoolQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    );
    expect(insert![1].at(-1)).toBeNull();
    const ownerCall = mockOwnerQuery.mock.calls[0];
    expect(String(ownerCall[0])).toMatch(/team_members/);
    expect(ownerCall[1]).toEqual([42, 8]);
  });

  it("reads the owner's address only when it is verified", async () => {
    await processSchedule(makeSchedule({ id: 642 }));

    expect(String(mockOwnerQuery.mock.calls[0][0])).toMatch(
      /email_verified_at IS NOT NULL/,
    );
  });

  it("sends nothing when the owner has no verified address", async () => {
    mockOwnerQuery.mockResolvedValue({
      rows: [{ email: null, in_team: true }],
    });
    planWatching(1, 1);

    await processSchedule(makeSchedule({ id: 643 }));

    expect(mockSendNotificationEmail).not.toHaveBeenCalled();
  });
});

describe("quota charge and scan settings (sec-money-10, ux-flows-1, ux-flows-10)", () => {
  it("charges the daily quota inside the slot reservation", async () => {
    const order: string[] = [];
    mockReserveConcurrentScanSlot.mockImplementation(
      async (
        _userId: number,
        insertRow: (client: { query: typeof mockPoolQuery }) => Promise<number>,
      ) => {
        const scanId = await insertRow({ query: mockPoolQuery });
        order.push("committed");
        return { ok: true as const, scanId };
      },
    );
    mockIncrementDailyCountCapped.mockImplementation(async () => {
      order.push("charge");
      return { recorded: true, count: 1 };
    });

    await processSchedule(makeSchedule({ id: 650 }));

    expect(order).toEqual(["charge", "committed"]);
  });

  it("closes the row and runs nothing when the capped charge is refused", async () => {
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO scan_history"))
        return { rows: [{ id: 704 }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    });
    mockIncrementDailyCountCapped.mockResolvedValue({
      recorded: false,
      count: 100,
    });

    const result = await processSchedule(makeSchedule({ id: 651 }));

    expect(result.outcome).toBe("quota_gated");
    expect(mockExecuteScan).not.toHaveBeenCalled();
    expect(mockFinalizeScanFailure).toHaveBeenCalledWith(
      704,
      expect.any(String),
      "quota_refused",
    );
    expect(outcomeWrites()[0].outcome).toBe("quota_gated");
  });

  it("runs a deep schedule through the crawl executor with the plan's page cap", async () => {
    mockGetUserPlanLimits.mockResolvedValue({ crawlPages: 25 });
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO scan_history"))
        return { rows: [{ id: 705 }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    });

    const result = await processSchedule(
      makeSchedule({ id: 652, mode: "deep", is_public: false }),
    );

    expect(result.outcome).toBe("scanned");
    expect(mockExecuteScan).not.toHaveBeenCalled();
    expect(mockExecuteCrawlScan).toHaveBeenCalledWith(
      expect.objectContaining({
        scanId: 705,
        normalizedMainUrl: "https://example.com",
        mainOrigin: "https://example.com",
        crawlPageLimit: 25,
        isPublic: false,
        authedUserId: 42,
        // The worker sends its own schedule email; without this every deep
        // run also mailed the manual "scan complete" one.
        silenceRoutineEmail: true,
      }),
    );
    // The crawl charges each page it scans, so nothing is charged up front.
    expect(mockIncrementDailyCountCapped).not.toHaveBeenCalled();
  });

  it("inserts is_public false for a private schedule", async () => {
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO scan_history"))
        return { rows: [{ id: 706 }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    });

    await processSchedule(makeSchedule({ id: 653, is_public: false }));

    const insert = mockPoolQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    );
    expect(insert![1].at(-2)).toBe(false);
  });

  it("passes the stored scanners, port scan and screenshot to the scan", async () => {
    mockIsUrlOwnedByUser.mockResolvedValue(true);

    await processSchedule(
      makeSchedule({
        id: 654,
        scanners: ["headers", "ssl"],
        port_scan: true,
        capture_screenshot: true,
      }),
    );

    expect(mockExecuteScan).toHaveBeenCalledWith(
      expect.objectContaining({
        selectedScanners: ["headers", "ssl"],
        portScan: true,
        captureScreenshot: true,
      }),
    );
  });

  it("proves the server again on every run, and never reuses an earlier run's proof", async () => {
    // Zone ownership holds throughout. What changes between the runs is where
    // the name points: the first run's server served the token, the second
    // run's does not. A proof kept from the first run would aim the probes at
    // whatever the name resolves to now.
    mockIsUrlOwnedByUser.mockResolvedValue(true);
    const firstProof = { host: "example.com", ip: "93.184.216.34" };
    mockProveUrlTarget
      .mockResolvedValueOnce({ ok: true, target: firstProof })
      .mockResolvedValueOnce(NOT_PROVEN);
    const schedule = () =>
      makeSchedule({ id: 656, scanners: ["active-probes"] });

    const first = await processSchedule(schedule());
    expect(first.outcome).toBe("scanned");
    expect(mockExecuteScan).toHaveBeenLastCalledWith(
      expect.objectContaining({ provenTarget: firstProof }),
    );

    mockExecuteScan.mockClear();
    const second = await processSchedule(schedule());

    expect(mockProveUrlTarget).toHaveBeenCalledTimes(2);
    expect(second.outcome).toBe("target_gated");
    expect(second.detail).toBe(NOT_PROVEN.reason);
    expect(mockExecuteScan).not.toHaveBeenCalled();
    // A server that did not answer may be briefly down: skipped, not switched off.
    expect(deactivations()).toHaveLength(0);
  });

  it("does not port scan a domain the owner no longer has verified", async () => {
    mockIsUrlOwnedByUser.mockResolvedValue(false);

    const result = await processSchedule(
      makeSchedule({ id: 655, port_scan: true }),
    );

    expect(result.outcome).toBe("blocked");
    expect(mockExecuteScan).not.toHaveBeenCalled();
    expect(mockReserveConcurrentScanSlot).not.toHaveBeenCalled();
  });

  it("deactivates a schedule that runs active probes on a domain the owner no longer has verified", async () => {
    mockIsUrlOwnedByUser.mockResolvedValue(false);

    const result = await processSchedule(
      makeSchedule({ id: 656, scanners: ["active-probes"] }),
    );

    expect(result.outcome).toBe("blocked");
    expect(mockExecuteScan).not.toHaveBeenCalled();
    expect(mockExecuteCrawlScan).not.toHaveBeenCalled();
    expect(deactivations()).toHaveLength(1);
    expect(deactivations()[0][1][0]).toBe(656);
  });
});

describe("logging (code-health-4)", () => {
  it("logs a failed run with the error itself, so the stack survives", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const boom = new Error("scan blew up");
    mockExecuteScan.mockRejectedValueOnce(boom);

    await processSchedule(makeSchedule({ id: 660 }));

    expect(spy.mock.calls.some((args) => args.includes(boom))).toBe(true);
    spy.mockRestore();
  });
});

describe("pass tally", () => {
  it("counts an unreachable target with the runs and a disabled owner with the blocked, never as errors", async () => {
    mockGetSetting.mockResolvedValue(5);
    mockClientQuery.mockImplementation(async (sql: string) =>
      sql.includes("FOR UPDATE SKIP LOCKED")
        ? {
            rows: [
              makeSchedule({ id: 670, url: "https://down.example.com" }),
              makeSchedule({ id: 671, user_id: 7 }),
            ],
          }
        : { rows: [] },
    );
    mockValidateScanTarget.mockResolvedValue({
      safe: false,
      code: "unreachable",
      reason: "DNS resolution failed: cannot verify target is safe to scan.",
    });
    mockOwnerQuery.mockImplementation(
      async (_sql: string, params: unknown[]) =>
        params[0] === 7
          ? { rows: [] }
          : { rows: [{ email: "owner@example.com", in_team: true }] },
    );

    const stats = await runDueSchedules();

    expect(stats).toMatchObject({
      processed: 2,
      scanned: 1,
      blocked: 1,
      errors: 0,
    });
  });
});
