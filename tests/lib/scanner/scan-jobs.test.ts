/**
 * Tests for the background-scan-job primitives shared by
 * app/api/v3/scan/route.ts and app/api/v3/scan/crawl/route.ts.
 *
 * Mocks only the database pool (the boundary these functions actually
 * cross) so the real SQL and guard logic run against a controllable
 * fake result set.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const mockQuery = vi.fn();
// finalizeScanSuccess runs its status-flip UPDATE and (when it applies) the
// auto-tags INSERT on a dedicated transactional client (pool.connect()),
// not the plain pool -- see lib/scanner/scan-jobs.ts's own comment for why
// (atomicity: a poller must never observe status='completed' before the
// tags exist). Every other function under test here still goes through
// plain pool.query, mocked separately via mockQuery.
const mockClientQuery = vi.fn();
const mockRelease = vi.fn();
/**
 * The interleaving of plain pool.query calls and pool.connect calls, which a
 * per-mock call count cannot express. finalizeScanSuccess has to warm the
 * promoted-auto-tag-rules cache BEFORE it takes a connection: on a cache miss
 * inside its own open transaction, loadPromotedRules asks the pool for a
 * SECOND connection, and with CONFIG_DB_POOL_MAX = 10 that deadlocks once ten
 * scans finalize in the same miss window (AUDIT-012#perf-25).
 */
const mockPoolCallOrder: string[] = [];
vi.mock("@/lib/database/db", () => ({
  default: {
    query: (...args: unknown[]) => {
      mockPoolCallOrder.push(`query:${String(args[0] ?? "")}`);
      return mockQuery(...args);
    },
    connect: () => {
      mockPoolCallOrder.push("connect");
      return Promise.resolve({
        query: (...args: unknown[]) => mockClientQuery(...args),
        release: (...args: unknown[]) => mockRelease(...args),
      });
    },
  },
}));

// sweepStaleScans sizes its age guard from the admin-configured scan budgets.
// Mocked so the guard's arithmetic is asserted against known numbers, and so
// the settings lookup does not consume the pool.query responses each test
// queues for the statement actually under test.
const mockGetSettings = vi.fn();
vi.mock("@/lib/config/runtime-config", () => ({
  getSettings: (...args: unknown[]) => mockGetSettings(...args),
}));

const mockSuggestTags = vi.fn(async (..._args: unknown[]) => [] as string[]);
vi.mock("@/lib/ai/auto-tag-suggest", () => ({
  generateAutoTagSuggestions: (...args: unknown[]) => mockSuggestTags(...args),
}));

const {
  ScanCancelledError,
  requestCancel,
  isCancelled,
  clearCancel,
  getCancelSignal,
  createProgressTracker,
  startWatchdog,
  finalizeScanSuccess,
  finalizeScanFailure,
  finalizeScanFailureQuietly,
  recordScanFailure,
  markScanRunning,
  sweepStaleScans,
} = await import("@/lib/scanner/scan-jobs");

const { invalidatePromotedRulesCache } = await import("@/lib/tags/auto-tags");

/**
 * Queues client.query's responses for the transaction finalizeScanSuccess
 * opens: BEGIN first (return value unused by the code), then the status-
 * flip UPDATE's RETURNING result. COMMIT (and ROLLBACK, on the error-path
 * tests) fall through to mockClientQuery's default mockResolvedValue, same
 * reasoning -- their return value is never read either.
 */
/** The first line of a statement, trimmed: enough to name it in an order. */
function sqlHead(sql: unknown): string {
  return String(sql).trim().split("\n")[0].trim();
}

function mockUpdateResult(result: { rows: unknown[]; rowCount: number }) {
  mockClientQuery.mockResolvedValueOnce({}); // BEGIN
  mockClientQuery.mockResolvedValueOnce(result); // UPDATE ... RETURNING ...
}

beforeEach(() => {
  mockGetSettings.mockReset();
  mockGetSettings.mockResolvedValue({
    SCAN_TIMEOUT_SECONDS: 300,
    CRAWL_SCAN_TIMEOUT_SECONDS: 900,
    BULK_SCAN_TIMEOUT_SECONDS: 600,
  });
  mockQuery.mockReset();
  mockQuery.mockResolvedValue({ rows: [{ id: 1 }], rowCount: 1 });
  mockClientQuery.mockReset();
  mockClientQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  mockRelease.mockReset();
});

describe("cancellation registry", () => {
  it("starts un-flagged, flags on requestCancel, and forgets on clearCancel", () => {
    expect(isCancelled(101)).toBe(false);
    requestCancel(101);
    expect(isCancelled(101)).toBe(true);
    // Scoped per scan id — flagging one never affects another.
    expect(isCancelled(102)).toBe(false);
    clearCancel(101);
    expect(isCancelled(101)).toBe(false);
  });
});

describe("getCancelSignal", () => {
  it("returns a signal that is not aborted for a scan that was never cancelled", () => {
    const signal = getCancelSignal(201);
    expect(signal.aborted).toBe(false);
    clearCancel(201);
  });

  it("aborts the signal the moment requestCancel is called for that scan id", () => {
    const signal = getCancelSignal(202);
    expect(signal.aborted).toBe(false);
    requestCancel(202);
    expect(signal.aborted).toBe(true);
    clearCancel(202);
  });

  it("returns an already-aborted signal when requestCancel fired before the first getCancelSignal call", () => {
    requestCancel(203);
    const signal = getCancelSignal(203);
    expect(signal.aborted).toBe(true);
    clearCancel(203);
  });

  it("never aborts another scan's signal", () => {
    const signalA = getCancelSignal(204);
    const signalB = getCancelSignal(205);
    requestCancel(204);
    expect(signalA.aborted).toBe(true);
    expect(signalB.aborted).toBe(false);
    clearCancel(204);
    clearCancel(205);
  });

  it("returns the same signal instance across repeated calls for one scan id", () => {
    const first = getCancelSignal(206);
    const second = getCancelSignal(206);
    expect(first).toBe(second);
    clearCancel(206);
  });
});

