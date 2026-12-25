/**
 * The one-click watch shorthand on POST /api/internal/schedules, and the
 * one-schedule-per-site rule it brought with it.
 *
 * Watch must create the same private weekly quick schedule whatever else the
 * body carries, still pass every gate the full form passes, and a repeat must
 * hand back the schedule that exists rather than a second one or a second
 * "schedule created" mail. The rule against real Postgres, including the http
 * and https spelling of one site, is tests/integration/watch-schedule.test.ts.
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
vi.mock("@/lib/auth", () => ({ getSession: () => mockGetSession() }));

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

const mockFeatureOn = vi.fn();
vi.mock("@/lib/config/runtime-config", async () => {
  const { SETTINGS_REGISTRY } = await import("@/lib/config/registry");
  const fromRegistry = (key: string) =>
    SETTINGS_REGISTRY[key as keyof typeof SETTINGS_REGISTRY].default;
  return {
    getSetting: async (key: string) => {
      if (key === "BILLING_ENABLED") return true;
      if (key === "FEATURE_SCHEDULED_SCANS") return mockFeatureOn();
      return fromRegistry(key);
    },
    getSettings: async (keys: string[]) =>
      Object.fromEntries(keys.map((k) => [k, fromRegistry(k)])),
  };
});

vi.mock("@/lib/domains/scope", () => ({
  isUrlOwnedByUser: vi.fn(async () => false),
}));

const mockGetUserPlan = vi.fn();
vi.mock("@/lib/rate-limiting/daily-limits", () => ({
  getUserPlan: (...args: unknown[]) => mockGetUserPlan(...args),
}));

vi.mock("@/lib/email/email", () => ({
  scheduleCreatedEmail: vi.fn(() => ({ subject: "s", text: "t", html: "h" })),
  scheduleDeletedEmail: vi.fn(() => ({ subject: "s", text: "t", html: "h" })),
}));

const { POST } = await import("@/app/api/internal/schedules/route");

function post(body: unknown) {
  return POST(
    new NextRequest("http://localhost/api/internal/schedules", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({ userId: 42, email: "user@example.com" });
  mockSendNotificationEmail.mockReset();
  mockSendNotificationEmail.mockResolvedValue(undefined);
  mockValidateScanTarget.mockReset();
  mockValidateScanTarget.mockResolvedValue({ safe: true });
  mockFeatureOn.mockReset();
  mockFeatureOn.mockResolvedValue(true);
  mockGetUserPlan.mockReset();
  mockGetUserPlan.mockResolvedValue("free");
});

describe("POST { url, watch: true }", () => {
  it("creates a private weekly quick schedule even when the body asks for a public deep one", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ count: 0, existing_id: null }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 7, existing: false }] });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 7, frequency: "weekly" }] });

    const before = new Date();
    const res = await post({
      url: "https://example.com/",
      watch: true,
      isPublic: true,
      mode: "deep",
      frequency: "hourly",
      portScan: true,
      scanners: ["headers"],
      captureScreenshot: true,
      preferredHourUtc: 3,
      preferredDayOfWeek: 1,
    });

    expect(res.status).toBe(201);
    const [insertSql, params] = mockQuery.mock.calls[1];
    expect(insertSql).toContain("INSERT INTO scheduled_scans");
    expect(params[2]).toBe("weekly");
    // Hour and weekday are taken from now, not from the body.
    expect([before.getUTCHours(), new Date().getUTCHours()]).toContain(
      params[3],
    );
    expect([before.getUTCDay(), new Date().getUTCDay()]).toContain(params[4]);
    // is_public, mode, scanners, port_scan, capture_screenshot.
    expect(params.slice(7, 12)).toEqual([false, "quick", null, false, false]);
    // A one-click watch never deletes earlier results.
    expect(params[14]).toBe(false);
    expect(mockSendNotificationEmail).toHaveBeenCalledTimes(1);
  });

  it("still runs the SSRF check", async () => {
    mockValidateScanTarget.mockResolvedValue({
      safe: false,
      reason: "Private address",
    });
    const res = await post({ url: "http://10.0.0.1/", watch: true });
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("still honours the schedules kill switch", async () => {
    mockFeatureOn.mockResolvedValue(false);
    const res = await post({ url: "https://example.com/", watch: true });
    expect(res.status).toBe(403);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("answers the plan limit message over the cap", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ count: 3, existing_id: null }],
    });
    const res = await post({ url: "https://example.com/", watch: true });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("up to 3 Scheduled scans");
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("refuses a watch flag that is not a boolean", async () => {
    const res = await post({ url: "https://example.com/", watch: "yes" });
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });
});

describe("a second schedule for a site the owner already watches", () => {
  it("answers 200 with the schedule it has, creates nothing and mails nothing", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 3, existing_id: 11 }] });
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 11, url: "https://example.com/" }],
    });

    const res = await post({ url: "http://example.com", watch: true });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      schedule: { id: 11, url: "https://example.com/" },
      existing: true,
    });
    expect(mockQuery).toHaveBeenCalledTimes(2);
    expect(mockQuery.mock.calls[1][1]).toEqual([11]);
    expect(mockSendNotificationEmail).not.toHaveBeenCalled();
  });

  it("looks the site up by every stored spelling over both schemes, active rows only", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ count: 0, existing_id: null }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 7, existing: false }] });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 7 }] });

    await post({ url: "https://example.com", frequency: "daily" });

    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("active AND url = ANY($2::text[])");
    expect([...params[1]].sort()).toEqual(
      [
        "http://example.com",
        "http://example.com/",
        "https://example.com",
        "https://example.com/",
      ].sort(),
    );
    // The INSERT repeats the check against the same forms.
    expect(mockQuery.mock.calls[1][1][12]).toEqual(params[1]);
  });

  it("inserts under the owner's lock, so a racing twin is committed and visible first", async () => {
    const order: string[] = [];
    const db = (await import("@/lib/database/db")).default;
    const connect = vi.spyOn(db, "connect").mockImplementation(
      async () =>
        ({
          query: async (sql: string, params?: unknown[]) => {
            order.push(
              sql.includes("pg_advisory_xact_lock")
                ? `lock:${(params as string[])[0]}`
                : sql.includes("INSERT INTO")
                  ? "insert"
                  : sql.trim(),
            );
            return sql.includes("INSERT INTO")
              ? { rows: [{ id: 7, existing: false }] }
              : { rows: [] };
          },
          release: () => order.push("release"),
        }) as never,
    );
    mockQuery.mockResolvedValueOnce({
      rows: [{ count: 0, existing_id: null }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 7 }] });

    const res = await post({ url: "https://example.com/", watch: true });
    connect.mockRestore();

    expect(res.status).toBe(201);
    expect(order).toEqual([
      "BEGIN",
      "lock:schedule-create:42",
      "insert",
      "COMMIT",
      "release",
    ]);
  });

  it("hands back the twin when a concurrent request inserted it first", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ count: 0, existing_id: null }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 12, existing: true }] });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 12 }] });

    const res = await post({ url: "https://example.com/", watch: true });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ schedule: { id: 12 }, existing: true });
    expect(mockSendNotificationEmail).not.toHaveBeenCalled();
  });
});
