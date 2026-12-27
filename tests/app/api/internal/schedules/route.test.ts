/**
 * Route-level tests for /api/v3/schedules: GET (list the session user's
 * recurring scan schedules), POST (create one -- SSRF-checked via
 * validateScanTarget, plan-limit checked, and now also frequency-tier
 * gated for hourly/6hourly before it is ever persisted), and DELETE
 * (remove one, scoped to the owner).
 *
 * POST now writes the row in two statements: an INSERT (to obtain the
 * DB-assigned id, which lib/scanner/schedule-timing.ts's computeNextRunAt
 * needs for its per-schedule jitter) followed by an UPDATE that stamps the
 * real next_run_at. The database, outbound email, and the SSRF target
 * check are mocked at the network/database boundary; getClientIp is mocked
 * directly at its module (same pattern as
 * tests/app/api/v3/teams/members/route.test.ts) rather than mocking
 * next/headers underneath it.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => {
  const query = (...args: unknown[]) => mockQuery(...args);
  // POST's INSERT runs in a transaction under a per-owner lock. The bracketing
  // statements answer nothing, so mockQuery sees the same sequence as before.
  const txControl = /^(BEGIN|COMMIT|ROLLBACK|SELECT pg_advisory_xact_lock)/;
  return {
    default: {
      query,
      connect: async () => ({
        query: (sql: string, ...rest: unknown[]) =>
          txControl.test(sql)
            ? Promise.resolve({ rows: [] })
            : query(sql, ...rest),
        release: () => {},
      }),
    },
  };
});

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

const mockSendNotificationEmail = vi.fn();
vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: (...args: unknown[]) =>
    mockSendNotificationEmail(...args),
}));

const mockValidateScanTarget = vi.fn();
vi.mock("@/lib/scanner/safe-fetch", () => ({
  validateScanTarget: (...args: unknown[]) => mockValidateScanTarget(...args),
}));

vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: vi.fn(async () => "127.0.0.1"),
}));

// getUserPlanLimits / userMeetsScheduleFrequency (lib/billing/plan-limits.ts)
// are real: only their DB/setting touch points are mocked. Default plan is
// team (scheduledScans: 30, a frequency floor of every 6 hours).
const mockGetSetting = vi.fn();
const mockGetFeatureScheduledScans = vi.fn();
// Which side of BILLING_PLAN_CHANGES_EFFECTIVE_DATE the run is on. Past by
// default, so the plans' own limits apply (weekly on Free, daily on Pro, every
// 6 hours on Team, hourly on Business); before it, the pre-4.0 floor does.
let planChangesDate = "2026-01-01";
// getSettings resolves from the real registry defaults rather than
// hand-copied numbers, so these tests can't silently drift from what the
// registry actually ships.
async function resolveFromRegistry(keys: string[]) {
  const { SETTINGS_REGISTRY } = await import("@/lib/config/registry");
  return Object.fromEntries(
    keys.map((k) => [
      k,
      SETTINGS_REGISTRY[k as keyof typeof SETTINGS_REGISTRY].default,
    ]),
  );
}
vi.mock("@/lib/config/runtime-config", () => ({
  // BILLING_ENABLED (read inside getUserPlanLimits and
  // userMeetsScheduleFrequency) and FEATURE_SCHEDULED_SCANS (the route's
  // own deployment-wide kill switch) go through controllable mocks; the
  // route's own direct getSetting call (MAX_URL_LENGTH) resolves from the
  // real registry default like getSettings does, so it can't silently
  // drift from what the registry ships -- and so it doesn't collapse to
  // the mock's generic `true`.
  getSetting: async (key: string) => {
    if (key === "BILLING_ENABLED") return mockGetSetting();
    if (key === "FEATURE_SCHEDULED_SCANS")
      return mockGetFeatureScheduledScans();
    if (key === "BILLING_PLAN_CHANGES_EFFECTIVE_DATE") return planChangesDate;
    const [resolved] = Object.values(await resolveFromRegistry([key]));
    return resolved;
  },
  getSettings: (keys: string[]) => resolveFromRegistry(keys),
}));

const mockIsUrlOwnedByUser = vi.fn();
vi.mock("@/lib/domains/scope", () => ({
  isUrlOwnedByUser: (...args: unknown[]) => mockIsUrlOwnedByUser(...args),
}));

const mockGetUserPlan = vi.fn();
vi.mock("@/lib/rate-limiting/daily-limits", () => ({
  getUserPlan: (...args: unknown[]) => mockGetUserPlan(...args),
}));

const mockScheduleCreatedEmail = vi.fn((..._args: unknown[]) => ({
  subject: "Scheduled Scan Created",
  text: "text",
  html: "<p>html</p>",
}));
const mockScheduleDeletedEmail = vi.fn((..._args: unknown[]) => ({
  subject: "Scheduled Scan Deleted",
  text: "text",
  html: "<p>html</p>",
}));
// The recipient's saved language, mocked at the lookup so it neither
// consumes a queued query nor hides which language reached the builder.
const mockResolveLocale = vi.hoisted(() => vi.fn(async (_r: unknown) => "de"));
vi.mock("@/lib/i18n/recipient-locale", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/i18n/recipient-locale")>()),
  resolveRecipientLocale: mockResolveLocale,
}));

vi.mock("@/lib/email/email", () => ({
  scheduleCreatedEmail: (...args: unknown[]) =>
    mockScheduleCreatedEmail(...args),
  scheduleDeletedEmail: (...args: unknown[]) =>
    mockScheduleDeletedEmail(...args),
}));

const { GET, POST, PATCH, DELETE } =
  await import("@/app/api/internal/schedules/route");

function jsonRequest(
  url: string,
  method: string,
  body?: unknown,
  headers: Record<string, string> = {},
): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { "content-type": "application/json", ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

/** Queue the two writes POST issues after the plan-limit count query: the
 *  INSERT (RETURNING id) and the follow-up UPDATE that stamps the real
 *  next_run_at (RETURNING the full row). */