describe("createProgressTracker", () => {
  it("persists current_category, the count and the total in one UPDATE on the first event", () => {
    const { onProgress, setTotal } = createProgressTracker(42);
    setTotal(5);
    onProgress("headers", "start");

    expect(mockQuery).toHaveBeenCalledTimes(1);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("current_category = $1");
    expect(sql).toContain("categories_completed = $2");
    expect(sql).toContain("categories_total = $3");
    expect(sql).toContain("status IN ('pending', 'running')");
    // $5 is the in-progress findings list, merged into result_meta by the same
    // UPDATE so the poll can show what the scan has turned up so far.
    // ref: AUDIT-014#scanui-02
    expect(params).toEqual([
      "headers",
      0,
      5,
      42,
      JSON.stringify({ partialFindings: [] }),
    ]);
  });

  // ref: AUDIT-012#perf-12. Progress used to write one UPDATE per event, two
  // per category, on the widest row in the schema. Events inside the coalescing
  // window must now produce no extra writes: the first one lands immediately
  // and the rest are folded into the trailing flush.
  it("coalesces a burst of events into a single write", () => {
    const { onProgress, setTotal } = createProgressTracker(42);
    setTotal(3);
    onProgress("headers", "start");
    onProgress("headers", "done");
    onProgress("ssl", "start");
    onProgress("ssl", "done");

    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("flush() lands the coalesced counters that the burst did not write", () => {
    const { onProgress, setTotal, flush } = createProgressTracker(42);
    setTotal(3);
    onProgress("headers", "done");
    onProgress("ssl", "done");
    flush();

    expect(mockQuery).toHaveBeenCalledTimes(2);
    const [, lastParams] = mockQuery.mock.calls[1];
    expect(lastParams.slice(0, 4)).toEqual([null, 2, 3, 42]);
  });

  /**
   * AUDIT-014#scanui-02: the poll used to carry a family name, two counters
   * and a clock, so the user saw none of the scan's output for its whole
   * duration and then all of it at once.
   */
  it("accumulates the findings each category reports, for the live poll", () => {
    const { onProgress, setTotal, flush } = createProgressTracker(42);
    setTotal(2);
    onProgress("headers", "done", {
      newFindings: [{ severity: "high", title: "Missing CSP" }],
    });
    onProgress("ssl", "done", {
      newFindings: [{ severity: "low", title: "Weak cipher offered" }],
    });
    flush();

    const [sql, params] = mockQuery.mock.calls[mockQuery.mock.calls.length - 1];
    expect(sql).toContain("result_meta");
    expect(JSON.parse(params[4] as string)).toEqual({
      partialFindings: [
        { severity: "high", title: "Missing CSP" },
        { severity: "low", title: "Weak cipher offered" },
      ],
    });
  });

  it("caps the accumulated findings so a 2-second poll stays small", () => {
    const { onProgress, setTotal, flush } = createProgressTracker(42);
    setTotal(1);
    onProgress("headers", "done", {
      newFindings: Array.from({ length: 100 }, (_, i) => ({
        severity: "low" as const,
        title: `Finding ${i}`,
      })),
    });
    flush();

    const [, params] = mockQuery.mock.calls[mockQuery.mock.calls.length - 1];
    const { partialFindings } = JSON.parse(params[4] as string);
    expect(partialFindings).toHaveLength(40);
  });

  it("flush() writes nothing when there is no coalesced progress left", () => {
    const { onProgress, setTotal, flush } = createProgressTracker(42);
    setTotal(1);
    onProgress("headers", "start");
    expect(mockQuery).toHaveBeenCalledTimes(1);

    flush();
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("throws ScanCancelledError on a start event when the scan was cancelled, without writing anything", () => {
    requestCancel(99);
    const { onProgress, setTotal } = createProgressTracker(99);
    setTotal(1);

    expect(() => onProgress("dns", "start")).toThrow(ScanCancelledError);
    expect(mockQuery).not.toHaveBeenCalled();

    clearCancel(99);
  });

  it("does not throw on a done event even when cancelled (only start checks)", () => {
    requestCancel(77);
    const { onProgress, setTotal } = createProgressTracker(77);
    setTotal(1);

    expect(() => onProgress("dns", "done")).not.toThrow();

    clearCancel(77);
  });
});

describe("startWatchdog", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("marks the scan failed with the given reason once the timeout elapses", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const handle = startWatchdog(7, 1000, "Scan exceeded the 1s time limit.");

    await vi.advanceTimersByTimeAsync(1000);

    expect(mockQuery).toHaveBeenCalledTimes(1);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("status = 'failed'");
    expect(sql).toContain("status IN ('pending', 'running')");
    expect(params[0]).toBe("Scan exceeded the 1s time limit.");
    expect(params[1]).toBe(7);
    // A watchdog is the one writer that is always an engine failure.
    expect(params[2]).toBe("timeout");

    clearTimeout(handle);
    errSpy.mockRestore();
  });

  // A scan that hit its ceiling used to leave nothing in the error log: the
  // quiet finalize only logged when its own UPDATE rejected. The line has to
  // say where the scan was, because the row's current_category is cleared.
  it("logs once, with where the scan was stuck, when it really closed the row", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockQuery.mockResolvedValueOnce({
      rowCount: 1,
      rows: [
        {
          id: 7,
          user_id: 42,
          source: "api",
          categories_completed: 3,
          categories_total: 9,
          timed_out_in: "cookies",
        },
      ],
    });
    const handle = startWatchdog(
      7,
      300_000,
      "Scan exceeded the 300s time limit.",
    );

    await vi.advanceTimersByTimeAsync(300_000);

    expect(errSpy).toHaveBeenCalledTimes(1);
    const [message, context] = errSpy.mock.calls[0];
    expect(String(message)).toContain("[scan]");
    expect(context).toEqual({
      scanId: 7,
      userId: 42,
      source: "api",
      budgetSeconds: 300,
      currentCategory: "cookies",
      categoriesCompleted: 3,
      categoriesTotal: 9,
    });

    clearTimeout(handle);
    errSpy.mockRestore();
  });

  it("stays silent when the scan finished first and the guard matched nothing", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    const handle = startWatchdog(7, 1000, "too slow");

    await vi.advanceTimersByTimeAsync(1000);

    expect(errSpy).not.toHaveBeenCalled();

    clearTimeout(handle);
    errSpy.mockRestore();
  });

  it("tells the job it fired before it writes anything", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const order: string[] = [];
    mockQuery.mockImplementation(async () => {
      order.push("write");
      return { rows: [{ id: 7 }], rowCount: 1 };
    });
    const handle = startWatchdog(7, 1000, "too slow", () => {
      order.push("onTimeout");
    });

    await vi.advanceTimersByTimeAsync(1000);

    // The job's catch reads this flag to record `timeout`, so it has to be set
    // before the write could possibly land.
    expect(order).toEqual(["onTimeout", "write"]);

    clearTimeout(handle);
    errSpy.mockRestore();
  });

  it("does not reject when its own write does, and says so", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const boom = new Error("connection terminated");
    mockQuery.mockRejectedValueOnce(boom);
    const handle = startWatchdog(7, 1000, "too slow");

    await vi.advanceTimersByTimeAsync(1000);

    expect(errSpy).toHaveBeenCalledTimes(1);
    expect(errSpy.mock.calls[0]).toContain(boom);

    clearTimeout(handle);
    errSpy.mockRestore();
  });

  it("does nothing before the timeout elapses", async () => {
    const handle = startWatchdog(8, 5000, "too slow");
    await vi.advanceTimersByTimeAsync(1000);
    expect(mockQuery).not.toHaveBeenCalled();
    clearTimeout(handle);
  });

  it("is a no-op once cleared", async () => {
    const handle = startWatchdog(9, 1000, "too slow");
    clearTimeout(handle);
    await vi.advanceTimersByTimeAsync(2000);
    expect(mockQuery).not.toHaveBeenCalled();
  });
});

