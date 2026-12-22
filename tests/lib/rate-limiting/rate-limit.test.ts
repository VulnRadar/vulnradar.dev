import { describe, it, expect, beforeEach, vi } from "vitest";

/**
tests for the rate-limit window logic.
 *
 * The rate-limit module is the only one we test that touches the
 * database. We mock the pg pool so the test is hermetic and fast.
 */

// Mock pg pool BEFORE importing the module under test.
const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

// checkRateLimit resolves the caller's IP through request-utils.
const mockGetClientIp = vi.fn(async () => "127.0.0.1");
vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: () => mockGetClientIp(),
}));

const mockEmitAuditEvent = vi.fn();
vi.mock("@/lib/audit/record", () => ({
  emitAuditEvent: (...args: unknown[]) => mockEmitAuditEvent(...args),
}));

const {
  checkRateLimit,
  getRateLimit,
  RATE_LIMITS,
  _resetRateLimitBurstsForTests,
} = await import("@/lib/rate-limiting/rate-limit");
const { invalidateSettingsCache } = await import("@/lib/config/runtime-config");

beforeEach(() => {
  mockQuery.mockReset();
  invalidateSettingsCache();
  mockEmitAuditEvent.mockReset();
  mockGetClientIp.mockReset();
  mockGetClientIp.mockResolvedValue("127.0.0.1");
  _resetRateLimitBurstsForTests();
});