function queueInsertAndUpdate(
  insertedId: number,
  updatedRow: Record<string, unknown>,
) {
  mockQuery.mockResolvedValueOnce({ rows: [{ id: insertedId }] }); // INSERT
  mockQuery.mockResolvedValueOnce({ rows: [updatedRow] }); // UPDATE
}

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({ userId: 42, email: "user@example.com" });
  mockSendNotificationEmail.mockReset();
  mockSendNotificationEmail.mockResolvedValue(undefined);
  mockValidateScanTarget.mockReset();
  mockValidateScanTarget.mockResolvedValue({ safe: true });
  mockScheduleCreatedEmail.mockClear();
  mockScheduleDeletedEmail.mockClear();
  planChangesDate = "2026-01-01";
  mockGetSetting.mockReset();
  mockGetSetting.mockResolvedValue(true);
  mockGetFeatureScheduledScans.mockReset();
  mockGetFeatureScheduledScans.mockResolvedValue(true);
  mockGetUserPlan.mockReset();
  mockGetUserPlan.mockResolvedValue("team");
  mockIsUrlOwnedByUser.mockReset();
  mockIsUrlOwnedByUser.mockResolvedValue(false);
});

describe("GET /api/v3/schedules", () => {
  it("requires authentication", async () => {
    mockGetSession.mockResolvedValue(null);

    const res = await GET();

    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("scopes the list to the session user's own schedules plus any team-shared ones, and selects the time-of-day columns", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 1, url: "https://example.com" }],
    });

    const res = await GET();
    const json = await res.json();

    expect(res.status).toBe(200);
    // Named-key envelope, not the bare array this used to return: a bare
    // array can never gain a sibling field (a count, a truncation flag)
    // without breaking every caller. AUDIT-013#dup-08.
    expect(json).toEqual({
      schedules: [{ id: 1, url: "https://example.com" }],
    });
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("FROM scheduled_scans");
    expect(sql).toContain("user_id = $1");
    expect(sql).toContain(
      "team_id IN (SELECT team_id FROM team_members WHERE user_id = $1)",
    );
    expect(sql).toContain("preferred_hour_utc");
    expect(sql).toContain("preferred_day_of_week");
    expect(sql).toContain("preferred_day_of_month");
    expect(params).toEqual([42]);
  });

  it("selects user_id so a caller can tell their own schedule from a teammate's", async () => {
    // The list deliberately mixes both, and PATCH refuses a team change from
    // anyone but the owner. Without this column the profile UI cannot decide
    // who gets the team picker, which is how team sharing stayed curl-only.
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await GET();

    const [sql] = mockQuery.mock.calls[0];
    expect(sql).toContain("user_id, team_id");
  });

  it("adds the caller's own latest completed grade for each schedule's URL", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await GET();

    const [sql] = mockQuery.mock.calls[0];
    expect(sql).toContain("last_grade");
    expect(sql).toContain("h.user_id = $1");
    expect(sql).toContain("h.crawl_parent_id IS NULL");
    expect(sql).toContain("regexp_replace(s.url,");
  });
});