describe("finalizeScanSuccess", () => {
  it("writes the completed result and returns true when the row was pending/running", async () => {
    mockUpdateResult({ rows: [{ id: 5 }], rowCount: 1 });

    const applied = await finalizeScanSuccess(5, {
      summary: { critical: 0, total: 1 },
      findings: [{ id: "a" }],
      duration: 1234,
      scannedAt: "2026-01-01T00:00:00.000Z",
      responseHeaders: { "x-test": "1" },
      resultMeta: { checksRun: 10, dangerScore: 2 },
    });

    expect(applied).toBe(true);
    const [sql, params] = mockClientQuery.mock.calls[1];
    expect(sql).toContain("status = 'completed'");
    expect(sql).toContain("categories_completed = categories_total");
    expect(params).toEqual([
      JSON.stringify([{ id: "a" }]),
      1,
      JSON.stringify({ critical: 0, total: 1 }),
      1234,
      "2026-01-01T00:00:00.000Z",
      JSON.stringify({ "x-test": "1" }),
      JSON.stringify({ checksRun: 10, dangerScore: 2 }),
      5,
      null, // authenticated not passed -- COALESCE(NULL, authenticated) leaves it
    ]);
    // Transaction wrapped and committed: BEGIN, UPDATE, COMMIT.
    expect(mockClientQuery.mock.calls[0][0]).toBe("BEGIN");
    expect(mockClientQuery.mock.calls[2][0]).toBe("COMMIT");
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  // scan_history.url is the key the next scan of this target is looked up by
  // (regression diff, suppression, triage). It used to be overwritten with the
  // page a same-host redirect landed on, so a redirecting target never matched
  // its own previous scan and re-announced every critical finding as new on
  // every run. Where the fetch ended up is result_meta.redirect.
  it("never writes the url column, whatever the scan was redirected to", async () => {
    mockUpdateResult({ rows: [{ id: 5 }], rowCount: 1 });

    await finalizeScanSuccess(5, {
      summary: {},
      findings: [],
      duration: 1,
      scannedAt: "2026-01-01T00:00:00.000Z",
      responseHeaders: {},
      resultMeta: {
        redirect: {
          requestedUrl: "https://sandbox.vulnradar.dev/",
          finalUrl: "https://sandbox.vulnradar.dev/landing",
        },
      },
    });

    const [sql, params] = mockClientQuery.mock.calls[1];
    // Assigned nowhere in the SET list; RETURNING still reads it back.
    expect(sql).not.toMatch(/\burl\s*=/);
    expect(sql).toContain("RETURNING id, url, user_id");
    expect(params as unknown[]).not.toContain(
      "https://sandbox.vulnradar.dev/landing",
    );
  });

  it("returns false when the row already reached a terminal state (guard no-op)", async () => {
    mockUpdateResult({ rows: [], rowCount: 0 });

    const applied = await finalizeScanSuccess(5, {
      summary: {},
      findings: [],
      duration: 1,
      scannedAt: "2026-01-01T00:00:00.000Z",
      responseHeaders: {},
      resultMeta: {},
    });

    expect(applied).toBe(false);
  });

  it("upserts host_reputation from the RETURNING url once the row applies", async () => {
    mockUpdateResult({
      rows: [{ id: 5, url: "https://www.example.com/path" }],
      rowCount: 1,
    });
    // The upsert runs on the plain pool (fire-and-forget, outside the
    // transaction) -- the default mockResolvedValue from beforeEach answers it.

    await finalizeScanSuccess(5, {
      summary: { critical: 1, high: 0, medium: 0, low: 0, info: 0 },
      findings: [{ id: "a", severity: "critical", title: "SQL Injection" }],
      duration: 1234,
      scannedAt: "2026-01-01T00:00:00.000Z",
      responseHeaders: {},
      resultMeta: {},
    });

    expect(mockQuery).toHaveBeenCalledTimes(1);
    const [upsertSql, upsertParams] = mockQuery.mock.calls[0];
    expect(upsertSql).toContain("INSERT INTO host_reputation");
    expect(upsertSql).toContain("ON CONFLICT (host) DO UPDATE");
    // Normalized the same way storage/lookup always does: strip www,
    // collapse to the root domain.
    expect(upsertParams[0]).toBe("example.com");
    expect(upsertParams[4]).toBe(5);
  });

  // A CI run did not ask for AI; a scan started in the app keeps the feature.
  it.each([
    ["web", 1],
    ["api", 0],
  ])("asks AI for a tag on a %s scan %i time(s)", async (source, calls) => {
    mockSuggestTags.mockClear();
    mockUpdateResult({
      rows: [{ id: 5, url: "https://example.com", user_id: 42, source }],
      rowCount: 1,
    });

    await finalizeScanSuccess(5, {
      summary: { critical: 0, high: 0, medium: 1, low: 0, info: 0 },
      findings: [
        {
          id: "zz-unmatched",
          severity: "medium",
          title: "Zz unmatched",
          category: "zz",
        },
      ],
      duration: 1234,
      scannedAt: "2026-01-01T00:00:00.000Z",
      responseHeaders: {},
      resultMeta: {},
    });

    expect(mockClientQuery.mock.calls[1][0]).toMatch(/RETURNING .*\bsource\b/);
    expect(mockClientQuery.mock.calls[3][1]).toContain("Needs Hardening");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mockSuggestTags).toHaveBeenCalledTimes(calls);
  });

  it("saves auto tags from the RETURNING user_id once the row applies, on the same transactional client as the UPDATE", async () => {
    mockUpdateResult({
      rows: [{ id: 5, url: "https://example.com", user_id: 42 }],
      rowCount: 1,
    });
    // upsertHostReputation issues one plain pool.query call; the default
    // mockResolvedValue from beforeEach answers it.

    await finalizeScanSuccess(5, {
      summary: { critical: 1, high: 0, medium: 0, low: 0, info: 0 },
      findings: [
        {
          id: "a",
          severity: "critical",
          title: "SQL Injection",
          category: "code",
        },
      ],
      duration: 1234,
      scannedAt: "2026-01-01T00:00:00.000Z",
      responseHeaders: {},
      resultMeta: {},
    });

    // BEGIN, UPDATE, then the tags INSERT under its own savepoint, then
    // COMMIT -- all on the same client, so the INSERT commits atomically with
    // the status flip.
    expect(mockClientQuery.mock.calls.map(([sql]) => sqlHead(sql))).toEqual([
      "BEGIN",
      "UPDATE scan_history",
      "SAVEPOINT auto_tags_insert",
      "INSERT INTO scan_tags (scan_id, user_id, tag, source)",
      "RELEASE SAVEPOINT auto_tags_insert",
      "COMMIT",
    ]);
    const [tagsSql, tagsParams] = mockClientQuery.mock.calls[3];
    expect(tagsSql).toContain("'auto'");
    expect(tagsParams).toContain(5); // scanId
    expect(tagsParams).toContain(42); // user_id from RETURNING
    expect(tagsParams).toContain("Critical Exposure");
  });

  it("loads the promoted auto-tag rules BEFORE it takes a pool connection", async () => {
    // The deadlock this guards against needs a cache MISS to reproduce, so
    // force one. Re-loading here leaves the cache warm again, which is the
    // state every other test in this file is written against.
    invalidatePromotedRulesCache();
    mockPoolCallOrder.length = 0;
    mockUpdateResult({
      rows: [{ id: 5, url: "https://example.com", user_id: 42 }],
      rowCount: 1,
    });

    await finalizeScanSuccess(5, {
      summary: { critical: 1 },
      findings: [{ id: "a", severity: "critical", title: "SQL Injection" }],
      duration: 1234,
      scannedAt: "2026-01-01T00:00:00.000Z",
      responseHeaders: {},
      resultMeta: {},
    });

    const rulesAt = mockPoolCallOrder.findIndex((c) =>
      c.includes("promoted_auto_tag_rules"),
    );
    const connectAt = mockPoolCallOrder.indexOf("connect");
    expect(connectAt).toBeGreaterThanOrEqual(0);
    expect(
      rulesAt,
      `pool call order was: ${mockPoolCallOrder.map((c) => c.split("\n")[0]).join(" | ")}`,
    ).toBeGreaterThanOrEqual(0);
    // Strictly before: a rules SELECT issued after connect() is a second
    // connection requested while the transaction still holds the first.
    expect(rulesAt).toBeLessThan(connectAt);
  });

  it("does not save auto tags when the RETURNING row has no user_id", async () => {
    mockUpdateResult({
      rows: [{ id: 5, url: "https://example.com" }],
      rowCount: 1,
    });

    await finalizeScanSuccess(5, {
      summary: { critical: 1 },
      findings: [{ id: "a", severity: "critical", title: "SQL Injection" }],
      duration: 1234,
      scannedAt: "2026-01-01T00:00:00.000Z",
      responseHeaders: {},
      resultMeta: {},
    });

    // Only BEGIN, UPDATE, COMMIT -- no tags INSERT.
    expect(mockClientQuery).toHaveBeenCalledTimes(3);
    // ...and the host_reputation upsert (the only plain pool.query call).
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("does not touch host_reputation when the row was already terminal", async () => {
    mockUpdateResult({ rows: [], rowCount: 0 });

    await finalizeScanSuccess(5, {
      summary: {},
      findings: [],
      duration: 1,
      scannedAt: "2026-01-01T00:00:00.000Z",
      responseHeaders: {},
      resultMeta: {},
    });

    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("does not touch host_reputation when the returned row has no url (raw-IP or unusual target)", async () => {
    mockUpdateResult({ rows: [{ id: 5 }], rowCount: 1 });

    await finalizeScanSuccess(5, {
      summary: {},
      findings: [],
      duration: 1,
      scannedAt: "2026-01-01T00:00:00.000Z",
      responseHeaders: {},
      resultMeta: {},
    });

    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("does not touch host_reputation when the scan was marked private", async () => {
    mockUpdateResult({
      rows: [{ id: 5, url: "https://example.com", is_public: false }],
      rowCount: 1,
    });

    await finalizeScanSuccess(5, {
      summary: { critical: 1, high: 0, medium: 0, low: 0, info: 0 },
      findings: [{ id: "a", severity: "critical", title: "SQL Injection" }],
      duration: 1234,
      scannedAt: "2026-01-01T00:00:00.000Z",
      responseHeaders: {},
      resultMeta: {},
    });

    // upsertHostReputation (the only plain pool.query call) never fires
    // for a private scan.
    expect(mockQuery).not.toHaveBeenCalled();
  });

  // Anyone can scan any host as 'dns-only' or with one category picked, and
  // scans are public by default: the host's public verdict would be whatever
  // the last account to narrow it wanted.
  it.each([
    [
      "a target type the person chose",
      {
        target: { type: "dns-only", source: "user", label: "high" },
      },
    ],
    ["categories the person picked", { scanners: ["dns"] }],
  ])(
    "does not touch host_reputation for a scan narrowed by %s",
    async (_label, resultMeta) => {
      mockUpdateResult({
        rows: [{ id: 5, url: "https://example.com", is_public: true }],
        rowCount: 1,
      });

      await finalizeScanSuccess(5, {
        summary: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
        findings: [],
        duration: 1234,
        scannedAt: "2026-01-01T00:00:00.000Z",
        responseHeaders: {},
        resultMeta,
      });

      expect(mockQuery).not.toHaveBeenCalled();
    },
  );

  it("still writes host_reputation for a type the classifier detected with high confidence", async () => {
    mockUpdateResult({
      rows: [{ id: 5, url: "https://api.example.com", is_public: true }],
      rowCount: 1,
    });

    await finalizeScanSuccess(5, {
      summary: { critical: 0, high: 1, medium: 0, low: 0, info: 0 },
      findings: [{ id: "hsts-missing", severity: "high", title: "No HSTS" }],
      duration: 1234,
      scannedAt: "2026-01-01T00:00:00.000Z",
      responseHeaders: {},
      resultMeta: {
        target: { type: "rest-api", source: "detected", label: "high" },
      },
    });

    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(mockQuery.mock.calls[0][0]).toContain("INSERT INTO host_reputation");
  });

  it("rolls back and releases the client, then rethrows, when the UPDATE itself fails", async () => {
    mockClientQuery.mockResolvedValueOnce({}); // BEGIN
    mockClientQuery.mockRejectedValueOnce(new Error("db down")); // UPDATE

    await expect(
      finalizeScanSuccess(5, {
        summary: {},
        findings: [],
        duration: 1,
        scannedAt: "2026-01-01T00:00:00.000Z",
        responseHeaders: {},
        resultMeta: {},
      }),
    ).rejects.toThrow("db down");

    const rollbackCall = mockClientQuery.mock.calls.find(
      ([sql]) => sql === "ROLLBACK",
    );
    expect(rollbackCall).toBeDefined();
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  // A failed statement aborts a Postgres transaction, so swallowing the tag
  // INSERT's error was not enough: the COMMIT that followed became a ROLLBACK
  // and took the status flip with it, while this returned true. ref: bug-db-8
  it("rolls back only the tags when their INSERT fails, and still commits the completion", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockUpdateResult({
      rows: [{ id: 5, url: "https://example.com", user_id: 42 }],
      rowCount: 1,
    });
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (String(sql).includes("INSERT INTO scan_tags")) {
        throw new Error('new row violates check constraint "no_clean"');
      }
      return { rows: [], rowCount: 0 };
    });

    const applied = await finalizeScanSuccess(5, {
      summary: { critical: 1 },
      findings: [{ id: "a", severity: "critical", title: "SQL Injection" }],
      duration: 1234,
      scannedAt: "2026-01-01T00:00:00.000Z",
      responseHeaders: {},
      resultMeta: {},
    });

    expect(applied).toBe(true);
    expect(mockClientQuery.mock.calls.map(([sql]) => sqlHead(sql))).toEqual([
      "BEGIN",
      "UPDATE scan_history",
      "SAVEPOINT auto_tags_insert",
      "INSERT INTO scan_tags (scan_id, user_id, tag, source)",
      "ROLLBACK TO SAVEPOINT auto_tags_insert",
      "COMMIT",
    ]);
    errSpy.mockRestore();
  });

  it("fails loudly, rather than reporting success, when the database turned the COMMIT into a ROLLBACK", async () => {
    mockUpdateResult({ rows: [{ id: 5 }], rowCount: 1 });
    mockClientQuery.mockImplementation(async (sql: string) =>
      sql === "COMMIT"
        ? { command: "ROLLBACK", rows: [], rowCount: null }
        : { rows: [], rowCount: 0 },
    );

    // Thrown, so the job's own catch records the scan as failed. Returning
    // false would read as "already closed" and leave the row running.
    await expect(
      finalizeScanSuccess(5, {
        summary: {},
        findings: [],
        duration: 1,
        scannedAt: "2026-01-01T00:00:00.000Z",
        responseHeaders: {},
        resultMeta: {},
      }),
    ).rejects.toThrow(/rolled back/);
    expect(mockRelease).toHaveBeenCalledTimes(1);
    // Nothing after a completion that never happened.
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rolls the whole transaction back when even the savepoint cannot be restored", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockUpdateResult({
      rows: [{ id: 5, url: "https://example.com", user_id: 42 }],
      rowCount: 1,
    });
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (String(sql).includes("INSERT INTO scan_tags")) {
        throw new Error("tags failed");
      }
      if (String(sql).startsWith("ROLLBACK TO SAVEPOINT")) {
        throw new Error("connection terminated");
      }
      return { rows: [], rowCount: 0 };
    });

    await expect(
      finalizeScanSuccess(5, {
        summary: { critical: 1 },
        findings: [{ id: "a", severity: "critical", title: "SQL Injection" }],
        duration: 1234,
        scannedAt: "2026-01-01T00:00:00.000Z",
        responseHeaders: {},
        resultMeta: {},
      }),
    ).rejects.toThrow("connection terminated");
    const sent = mockClientQuery.mock.calls.map(([sql]) => sqlHead(sql));
    expect(sent).not.toContain("COMMIT");
    expect(sent[sent.length - 1]).toBe("ROLLBACK");
    errSpy.mockRestore();
  });

  // The executors redact before they call this, and nothing tested that the
  // value reaching the column was redacted, so dropping the call would have
  // stored the target's session cookies unnoticed. ref: tests-8
  it("persists the response headers with secrets redacted, whatever the caller passed", async () => {
    mockUpdateResult({
      rows: [{ id: 5, url: "https://www.example.com/", user_id: null }],
      rowCount: 1,
    });

    await finalizeScanSuccess(5, {
      summary: {},
      findings: [],
      duration: 1,
      scannedAt: "2026-01-01T00:00:00.000Z",
      responseHeaders: {
        "Set-Cookie": "session=abc123; HttpOnly",
        authorization: "Bearer live-token",
        "X-CSRF-Token": "csrf-value",
        server: "nginx",
      },
      resultMeta: {},
    });

    const [, params] = mockClientQuery.mock.calls[1];
    const stored = JSON.parse(params[5] as string);
    expect(stored).toEqual({
      "Set-Cookie": "[redacted]",
      authorization: "[redacted]",
      "X-CSRF-Token": "[redacted]",
      server: "nginx",
    });
    expect(params[5]).not.toContain("abc123");
    expect(params[5]).not.toContain("live-token");

    // The public host reputation cache gets the same redacted copy.
    const [upsertSql, upsertParams] = mockQuery.mock.calls[0];
    expect(upsertSql).toContain("INSERT INTO host_reputation");
    expect(upsertParams[6]).toBe(params[5]);
  });
});

describe("finalizeScanFailure", () => {
  it("writes failed status with the reason and returns true when applied", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 9 }], rowCount: 1 });

    const applied = await finalizeScanFailure(
      9,
      "Could not reach the target URL.",
    );

    expect(applied).toBe(true);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("status = 'failed'");
    expect(sql).toContain("status IN ('pending', 'running')");
    expect(params[0]).toBe("Could not reach the target URL.");
    expect(params[1]).toBe(9);
  });

  it("truncates an overlong reason", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 9 }], rowCount: 1 });
    const longReason = "x".repeat(5000);

    await finalizeScanFailure(9, longReason);

    const [, params] = mockQuery.mock.calls[0];
    expect((params[0] as string).length).toBe(2000);
  });

  it("returns false when the row already reached a terminal state", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    const applied = await finalizeScanFailure(9, "boom");
    expect(applied).toBe(false);
  });

  it("records the failure kind, defaulting to internal", async () => {
    // A caller that predates the column keeps meaning what it always meant:
    // the engine failed. Only a caller that knows better says otherwise.
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 9 }], rowCount: 1 });
    await finalizeScanFailure(9, "boom");
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("failure_kind = $3");
    expect(params[2]).toBe("internal");

    mockQuery.mockResolvedValueOnce({ rows: [{ id: 9 }], rowCount: 1 });
    await finalizeScanFailure(9, "Cancelled", "cancelled");
    expect(mockQuery.mock.calls[1][1][2]).toBe("cancelled");
  });

  // scanned_at is the finish time every list and the admin queue's 24h window
  // sort on. A failure left it at the INSERT default, so the queue dated every
  // failed scan from when it was queued and computed "ran 0.0s" from a
  // scanned_at that was never later than started_at.
  it("stamps scanned_at, so a failed scan is dated from when it failed", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 9 }], rowCount: 1 });
    await finalizeScanFailure(9, "boom");
    const [sql] = mockQuery.mock.calls[0];
    expect(sql).toContain("scanned_at = NOW()");
  });

  it("keeps the category a timed-out scan was in, and only for a timeout", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 9 }], rowCount: 1 });
    await finalizeScanFailure(
      9,
      "Scan exceeded the 300s time limit.",
      "timeout",
    );
    const [sql, params] = mockQuery.mock.calls[0];
    // Read from the row's own column in the same statement, before the live
    // column is cleared, and only when the kind says the scan hung.
    expect(sql).toContain("jsonb_build_object('timedOutIn', current_category)");
    expect(sql).toContain("$3::text = 'timeout'");
    expect(sql).toContain("current_category = NULL");
    expect(params[2]).toBe("timeout");
  });

  it("drops the in-progress findings preview whatever the kind", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 9 }], rowCount: 1 });
    await finalizeScanFailure(9, "boom");
    expect(mockQuery.mock.calls[0][0]).toContain("- 'partialFindings'");
  });
});