describe("a burst of refusals", () => {
  // Every attempt is refused: the guarded upsert returns no row.
  const block = (key: string, n: number) =>
    Array.from({ length: n }, () =>
      checkRateLimit({ key, maxAttempts: 5, windowSeconds: 60 }),
    );
  const bursts = () =>
    mockEmitAuditEvent.mock.calls
      .map(([input]) => input as Record<string, unknown>)
      .filter((input) => input.event === "security.rate_limit_burst");

  beforeEach(() => {
    mockQuery.mockResolvedValue({ rows: [] });
  });

  it("writes one row for 100 blocks from one address in a minute", async () => {
    await Promise.all(block("login:198.51.100.9", 100));

    expect(bursts()).toEqual([
      {
        event: "security.rate_limit_burst",
        ip: "127.0.0.1",
        metadata: { bucket: "login", blocked: 25, windowSeconds: 60 },
      },
    ]);
  });

  it("writes one row per address", async () => {
    mockGetClientIp.mockResolvedValue("203.0.113.1");
    await Promise.all(block("scan:7", 30));
    mockGetClientIp.mockResolvedValue("203.0.113.2");
    await Promise.all(block("scan:8", 30));

    expect(bursts().map((row) => row.ip)).toEqual([
      "203.0.113.1",
      "203.0.113.2",
    ]);
  });

  it("writes nothing for three blocks", async () => {
    await Promise.all(block("login:198.51.100.9", 3));
    expect(mockEmitAuditEvent).not.toHaveBeenCalled();
  });

  it("writes nothing for an attempt that was let through", async () => {
    mockQuery.mockResolvedValue({ rows: [{ count: "1" }] });
    await Promise.all(block("login:198.51.100.9", 30));
    expect(mockEmitAuditEvent).not.toHaveBeenCalled();
  });

  it("names the limit's class and never the key, which holds ids and hashes", async () => {
    await Promise.all(
      block("login-fail:5e884898da28047151d0e56f8dc6292773", 25),
    );

    const [row] = bursts();
    expect((row.metadata as { bucket: string }).bucket).toBe("login-fail");
    expect(JSON.stringify(row)).not.toContain("5e884898");
  });

  it("counts a fresh run once the minute is over", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-08T10:00:00.000Z"));
      await Promise.all(block("api:1", 24));
      vi.setSystemTime(new Date("2026-12-08T10:01:30.000Z"));
      await Promise.all(block("api:1", 24));
      expect(bursts()).toHaveLength(0);
      await Promise.all(block("api:1", 1));
      expect(bursts()).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("still counts by class when there is no request to read an address from", async () => {
    mockGetClientIp.mockRejectedValue(new Error("outside a request scope"));
    await Promise.all(block("worker:1", 25));

    expect(bursts()).toHaveLength(1);
    expect(bursts()[0].ip).toBeNull();
  });
});

describe("the reputation and authMe named limits", () => {
  it.each([
    ["reputation", 600, 3600],
    ["authMe", 60, 60],
  ] as const)(
    "%s ships at %i attempts per %i seconds",
    async (name, maxAttempts, windowSeconds) => {
      mockQuery.mockResolvedValue({ rows: [] });

      expect(await getRateLimit(name)).toEqual({ maxAttempts, windowSeconds });
      expect(RATE_LIMITS[name]).toEqual({
        limit: name,
        maxAttempts,
        windowSeconds,
      });
    },
  );

  it.each([
    [
      "reputation",
      "RATE_LIMIT_REPUTATION_REQUESTS",
      "RATE_LIMIT_REPUTATION_WINDOW_MINUTES",
    ],
    [
      "authMe",
      "RATE_LIMIT_AUTH_ME_REQUESTS",
      "RATE_LIMIT_AUTH_ME_WINDOW_MINUTES",
    ],
  ] as const)(
    "%s follows the values saved in the admin settings",
    async (name, attemptsKey, windowKey) => {
      mockQuery.mockResolvedValue({
        rows: [
          { key: attemptsKey, value: "7" },
          { key: windowKey, value: "3" },
        ],
      });

      expect(await getRateLimit(name)).toEqual({
        maxAttempts: 7,
        windowSeconds: 180,
      });
    },
  );
});

function sqlOf(call: unknown[]): string {
  return String(call[0]);
}

describe("checkRateLimit", () => {
  it("allows the first attempt in a window, then trims older buckets for this key", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ count: "1" }] });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const result = await checkRateLimit({
      key: "test:1",
      maxAttempts: 3,
      windowSeconds: 60,
    });

    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(2);
    expect(result.retryAfterSeconds).toBe(0);

    expect(mockQuery).toHaveBeenCalledTimes(2);
    expect(sqlOf(mockQuery.mock.calls[0])).toContain("INSERT INTO rate_limits");
    const [deleteSql, deleteParams] = mockQuery.mock.calls[1];
    expect(String(deleteSql)).toContain("DELETE FROM rate_limits");
    expect(deleteParams[0]).toBe("test:1");
  });

  it("increments under the cap in one statement and leaves the older buckets alone", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ count: "2" }] });

    const result = await checkRateLimit({
      key: "test:3",
      maxAttempts: 3,
      windowSeconds: 60,
    });

    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(1);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("makes the cap part of the upsert, so a full bucket writes nothing", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ count: "2" }] });

    await checkRateLimit({
      key: "test:guard",
      maxAttempts: 7,
      windowSeconds: 60,
    });

    const [sql, params] = mockQuery.mock.calls[0];
    expect(String(sql)).toMatch(
      /DO UPDATE SET "count" = rate_limits\."count" \+ 1\s+WHERE rate_limits\."count" < \$3/,
    );
    expect(params[0]).toBe("test:guard");
    expect(params[2]).toBe(7);
  });

  it("denies on zero rows with one statement and reports retryAfter", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const result = await checkRateLimit({
      key: "test:2",
      maxAttempts: 3,
      windowSeconds: 60,
    });

    expect(result.allowed).toBe(false);
    expect(result.remaining).toBe(0);
    expect(result.retryAfterSeconds).toBeGreaterThan(0);
    expect(result.retryAfterSeconds).toBeLessThanOrEqual(60);
    // No rollback UPDATE: there was never an over-count to take back.
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(sqlOf(mockQuery.mock.calls[0])).not.toContain("UPDATE rate_limits");
  });

  it("reports the last allowed attempt as allowed with none remaining", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ count: "3" }] });

    const result = await checkRateLimit({
      key: "test:last",
      maxAttempts: 3,
      windowSeconds: 60,
    });

    expect(result).toEqual({
      allowed: true,
      remaining: 0,
      retryAfterSeconds: 0,
      limit: 3,
      windowSeconds: 60,
      resetSeconds: expect.any(Number),
    });
    expect(result.resetSeconds).toBeGreaterThanOrEqual(1);
    expect(result.resetSeconds).toBeLessThanOrEqual(60);
  });

  // A fresh INSERT is not subject to the DO UPDATE's WHERE, so without this
  // the first attempt against a cap of zero would write count=1 and pass.
  it.each([0, -1])(
    "denies a cap of %i without touching the table",
    async (maxAttempts) => {
      const result = await checkRateLimit({
        key: "test:zero",
        maxAttempts,
        windowSeconds: 60,
      });

      expect(result.allowed).toBe(false);
      expect(result.remaining).toBe(0);
      expect(result.retryAfterSeconds).toBeGreaterThan(0);
      expect(mockQuery).not.toHaveBeenCalled();
    },
  );
});