describe("POST /api/v3/schedules", () => {
  function postRequest(body: unknown, headers: Record<string, string> = {}) {
    return jsonRequest(
      "http://localhost/api/v3/schedules",
      "POST",
      body,
      headers,
    );
  }

  it("requires authentication", async () => {
    mockGetSession.mockResolvedValue(null);

    const res = await POST(postRequest({ url: "https://example.com" }));

    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  /**
   * Settings-wiring regression: FEATURE_SCHEDULED_SCANS is a registry-backed
   * deployment-wide kill switch. It used to resolve into a dead
   * FEATURES.SCHEDULED_SCANS object nothing ever read, so an admin
   * disabling scheduled scans in /admin had zero effect. This proves the
   * live (mocked) value actually gates schedule creation.
   */
  it("rejects schedule creation when FEATURE_SCHEDULED_SCANS is disabled", async () => {
    mockGetFeatureScheduledScans.mockResolvedValue(false);

    const res = await POST(postRequest({ url: "https://example.com" }));
    const json = await res.json();

    expect(res.status).toBe(403);
    expect(json.error).toMatch(/disabled/i);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a missing url", async () => {
    const res = await POST(postRequest({}));
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockValidateScanTarget).not.toHaveBeenCalled();
  });

  it("rejects a url longer than the max schedule url length", async () => {
    for (const longUrl of [
      "https://example.com/" + "a".repeat(2048),
      "example.com/" + "a".repeat(5000),
    ]) {
      const res = await POST(postRequest({ url: longUrl }));
      expect(res.status).toBe(400);
      expect((await res.json()).error).toContain("maximum length");
    }
    expect(mockValidateScanTarget).not.toHaveBeenCalled();
  });

  it.each(["not-a-url", "javascript:alert(1)//a.b", "user@example.com"])(
    "does not read %s as a site",
    async (url) => {
      mockValidateScanTarget.mockResolvedValue({ safe: false });
      const res = await POST(postRequest({ url }));
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ reason: "url" });
      expect(mockQuery).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["example.com", "https://example.com"],
    [" example.com:8443/a?b=c ", "https://example.com:8443/a?b=c"],
    ["http://example.com", "http://example.com"],
  ])("reads %s as %s", async (typed, url) => {
    mockValidateScanTarget.mockResolvedValue({ safe: false });
    await POST(postRequest({ url: typed }));
    expect(mockValidateScanTarget).toHaveBeenCalledWith(url);
  });

  it("rejects a malformed url before ever calling validateScanTarget", async () => {
    const res = await POST(postRequest({ url: "not-a-url" }));

    expect(res.status).toBe(400);
    expect(mockValidateScanTarget).not.toHaveBeenCalled();
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects and never persists a target that validateScanTarget flags unsafe (SSRF guard)", async () => {
    mockValidateScanTarget.mockResolvedValueOnce({
      safe: false,
      reason: "Private IP address blocked",
    });

    const res = await POST(postRequest({ url: "http://169.254.169.254/" }));
    const json = await res.json();

    expect(res.status).toBe(400);
    expect(json.error).toBe("Private IP address blocked");
    // No count check, no insert: the unsafe target never reaches the DB.
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects creation once the caller is at their plan's scheduled-scan cap", async () => {
    mockGetUserPlan.mockResolvedValue("pro"); // scheduledScans: 10
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 10 }] });

    const res = await POST(postRequest({ url: "https://example.com" }));
    const json = await res.json();

    expect(res.status).toBe(400);
    expect(json.error).toContain("up to 10 Scheduled scans");
    // Only the count query ran; no INSERT.
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("rejects creation once a free-plan caller is at their (now real, non-zero) scheduled-scan cap", async () => {
    // Free used to have zero scheduled-scan access at all; it now gets a
    // real, if modest, allowance (scheduledScans: 2) like every other
    // limit free is eligible for -- this exercises the ordinary
    // at-cap rejection for free instead of the no-access-at-all message,
    // since no plan resolves to a literal 0 for this limit anymore.
    mockGetUserPlan.mockResolvedValue("free"); // scheduledScans: 2
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 2 }] });

    const res = await POST(postRequest({ url: "https://example.com" }));
    const json = await res.json();

    expect(res.status).toBe(400);
    expect(json.error).toContain("up to 2 Scheduled scans");
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("defaults an unknown frequency to weekly", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 0 }] }); // countRes
    queueInsertAndUpdate(5, {
      id: 5,
      url: "https://example.com",
      frequency: "weekly",
    });

    await POST(
      postRequest({ url: "https://example.com", frequency: "biweekly" }),
    );

    const [insertSql, insertParams] = mockQuery.mock.calls[1];
    expect(insertSql).toContain("INSERT INTO scheduled_scans");
    expect(insertParams[2]).toBe("weekly");
  });

  it("creates the schedule scoped to the session user, validates the target first, computes next_run_at from the new row's id, and sends a notification email", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 2 }] }); // countRes
    queueInsertAndUpdate(5, {
      id: 5,
      url: "https://example.com",
      frequency: "daily",
      active: true,
      last_run_at: null,
      next_run_at: "2024-01-02T00:00:00.000Z",
      created_at: "2024-01-01T00:00:00.000Z",
    });

    const res = await POST(
      postRequest(
        { url: "https://example.com", frequency: "daily" },
        { "user-agent": "test-agent" },
      ),
    );
    const json = await res.json();

    expect(res.status).toBe(201);
    expect(json.id).toBe(5);

    // validateScanTarget runs before the insert.
    expect(mockValidateScanTarget).toHaveBeenCalledWith("https://example.com");
    const validateOrder = mockValidateScanTarget.mock.invocationCallOrder[0];
    const insertOrder = mockQuery.mock.invocationCallOrder[1];
    expect(validateOrder).toBeLessThan(insertOrder);

    const [insertSql, insertParams] = mockQuery.mock.calls[1];
    expect(insertSql).toContain("INSERT INTO scheduled_scans");
    expect(insertParams[0]).toBe(42);
    expect(insertParams[1]).toBe("https://example.com");
    expect(insertParams[2]).toBe("daily");
    // hour/day-of-week/day-of-month default from "now" when omitted.
    expect(insertParams[3]).toEqual(expect.any(Number));
    expect(insertParams[4]).toEqual(expect.any(Number));
    expect(insertParams[5]).toEqual(expect.any(Number));

    // The follow-up UPDATE writes a real (future) next_run_at derived from
    // the id the INSERT just returned.
    const [updateSql, updateParams] = mockQuery.mock.calls[2];
    expect(updateSql).toContain("UPDATE scheduled_scans SET next_run_at");
    expect(updateParams[1]).toBe(5);
    expect(new Date(updateParams[0] as string).getTime()).toBeGreaterThan(
      Date.now(),
    );

    expect(mockScheduleCreatedEmail).toHaveBeenCalledWith(
      "de",
      "https://example.com",
      "daily",
      { ipAddress: "127.0.0.1", userAgent: "test-agent" },
    );
    expect(mockSendNotificationEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 42,
        userEmail: "user@example.com",
        type: "schedules",
      }),
    );
  });

  it("clamps and forwards explicit preferredHourUtc/DayOfWeek/DayOfMonth instead of the 'now' default", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 0 }] });
    queueInsertAndUpdate(9, { id: 9, url: "https://example.com" });

    await POST(
      postRequest({
        url: "https://example.com",
        frequency: "monthly",
        preferredHourUtc: 14,
        preferredDayOfWeek: 3,
        preferredDayOfMonth: 15,
      }),
    );

    const [insertSql, insertParams] = mockQuery.mock.calls[1];
    // $7 is the plan cap the INSERT re-checks in its own WHERE, so the
    // count-then-insert above can no longer be raced past.
    expect(insertSql).toContain("$7::int IS NULL");
    expect(insertParams.slice(0, 6)).toEqual([
      42,
      "https://example.com",
      "monthly",
      14,
      3,
      15,
    ]);
  });

  it("refuses when the guarded INSERT itself finds the plan cap already full", async () => {
    // The count above passed, but a concurrent request took the last slot
    // before this statement ran, so the INSERT's own WHERE matched nothing.
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 0 }] });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await POST(
      postRequest({ url: "https://example.com", frequency: "weekly" }),
    );

    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/plan/i);
  });

  it("clamps an out-of-range preferredHourUtc/DayOfMonth back to the 'now' default instead of persisting garbage", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 0 }] });
    queueInsertAndUpdate(10, { id: 10, url: "https://example.com" });

    await POST(
      postRequest({
        url: "https://example.com",
        frequency: "daily",
        preferredHourUtc: 99, // out of range
        preferredDayOfMonth: -5, // out of range
      }),
    );

    const [, insertParams] = mockQuery.mock.calls[1];
    expect(insertParams[3]).not.toBe(99);
    expect(insertParams[3]).toBeGreaterThanOrEqual(0);
    expect(insertParams[3]).toBeLessThanOrEqual(23);
    expect(insertParams[5]).not.toBe(-5);
    expect(insertParams[5]).toBeGreaterThanOrEqual(1);
    expect(insertParams[5]).toBeLessThanOrEqual(28);
  });

  it("allows hourly for a business account", async () => {
    mockGetUserPlan.mockResolvedValue("business");
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 0 }] });
    queueInsertAndUpdate(11, { id: 11, url: "https://example.com" });

    const res = await POST(
      postRequest({ url: "https://example.com", frequency: "hourly" }),
    );

    expect(res.status).toBe(201);
  });

  it("rejects hourly for a team (every 6 hours is its pace), and never persists it", async () => {
    mockGetUserPlan.mockResolvedValue("team");
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 0 }] });

    const res = await POST(
      postRequest({ url: "https://example.com", frequency: "hourly" }),
    );

    expect(res.status).toBe(400);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("rejects hourly for a pro with a clear upgrade message, and never persists it", async () => {
    mockGetUserPlan.mockResolvedValue("pro");
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 0 }] });

    const res = await POST(
      postRequest({ url: "https://example.com", frequency: "hourly" }),
    );
    const json = await res.json();

    expect(res.status).toBe(400);
    expect(json.error).toContain("Hourly");
    expect(json.error.toLowerCase()).toContain("upgrade");
    // Only the count query ran -- the frequency gate rejected before INSERT.
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("rejects 6hourly for a pro: daily is its pace", async () => {
    mockGetUserPlan.mockResolvedValue("pro");
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 0 }] });

    const res = await POST(
      postRequest({ url: "https://example.com", frequency: "6hourly" }),
    );

    expect(res.status).toBe(400);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("allows daily for a pro", async () => {
    mockGetUserPlan.mockResolvedValue("pro");
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 0 }] });
    queueInsertAndUpdate(14, { id: 14, url: "https://example.com" });

    const res = await POST(
      postRequest({ url: "https://example.com", frequency: "daily" }),
    );

    expect(res.status).toBe(201);
  });

  it("rejects daily for a free plan: weekly is its pace", async () => {
    mockGetUserPlan.mockResolvedValue("free");
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 0 }] });

    const res = await POST(
      postRequest({ url: "https://example.com", frequency: "daily" }),
    );

    expect(res.status).toBe(400);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("allows weekly for a free plan", async () => {
    mockGetUserPlan.mockResolvedValue("free");
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 0 }] });
    queueInsertAndUpdate(15, { id: 15, url: "https://example.com" });

    const res = await POST(
      postRequest({ url: "https://example.com", frequency: "weekly" }),
    );

    expect(res.status).toBe(201);
  });

  it("allows 6hourly for a team", async () => {
    mockGetUserPlan.mockResolvedValue("team");
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 0 }] });
    queueInsertAndUpdate(12, { id: 12, url: "https://example.com" });

    const res = await POST(
      postRequest({ url: "https://example.com", frequency: "6hourly" }),
    );

    expect(res.status).toBe(201);
  });

  it("before the plan-changes date a pro keeps its pre-4.0 6hourly, and a free plan its daily", async () => {
    planChangesDate = "2999-01-01";
    mockGetUserPlan.mockResolvedValue("pro");
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 0 }] });
    queueInsertAndUpdate(16, { id: 16, url: "https://example.com" });
    const sixHourly = await POST(
      postRequest({ url: "https://example.com", frequency: "6hourly" }),
    );
    expect(sixHourly.status).toBe(201);

    mockQuery.mockReset();
    mockGetUserPlan.mockResolvedValue("free");
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 0 }] });
    queueInsertAndUpdate(17, { id: 17, url: "https://example.com" });
    const daily = await POST(
      postRequest({ url: "https://example.com", frequency: "daily" }),
    );
    expect(daily.status).toBe(201);
  });

  it("bypasses the frequency gate entirely when billing is off", async () => {
    mockGetSetting.mockResolvedValue(false); // BILLING_ENABLED = false
    mockGetUserPlan.mockResolvedValue("free");
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 0 }] });
    queueInsertAndUpdate(13, { id: 13, url: "https://example.com" });

    const res = await POST(
      postRequest({ url: "https://example.com", frequency: "hourly" }),
    );

    // Billing off means getUserPlanLimits() also returns null (unlimited),
    // so the base scheduledScans gate is bypassed too, not just the
    // frequency gate.
    expect(res.status).toBe(201);
  });

  it("does not fail the request when the notification email fails to send", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 0 }] });
    queueInsertAndUpdate(6, { id: 6, url: "https://example.com" });
    mockSendNotificationEmail.mockRejectedValueOnce(new Error("smtp down"));

    const res = await POST(postRequest({ url: "https://example.com" }));

    expect(res.status).toBe(201);
  });
});