describe("recordScanFailure", () => {
  it("reports what it read off the row it closed", async () => {
    mockQuery.mockResolvedValueOnce({
      rowCount: 1,
      rows: [
        {
          id: 9,
          user_id: 42,
          source: "web",
          categories_completed: 4,
          categories_total: 12,
          timed_out_in: "headers",
        },
      ],
    });
    expect(
      await recordScanFailure(
        9,
        "Scan exceeded the 300s time limit.",
        "timeout",
      ),
    ).toEqual({
      userId: 42,
      source: "web",
      categoriesCompleted: 4,
      categoriesTotal: 12,
      timedOutIn: "headers",
    });
  });

  it("returns null when the row was already terminal", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    expect(await recordScanFailure(9, "boom")).toBeNull();
  });

  it("still counts as applied when the driver returns no row body", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 });
    expect(await recordScanFailure(9, "boom")).toEqual({
      userId: null,
      source: null,
      categoriesCompleted: null,
      categoriesTotal: null,
      timedOutIn: null,
    });
  });
});

describe("markScanRunning", () => {
  it("flips a pending row to running and says it did", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 });
    await expect(markScanRunning(3)).resolves.toBe(true);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("status = 'running'");
    expect(sql).toContain("status = 'pending'");
    expect(params).toEqual([3]);
  });

  // A queued bulk row cancelled after its 20-minute cancel flag lapsed was
  // still scanned in full: nothing told the runner the row was closed.
  // ref: bug-scan-13
  it("reports false when no pending row was there to flip", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    await expect(markScanRunning(3)).resolves.toBe(false);
  });

  it("does not throw on a query failure, logs it, and lets the scan run", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const boom = new Error("db down");
    mockQuery.mockRejectedValueOnce(boom);
    await expect(markScanRunning(3)).resolves.toBe(true);
    expect(errSpy).toHaveBeenCalledTimes(1);
    expect(errSpy.mock.calls[0]).toContain(boom);
    errSpy.mockRestore();
  });
});

/**
 * A row closed while still pending never ran, and its started_at is when it
 * was queued, so deriving duration from it recorded the queue wait as scan
 * time. History showed a bulk row that never started as having taken half an
 * hour. ref: bug-scan-15
 */
describe("duration of a scan closed before it ran", () => {
  const RUNNING_ONLY =
    /duration = CASE\s+WHEN (sh\.)?status = 'running' THEN COALESCE\(\s+\(EXTRACT\(EPOCH FROM \(NOW\(\) - (sh\.)?started_at\)\) \* 1000\)::INTEGER,\s+(sh\.)?duration\s+\)\s+ELSE 0\s+END/;

  it("recordScanFailure counts from started_at only for a running row", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 9 }], rowCount: 1 });
    await recordScanFailure(9, "Not run", "internal");
    expect(mockQuery.mock.calls[0][0]).toMatch(RUNNING_ONLY);
  });

  it("sweepStaleScans counts from started_at only for a running row", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    await sweepStaleScans("periodic");
    expect(mockQuery.mock.calls[0][0]).toMatch(RUNNING_ONLY);
  });
});

describe("sweepStaleScans", () => {
  it("fails stale pending/running rows and returns the rows it closed", async () => {
    const swept = [
      {
        id: 1,
        user_id: 4,
        url: "https://a.example/",
        source: "web",
        current_category: "headers",
        started_at: "2026-08-13T10:00:00.000Z",
      },
      {
        id: 2,
        user_id: 5,
        url: "https://b.example/",
        source: "api",
        current_category: null,
        started_at: null,
      },
    ];
    mockQuery.mockResolvedValueOnce({ rows: swept, rowCount: 2 });

    const rows = await sweepStaleScans("periodic");

    // The rows, not a count: a count says THAT scans went stale, and the
    // operator has to start from which.
    expect(rows).toEqual(swept);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("status = 'failed'");
    expect(sql).toContain("WHERE status IN ('pending', 'running')");
    // The category it had reported, read before the UPDATE clears it.
    expect(sql).toContain("stale.current_category");
    expect(sql).toContain("scanned_at = NOW()");
    // Bounded by age, not by scan id. The previous form of this test asserted
    // the statement took no parameters at all, which pinned the bug: an
    // unbounded sweep fails the scans a CONCURRENT instance is still running
    // during a rolling deploy, and finalizeScanSuccess then matches nothing.
    expect(sql).toContain(
      "COALESCE(started_at, scanned_at, TIMESTAMP 'epoch')",
    );
    expect(sql).toContain("NOW() - ($1 || ' seconds')::interval");
    expect((params as unknown[])[0]).toBe(String(900 * 2));
  });

  // Only the boot sweep can honestly say a restart happened. The timer and the
  // admin button close a scan in a process that was up the whole time, and
  // telling that owner "a server restart" sent them looking for an outage.
  it("says a restart interrupted the scan only when the boot sweep ran", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    await sweepStaleScans("boot");
    const [, bootParams] = mockQuery.mock.calls[0];
    expect(bootParams[1]).toBe(
      "Scan interrupted by a server restart. Please run it again.",
    );
    expect(bootParams[2]).toBe("interrupted");
  });

  it.each(["periodic", "admin"] as const)(
    "closes a scan as stale, with no restart claimed, when the %s sweep ran",
    async (trigger) => {
      mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
      await sweepStaleScans(trigger);
      const [, params] = mockQuery.mock.calls[0];
      expect(params[1]).toBe(
        "The scan stopped responding and was closed. Please run it again.",
      );
      expect(params[1]).not.toMatch(/restart/i);
      expect(params[2]).toBe("stale");
    },
  );

  it("sizes the age guard at twice the longest configured budget", async () => {
    mockGetSettings.mockResolvedValue({
      SCAN_TIMEOUT_SECONDS: 1800,
      CRAWL_SCAN_TIMEOUT_SECONDS: 600,
      BULK_SCAN_TIMEOUT_SECONDS: 900,
    });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    await sweepStaleScans("boot");

    // the single scan budget wins here, not the crawl one
    expect(mockQuery.mock.calls[0][1][0]).toBe(String(1800 * 2));
  });

  it("never drops below the fifteen-minute floor", async () => {
    mockGetSettings.mockResolvedValue({
      SCAN_TIMEOUT_SECONDS: 30,
      CRAWL_SCAN_TIMEOUT_SECONDS: 60,
      BULK_SCAN_TIMEOUT_SECONDS: 90,
    });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    await sweepStaleScans("boot");

    // 60 * 2 = 120s would sweep a scan a healthy instance is still running
    expect(mockQuery.mock.calls[0][1][0]).toBe(String(15 * 60));
  });

  // A bulk batch writes all its rows 'pending' up front and drains them for
  // up to its own budget; a guard that ignored that budget failed the tail of
  // a long batch as "interrupted by a server restart".
  it("counts the bulk budget, which can be the longest", async () => {
    mockGetSettings.mockResolvedValue({
      SCAN_TIMEOUT_SECONDS: 300,
      CRAWL_SCAN_TIMEOUT_SECONDS: 900,
      BULK_SCAN_TIMEOUT_SECONDS: 3600,
    });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    await sweepStaleScans("boot");

    expect(mockQuery.mock.calls[0][1][0]).toBe(String(3600 * 2));
  });

  it("returns no rows when nothing was stale", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    expect(await sweepStaleScans("periodic")).toEqual([]);
  });
});