describe("PATCH /api/v3/schedules", () => {
  function patchRequest(body: unknown, headers: Record<string, string> = {}) {
    return jsonRequest(
      "http://localhost/api/v3/schedules",
      "PATCH",
      body,
      headers,
    );
  }

  /** Queue the initial `SELECT user_id, team_id` lookup PATCH always does
   *  first, before any access-check or update queries. */
  // The PATCH pre-read carries the timing fields too, because resuming a
  // paused schedule recomputes next_run_at from them. Defaults describe an
  // ACTIVE weekly schedule; pass active:false to model a paused one.
  function queueSchedule(
    ownerId: number,
    teamId: number | null = null,
    overrides: Partial<{
      active: boolean;
      url: string;
      frequency: string;
      preferred_hour_utc: number;
      preferred_day_of_week: number;
      preferred_day_of_month: number;
      scanners: string[] | null;
      port_scan: boolean;
    }> = {},
  ) {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          user_id: ownerId,
          team_id: teamId,
          active: true,
          url: "https://example.com",
          frequency: "weekly",
          preferred_hour_utc: 9,
          preferred_day_of_week: 1,
          preferred_day_of_month: 1,
          scanners: null,
          port_scan: false,
          ...overrides,
        },
      ],
    });
  }

  it("requires authentication", async () => {
    mockGetSession.mockResolvedValue(null);

    const res = await PATCH(patchRequest({ id: 1, active: false }));

    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a missing id", async () => {
    const res = await PATCH(patchRequest({ active: false }));

    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a request with neither active nor teamId", async () => {
    const res = await PATCH(patchRequest({ id: 1 }));

    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a non-boolean active value", async () => {
    const res = await PATCH(patchRequest({ id: 1, active: "false" }));

    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a non-number, non-null teamId", async () => {
    const res = await PATCH(patchRequest({ id: 1, teamId: "not-a-number" }));

    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("updates the owner's own schedule and returns the updated row", async () => {
    queueSchedule(42); // owner lookup; getTeamResourceAccess short-circuits for the owner, no further query
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 5, url: "https://example.com", active: false }],
    });

    const res = await PATCH(patchRequest({ id: 5, active: false }));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({ id: 5, url: "https://example.com", active: false });

    const [sql, params] = mockQuery.mock.calls[1];
    expect(sql).toContain("UPDATE scheduled_scans SET active = $1");
    expect(sql).toContain("WHERE id = $2");
    expect(params).toEqual([false, 5]);
  });

  it("re-enables a schedule the worker had auto-disabled", async () => {
    queueSchedule(42);
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 5, url: "https://example.com", active: true }],
    });

    const res = await PATCH(patchRequest({ id: 5, active: true }));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.active).toBe(true);
  });

  it("recomputes the next run when a paused schedule is resumed", async () => {
    // next_run_at keeps the value it had when the schedule was paused, and
    // pausing does not stop time. A weekly scan paused for a month came back
    // with a due date four weeks in the past, so the worker picked it up on
    // its next two-minute tick: resuming scanned the site immediately and
    // spent a scan from the daily allowance instead of waiting for the
    // cadence the owner chose.
    queueSchedule(42, null, { active: false });
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 5, url: "https://example.com", active: true }],
    });

    const res = await PATCH(patchRequest({ id: 5, active: true }));
    expect(res.status).toBe(200);

    const [sql, params] = mockQuery.mock.calls[1];
    expect(sql).toContain("next_run_at = $2");
    // A real timestamp, and in the future: the whole point is that it is no
    // longer the stale one from before the pause.
    const nextRunAt = new Date(params[1] as string);
    expect(Number.isNaN(nextRunAt.getTime())).toBe(false);
    expect(nextRunAt.getTime()).toBeGreaterThan(Date.now());
  });

  it("does not push the next run out when an already-active schedule is re-enabled", async () => {
    // Recomputing on every active:true would let a caller postpone a due
    // schedule indefinitely by re-enabling one that was never off.
    queueSchedule(42, null, { active: true });
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 5, url: "https://example.com", active: true }],
    });

    const res = await PATCH(patchRequest({ id: 5, active: true }));
    expect(res.status).toBe(200);

    const [sql] = mockQuery.mock.calls[1];
    // Asserted against the SET clause, not the whole statement: RETURNING
    // lists next_run_at as one of the columns it hands back either way.
    expect(sql).not.toMatch(/next_run_ats*=/);
  });

  it("returns 404 and never leaks another user's schedule id when it doesn't exist at all", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await PATCH(patchRequest({ id: 999, active: false }));
    const json = await res.json();

    expect(res.status).toBe(404);
    expect(json.error).toBeTruthy();
  });

  it("returns 404 (not 403) for a caller with zero relationship to a schedule owned by someone else", async () => {
    queueSchedule(7); // owned by a different user, no team
    const res = await PATCH(patchRequest({ id: 5, active: false }));
    const json = await res.json();

    expect(res.status).toBe(404);
    expect(json.error).toBeTruthy();
  });

  it("lets a manage_scans-role team member toggle active on a team-assigned schedule", async () => {
    queueSchedule(7, 1); // owned by user 7, assigned to team 1
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "member" }] }); // caller's team_members row
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "user" }] }); // resource owner's role (GOD_MODE check)
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 5, url: "https://example.com", active: false }],
    });

    const res = await PATCH(patchRequest({ id: 5, active: false }));

    expect(res.status).toBe(200);
  });

  it("returns 403 (not 404) for a viewer-role team member -- they can read it, just not write it", async () => {
    queueSchedule(7, 1);
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "viewer" }] });
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "user" }] });

    const res = await PATCH(patchRequest({ id: 5, active: false }));
    const json = await res.json();

    expect(res.status).toBe(403);
    expect(json.error).toBeTruthy();
  });

  it("blocks write access to a super_admin-owned team-assigned schedule for every team role, including owner", async () => {
    queueSchedule(7, 1);
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "owner" }] }); // caller's team role
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "super_admin" }] }); // resource owner's role

    const res = await PATCH(patchRequest({ id: 5, active: false }));

    expect(res.status).toBe(403);
  });

  it("assigns a schedule to a team the owner manages", async () => {
    queueSchedule(42);
    mockQuery.mockResolvedValueOnce({
      rows: [{ team_id: 1, role: "owner" }],
    }); // getAssignableTeamIds
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 5, url: "https://example.com", team_id: 1 }],
    });

    const res = await PATCH(patchRequest({ id: 5, teamId: 1 }));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.team_id).toBe(1);
    const [sql, params] = mockQuery.mock.calls[2];
    expect(sql).toContain("team_id = $1");
    expect(params).toEqual([1, 5]);
  });

  it("rejects assigning a schedule to a team the owner doesn't manage (or isn't a member of)", async () => {
    queueSchedule(42);
    mockQuery.mockResolvedValueOnce({ rows: [{ team_id: 2, role: "viewer" }] }); // not team 9, and even team 2 is viewer-only

    const res = await PATCH(patchRequest({ id: 5, teamId: 9 }));
    const json = await res.json();

    expect(res.status).toBe(400);
    expect(json.error).toMatch(/cannot assign/i);
  });

  it("unassigns a schedule from its team (teamId: null) without checking getAssignableTeamIds", async () => {
    queueSchedule(42, 1);
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 5, url: "https://example.com", team_id: null }],
    });

    const res = await PATCH(patchRequest({ id: 5, teamId: null }));

    expect(res.status).toBe(200);
    // Only 2 queries total: the initial lookup and the UPDATE -- no
    // getAssignableTeamIds call for a null (unassign) target.
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it("blocks a non-owner team member (even with write access) from reassigning teamId", async () => {
    queueSchedule(7, 1); // owned by user 7
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "admin" }] }); // caller has write access via the team...
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "user" }] }); // ...owner role lookup for GOD_MODE check

    const res = await PATCH(patchRequest({ id: 5, teamId: 2 }));
    const json = await res.json();

    // ...but reassigning the team is owner-only, regardless of write access.
    expect(res.status).toBe(403);
    expect(json.error).toMatch(/owner/i);
  });

  describe("editing a schedule", () => {
    it("changes the cadence and time and recomputes next_run_at", async () => {
      queueSchedule(42);
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 5, frequency: "daily" }],
      });

      const res = await PATCH(
        patchRequest({ id: 5, frequency: "daily", preferredHourUtc: 3 }),
      );

      expect(res.status).toBe(200);
      const [sql, params] = mockQuery.mock.calls[1];
      expect(sql).toContain("frequency = $1");
      expect(sql).toContain("preferred_hour_utc = $2");
      expect(sql).toContain("next_run_at = $3");
      expect(sql).toContain("last_outcome = NULL");
      expect(params[0]).toBe("daily");
      expect(params[1]).toBe(3);
      expect(new Date(params[2] as string).getTime()).toBeGreaterThan(
        Date.now(),
      );
    });

    it("keeps next_run_at when the form is saved with the values already stored", async () => {
      queueSchedule(42);
      mockQuery.mockResolvedValueOnce({ rows: [{ id: 5 }] });

      const res = await PATCH(
        patchRequest({ id: 5, frequency: "weekly", preferredHourUtc: 9 }),
      );

      // A write here would push a due schedule's next run back.
      expect(res.status).toBe(200);
      expect(mockQuery.mock.calls[1][0]).not.toContain("next_run_at =");
    });

    it("refuses an hourly cadence for a Pro owner", async () => {
      mockGetUserPlan.mockResolvedValue("pro");
      queueSchedule(42);

      const res = await PATCH(patchRequest({ id: 5, frequency: "hourly" }));

      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch(/Hourly.*higher plan/);
      expect(mockQuery).toHaveBeenCalledTimes(1);
    });

    it("still lets a downgraded owner change the time of the cadence they hold", async () => {
      mockGetUserPlan.mockResolvedValue("pro");
      queueSchedule(42, null, { frequency: "hourly" });
      mockQuery.mockResolvedValueOnce({ rows: [{ id: 5 }] });

      const res = await PATCH(
        patchRequest({ id: 5, frequency: "hourly", preferredHourUtc: 3 }),
      );

      expect(res.status).toBe(200);
    });

    it.each([
      [{ preferredHourUtc: 24 }, /preferredHourUtc/],
      [{ preferredDayOfWeek: 7 }, /preferredDayOfWeek/],
      [{ preferredDayOfMonth: 0 }, /preferredDayOfMonth/],
      [{ preferredHourUtc: "9" }, /preferredHourUtc/],
      [{ frequency: "biweekly" }, /frequency/],
      [{ url: "" }, /url/],
    ])("refuses %j before reading the row", async (extra, message) => {
      const res = await PATCH(patchRequest({ id: 5, ...extra }));

      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch(message);
      expect(mockQuery).not.toHaveBeenCalled();
    });

    it("runs the SSRF check on a new url and never stores a blocked one", async () => {
      queueSchedule(42);
      mockValidateScanTarget.mockResolvedValue({
        safe: false,
        reason: "Private IP address blocked",
      });

      const res = await PATCH(
        patchRequest({ id: 5, url: "http://169.254.169.254/" }),
      );

      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("Private IP address blocked");
      expect(mockQuery).toHaveBeenCalledTimes(1);
    });

    it("applies the length cap to a new url", async () => {
      queueSchedule(42);

      const res = await PATCH(
        patchRequest({ id: 5, url: "https://example.com/" + "a".repeat(2048) }),
      );

      expect(res.status).toBe(400);
      expect(mockValidateScanTarget).not.toHaveBeenCalled();
    });

    it("stores a new url and clears the last outcome and the failure streak", async () => {
      queueSchedule(42);
      mockQuery.mockResolvedValueOnce({ rows: [{ id: 5 }] });

      await PATCH(patchRequest({ id: 5, url: "https://example.org" }));

      const [sql, params] = mockQuery.mock.calls[1];
      expect(sql).toContain("url = $1");
      expect(sql).toContain("consecutive_failures = 0");
      expect(params).toEqual(["https://example.org", 5]);
    });

    it("lets the owner change privacy and scan options", async () => {
      queueSchedule(42);
      mockQuery.mockResolvedValueOnce({ rows: [{ id: 5 }] });

      const res = await PATCH(
        patchRequest({
          id: 5,
          isPublic: true,
          mode: "deep",
          scanners: ["dns"],
        }),
      );

      expect(res.status).toBe(200);
      const [sql, params] = mockQuery.mock.calls[1];
      expect(sql).toContain("is_public = $1");
      expect(sql).toContain("scanners = $3::jsonb");
      expect(params).toEqual([true, "deep", JSON.stringify(["dns"]), 5]);
    });

    it("refuses a teammate who may pause the schedule but not repoint it or publish it", async () => {
      queueSchedule(7, 1);
      mockQuery.mockResolvedValueOnce({ rows: [{ role: "admin" }] });
      mockQuery.mockResolvedValueOnce({ rows: [{ role: "user" }] });

      const res = await PATCH(patchRequest({ id: 5, isPublic: true }));

      expect(res.status).toBe(403);
      expect((await res.json()).error).toMatch(/owner/);
    });

    it("holds a port scan switched on later to the verified-domain gate", async () => {
      queueSchedule(42);

      const res = await PATCH(patchRequest({ id: 5, portScan: true }));

      expect(res.status).toBe(400);
      expect(mockIsUrlOwnedByUser).toHaveBeenCalledWith(
        "https://example.com",
        42,
      );
    });

    it("re-checks ownership of the new host when a port-scanning schedule is repointed", async () => {
      queueSchedule(42, null, { port_scan: true });

      const res = await PATCH(
        patchRequest({ id: 5, url: "https://example.org" }),
      );

      expect(res.status).toBe(400);
      expect(mockIsUrlOwnedByUser).toHaveBeenCalledWith(
        "https://example.org",
        42,
      );
    });
  });
});