/**
 * The write that records a failure, for callers that cannot throw.
 *
 * Seven call sites wrote `.catch(() => {})` and none logged. Not throwing is
 * right at every one; not logging left a scan stuck `pending`/`running` with
 * no trace anywhere of why the write that would have marked it failed did
 * not. This UPDATE is most likely to reject exactly when the database is
 * unhealthy, which is the same moment a scan is most likely to be stuck.
 */
describe("finalizeScanFailureQuietly", () => {
  it("does not reject when the underlying write does", async () => {
    mockQuery.mockRejectedValueOnce(new Error("connection terminated"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    // The watchdog calls this from a setTimeout with no handler above it, so
    // a rejection here would surface as an unhandled rejection and, on Node's
    // default, take the whole persistent process down.
    await expect(finalizeScanFailureQuietly(7, "Timed out")).resolves.toBe(
      undefined,
    );
    spy.mockRestore();
  });

  it("says which scan, and why it was being failed, and what went wrong", async () => {
    const boom = new Error("connection terminated");
    mockQuery.mockRejectedValueOnce(boom);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await finalizeScanFailureQuietly(7, "Timed out");
    expect(spy).toHaveBeenCalledTimes(1);
    const [message, context, err] = spy.mock.calls[0];
    // All three, because the stale-scan sweep can already tell an admin that
    // a scan is stale; what it cannot tell them is this. The id rides in the
    // context object (STYLE.md, Logging) and the Error is passed as itself, so
    // the stack survives into system_error_logs.
    expect(String(message)).toContain("Timed out");
    expect(context).toMatchObject({ scanId: 7 });
    expect(err).toBe(boom);
    spy.mockRestore();
  });

  it("stays silent when the write succeeds", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 7 }], rowCount: 1 });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await finalizeScanFailureQuietly(7, "Timed out");
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("passes the failure kind through to the write", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 7 }], rowCount: 1 });
    await finalizeScanFailureQuietly(7, "Timed out", "timeout");
    expect(mockQuery.mock.calls[0][1][2]).toBe("timeout");
  });

  it("stays silent when the row was already terminal", async () => {
    // A no-op is a normal outcome, not an error: the guard is
    // `WHERE status IN ('pending','running')`, so a watchdog racing a real
    // completion loses and that is the design.
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await finalizeScanFailureQuietly(7, "Timed out");
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