describe("what a schedule reports and carries", () => {
  function post(body: unknown) {
    return POST(jsonRequest("http://localhost/api/v3/schedules", "POST", body));
  }

  it("lists the last outcome, its reason, the failure streak and the scan options", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await GET();

    const [sql] = mockQuery.mock.calls[0];
    for (const column of [
      "last_outcome",
      "last_outcome_reason",
      "consecutive_failures",
      "is_public",
      "mode",
      "scanners",
      "port_scan",
      "capture_screenshot",
      "keep_latest_only",
      "ai_review",
    ]) {
      expect(sql).toContain(column);
    }
  });

  it("stores a deep schedule with its options and returns the row", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 0 }] });
    queueInsertAndUpdate(5, { id: 5, mode: "deep", is_public: false });

    const res = await post({
      url: "https://example.com",
      mode: "deep",
      isPublic: false,
      scanners: ["headers", "ssl"],
      captureScreenshot: true,
      keepLatestOnly: true,
      aiReview: true,
    });

    expect(res.status).toBe(201);
    expect((await res.json()).mode).toBe("deep");
    const [insertSql, params] = mockQuery.mock.calls[1];
    expect(insertSql).toContain("is_public, mode, scanners");
    expect(params.slice(7, 12)).toEqual([
      false,
      "deep",
      JSON.stringify(["headers", "ssl"]),
      false,
      true,
    ]);
    expect(params.slice(14)).toEqual([true, true]);
  });

  it("stores no visibility, a quick scan and the default scanners when the body names none", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 0 }] });
    queueInsertAndUpdate(5, { id: 5 });

    await post({ url: "https://example.com" });

    expect(mockQuery.mock.calls[1][1].slice(7, 12)).toEqual([
      null,
      "quick",
      null,
      false,
      false,
    ]);
  });

  it.each([
    [{ mode: "crawl" }, /mode/],
    [{ isPublic: "no" }, /isPublic/],
    [{ scanners: ["not-a-scanner"] }, /Unknown scanner/],
    [{ portScan: "yes" }, /portScan/],
  ])("refuses %j before touching the database", async (extra, message) => {
    const res = await post({ url: "https://example.com", ...extra });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(message);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("holds a port scan to the verified-domain gate a manual scan has", async () => {
    const res = await post({ url: "https://example.com", portScan: true });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/verified/);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("lets a verified domain schedule a port scan", async () => {
    mockIsUrlOwnedByUser.mockResolvedValue(true);
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 0 }] });
    queueInsertAndUpdate(5, { id: 5, port_scan: true });

    const res = await post({ url: "https://example.com", portScan: true });

    expect(res.status).toBe(201);
    expect(mockIsUrlOwnedByUser).toHaveBeenCalledWith(
      "https://example.com",
      42,
    );
  });
});

describe("DELETE /api/v3/schedules", () => {
  function deleteRequest(body: unknown, headers: Record<string, string> = {}) {
    return jsonRequest(
      "http://localhost/api/v3/schedules",
      "DELETE",
      body,
      headers,
    );
  }

  it("requires authentication", async () => {
    mockGetSession.mockResolvedValue(null);

    const res = await DELETE(deleteRequest({ id: 1 }));

    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("does not leak existence and sends no email for a schedule id that doesn't exist at all", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] }); // select: no row
    mockQuery.mockResolvedValueOnce({}); // delete (matches nothing either way)

    const res = await DELETE(deleteRequest({ id: 999 }));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({ success: true });
    expect(mockSendNotificationEmail).not.toHaveBeenCalled();

    const [selectSql, selectParams] = mockQuery.mock.calls[0];
    expect(selectSql).toContain("WHERE id = $1");
    expect(selectParams).toEqual([999]);
  });

  it("silently no-ops (success:true, no delete query, no email) for a caller with zero relationship to another user's schedule", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ url: "https://example.com", user_id: 7, team_id: null }],
    });

    const res = await DELETE(deleteRequest({ id: 5 }));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({ success: true });
    expect(mockSendNotificationEmail).not.toHaveBeenCalled();
    // The access check (no query, since team_id is null and caller isn't
    // the owner) short-circuits before ever reaching the DELETE query.
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("returns 403 for a viewer-role team member -- they can see it exists, just can't delete it", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ url: "https://example.com", user_id: 7, team_id: 1 }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "viewer" }] });
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "user" }] });

    const res = await DELETE(deleteRequest({ id: 5 }));
    const json = await res.json();

    expect(res.status).toBe(403);
    expect(json.error).toBeTruthy();
    expect(mockSendNotificationEmail).not.toHaveBeenCalled();
  });

  it("lets a manage_scans-role team member delete a team-assigned schedule", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ url: "https://example.com", user_id: 7, team_id: 1 }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "admin" }] });
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "user" }] });
    mockQuery.mockResolvedValueOnce({}); // delete

    const res = await DELETE(deleteRequest({ id: 5 }));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({ success: true });

    const [deleteSql, deleteParams] = mockQuery.mock.calls[3];
    expect(deleteSql).toBe("DELETE FROM scheduled_scans WHERE id = $1");
    expect(deleteParams).toEqual([5]);
  });

  it("blocks even an owner-role team member from deleting a super_admin-owned schedule", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ url: "https://example.com", user_id: 7, team_id: 1 }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "owner" }] });
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "super_admin" }] });

    const res = await DELETE(deleteRequest({ id: 5 }));

    expect(res.status).toBe(403);
  });

  it("deletes the owner's own schedule and sends the deleted-schedule notification", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ url: "https://example.com", user_id: 42, team_id: null }],
    }); // select; owner === caller short-circuits the access check, no extra query
    mockQuery.mockResolvedValueOnce({}); // delete

    const res = await DELETE(
      deleteRequest({ id: 5 }, { "user-agent": "test-agent" }),
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({ success: true });

    expect(mockScheduleDeletedEmail).toHaveBeenCalledWith(
      "de",
      "https://example.com",
      {
        ipAddress: "127.0.0.1",
        userAgent: "test-agent",
      },
    );
    expect(mockSendNotificationEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 42,
        userEmail: "user@example.com",
        type: "schedules",
      }),
    );
  });

  it("does not fail the delete response when the deleted-schedule notification email fails to send", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ url: "https://example.com", user_id: 42, team_id: null }],
    });
    mockQuery.mockResolvedValueOnce({});
    mockSendNotificationEmail.mockRejectedValueOnce(new Error("smtp down"));

    const res = await DELETE(deleteRequest({ id: 5 }));

    expect(res.status).toBe(200);
    // Let the fire-and-forget rejection's .catch handler run before the
    // test exits, so it's exercised rather than left pending.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});
