/**
 * Tests for the bulk batch drain (lib/scanner/execute-bulk-scan.ts).
 *
 * Every row handed to runBulkBatch already exists as 'pending', so the
 * property that matters most here is that no row is ever left in that state:
 * a row that neither runs nor gets failed holds a concurrency slot and shows
 * as a stuck scan on the owner's dashboard until the next restart sweeps it.
 * ref: AUDIT-011#drift-06
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const mockExecuteScan = vi.fn();
vi.mock("@/lib/scanner/execute-scan", () => ({
  executeScan: (...args: unknown[]) => mockExecuteScan(...args),
}));

const mockFinalizeScanFailure = vi.fn();
vi.mock("@/lib/scanner/scan-jobs", () => ({
  finalizeScanFailureQuietly: (...args: unknown[]) =>
    mockFinalizeScanFailure(...args),
}));

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockSendNotificationEmail = vi.fn();
vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: (...args: unknown[]) =>
    mockSendNotificationEmail(...args),
}));

const mockReleaseBulkWaiting = vi.fn();
vi.mock("@/lib/rate-limiting/concurrent-scans", () => ({
  releaseBulkWaiting: (...args: unknown[]) => mockReleaseBulkWaiting(...args),
}));

const { runBulkBatch } = await import("@/lib/scanner/execute-bulk-scan");

const SUMMARY = { critical: 1, high: 0, medium: 2, low: 0, info: 0, total: 3 };

/** Answers the summary's two reads: the batch's rows, then the owner's email. */
function answerSummaryQueries(
  rows: { scanId: number; url: string; status: string; summary: unknown }[],
) {
  mockQuery.mockImplementation(async (sql: string) =>
    sql.includes("FROM users")
      ? { rows: [{ email: "owner@example.com" }] }
      : { rows },
  );
}

function queuedScan(scanId: number, url: string) {
  return {
    scanId,
    url,
    normalizedUrl: url,
    protocolType: "http" as const,
    isRawIpTarget: false,
    categoriesTotal: 5,
  };
}

beforeEach(() => {
  mockExecuteScan.mockReset();
  mockExecuteScan.mockResolvedValue(undefined);
  mockFinalizeScanFailure.mockReset();
  mockFinalizeScanFailure.mockResolvedValue(true);
  mockQuery.mockReset();
  mockQuery.mockResolvedValue({ rows: [] });
  mockSendNotificationEmail.mockReset();
  mockSendNotificationEmail.mockResolvedValue(true);
  mockReleaseBulkWaiting.mockReset();
});

describe("runBulkBatch", () => {
  it("runs every queued URL through executeScan, one at a time, in order", async () => {
    const order: number[] = [];
    let running = 0;
    let maxConcurrent = 0;
    mockExecuteScan.mockImplementation(async (params: { scanId: number }) => {
      running++;
      maxConcurrent = Math.max(maxConcurrent, running);
      order.push(params.scanId);
      await Promise.resolve();
      running--;
    });

    await runBulkBatch({
      scans: [
        queuedScan(1, "https://one.example.com/"),
        queuedScan(2, "https://two.example.com/"),
        queuedScan(3, "https://three.example.com/"),
      ],
      authedUserId: 42,
      timeoutSeconds: 1800,
    });

    expect(order).toEqual([1, 2, 3]);
    // Sequential on purpose: this process has no job queue, so a batch of 100
    // must never become 100 concurrent scans.
    expect(maxConcurrent).toBe(1);
    expect(mockFinalizeScanFailure).not.toHaveBeenCalled();
  });

  it("passes each scan's own execution parameters through unchanged", async () => {
    await runBulkBatch({
      scans: [queuedScan(7, "https://example.com/")],
      authedUserId: 42,
      timeoutSeconds: 1800,
    });

    expect(mockExecuteScan).toHaveBeenCalledWith({
      scanId: 7,
      url: "https://example.com/",
      normalizedUrl: "https://example.com/",
      protocolType: "http",
      isRawIpTarget: false,
      selectedScanners: null,
      authedUserId: 42,
      categoriesTotal: 5,
      silenceRoutineEmail: true,
    });
  });

  it("runs every queued scan with the default scanners, whatever a queued entry carries", async () => {
    const withProbes = {
      ...queuedScan(1, "https://a.example.com/"),
      scanners: ["active-probes"],
    };
    await runBulkBatch({
      scans: [withProbes, queuedScan(2, "https://b.example.com/")],
      authedUserId: 42,
      timeoutSeconds: 1800,
    });

    expect(mockExecuteScan).toHaveBeenCalledTimes(2);
    for (const [args] of mockExecuteScan.mock.calls) {
      expect(args.selectedScanners).toBeNull();
    }
  });

  it("keeps going when one URL's dispatch throws, and closes that row out as failed", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    mockExecuteScan
      .mockRejectedValueOnce(new Error("settings unavailable"))
      .mockResolvedValueOnce(undefined);

    await runBulkBatch({
      scans: [
        queuedScan(1, "https://one.example.com/"),
        queuedScan(2, "https://two.example.com/"),
      ],
      authedUserId: 42,
      timeoutSeconds: 1800,
    });

    expect(mockExecuteScan).toHaveBeenCalledTimes(2);
    expect(mockFinalizeScanFailure).toHaveBeenCalledWith(
      1,
      "settings unavailable",
    );
    consoleErrorSpy.mockRestore();
  });

  // The dispatch catch used to log only error.message, so the stack was gone
  // and the line named neither the scan, the user nor the URL.
  it("logs a dispatch failure with the Error itself and the ids that find the row", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const boom = new Error("settings unavailable");
    mockExecuteScan.mockRejectedValueOnce(boom);

    await runBulkBatch({
      scans: [queuedScan(9, "https://nine.example.com/")],
      authedUserId: 42,
      timeoutSeconds: 1800,
      source: "api",
    });

    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
    const [message, context, err] = consoleErrorSpy.mock.calls[0];
    expect(String(message)).toContain("[scan]");
    expect(context).toEqual({
      scanId: 9,
      userId: 42,
      source: "api",
      url: "https://nine.example.com/",
    });
    expect(err).toBe(boom);
    consoleErrorSpy.mockRestore();
  });

  it("tells executeScan how the batch was started", async () => {
    await runBulkBatch({
      scans: [queuedScan(7, "https://example.com/")],
      authedUserId: 42,
      timeoutSeconds: 1800,
      source: "api",
    });

    expect(mockExecuteScan.mock.calls[0][0].source).toBe("api");
  });

  it("records not_run, with the stopped-batch wording, when the loop dies for a reason other than the clock", async () => {
    // Only reachable when something between rows throws; the deadline is far
    // away, so the reason must not claim a time limit.
    let calls = 0;
    mockExecuteScan.mockImplementation(async () => {
      calls++;
    });
    const scans = [
      queuedScan(1, "https://one.example.com/"),
      queuedScan(2, "https://two.example.com/"),
    ];
    // A getter that throws on the second element stops the for-of loop.
    const throwing = new Proxy(scans, {
      get(target, prop, receiver) {
        if (prop === Symbol.iterator) {
          return function* () {
            yield target[0];
            throw new Error("iterator exploded");
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    await expect(
      runBulkBatch({
        scans: throwing,
        authedUserId: 42,
        timeoutSeconds: 1800,
      }),
    ).rejects.toThrow("iterator exploded");

    expect(calls).toBe(1);
    expect(mockFinalizeScanFailure).toHaveBeenCalledWith(
      2,
      "The bulk scan batch this URL belonged to stopped before it ran.",
      "not_run",
    );
  });

  it("stops at the batch deadline and fails every URL that never ran", async () => {
    // A zero-second budget is already past its deadline on the first check, so
    // nothing runs and all three rows have to be closed out.
    await runBulkBatch({
      scans: [
        queuedScan(1, "https://one.example.com/"),
        queuedScan(2, "https://two.example.com/"),
        queuedScan(3, "https://three.example.com/"),
      ],
      authedUserId: 42,
      timeoutSeconds: 0,
    });

    expect(mockExecuteScan).not.toHaveBeenCalled();
    expect(mockFinalizeScanFailure).toHaveBeenCalledTimes(3);
    for (const scanId of [1, 2, 3]) {
      // not_run: the row never started, so it is not an engine failure.
      expect(mockFinalizeScanFailure).toHaveBeenCalledWith(
        scanId,
        expect.stringMatching(/exceeded its 0s time limit/),
        "not_run",
      );
    }
  });

  it("leaves no row pending when the loop itself throws", async () => {
    // This used to drive the close-out call into rejecting, because the
    // tolerance lived in a `.catch(() => {})` right here. It lives in
    // finalizeScanFailureQuietly now, which never rejects and logs instead,
    // and tests/lib/scanner/scan-jobs.test.ts pins that. What is left for
    // this suite to prove is the part that is actually this module's job:
    // a throwing executeScan does not leave scan_history holding a row at
    // 'pending' forever.
    mockExecuteScan.mockImplementation(async () => {
      throw new Error("boom");
    });

    await expect(
      runBulkBatch({
        scans: [queuedScan(1, "https://one.example.com/")],
        authedUserId: 42,
        timeoutSeconds: 1800,
      }),
    ).resolves.toBeUndefined();

    expect(mockFinalizeScanFailure).toHaveBeenCalledWith(1, expect.any(String));
  });

  it("silences the per-URL routine email on every scan of the batch", async () => {
    await runBulkBatch({
      scans: [
        queuedScan(1, "https://one.example.com/"),
        queuedScan(2, "https://two.example.com/"),
      ],
      authedUserId: 42,
      timeoutSeconds: 1800,
    });

    for (const [params] of mockExecuteScan.mock.calls) {
      expect(params.silenceRoutineEmail).toBe(true);
    }
  });

  it("releases each row from the limiter's waiting set as its turn comes, and the rest at the end", async () => {
    const releasedBeforeRun: number[][] = [];
    mockExecuteScan.mockImplementation(async () => {
      releasedBeforeRun.push(
        mockReleaseBulkWaiting.mock.calls.map((c) => c[0][0]),
      );
    });

    await runBulkBatch({
      scans: [
        queuedScan(1, "https://one.example.com/"),
        queuedScan(2, "https://two.example.com/"),
      ],
      authedUserId: 42,
      timeoutSeconds: 1800,
    });

    // Row 2 is still waiting while row 1 runs.
    expect(releasedBeforeRun).toEqual([[1], [1, 2]]);
    expect(mockReleaseBulkWaiting).toHaveBeenLastCalledWith([1, 2]);
  });

  it("releases rows that never ran when the batch deadline passes", async () => {
    await runBulkBatch({
      scans: [queuedScan(1, "https://one.example.com/")],
      authedUserId: 42,
      timeoutSeconds: 0,
    });

    expect(mockReleaseBulkWaiting).toHaveBeenCalledWith([1]);
  });
});

describe("runBulkBatch summary email", () => {
  it("sends one summary for the batch, after every row is settled", async () => {
    answerSummaryQueries([
      {
        scanId: 1,
        url: "https://one.example.com/",
        status: "completed",
        summary: SUMMARY,
      },
      {
        scanId: 2,
        url: "https://two.example.com/",
        status: "failed",
        summary: {},
      },
    ]);

    await runBulkBatch({
      scans: [
        queuedScan(1, "https://one.example.com/"),
        queuedScan(2, "https://two.example.com/"),
      ],
      authedUserId: 42,
      timeoutSeconds: 1800,
    });

    expect(mockSendNotificationEmail).toHaveBeenCalledTimes(1);
    const [arg] = mockSendNotificationEmail.mock.calls[0];
    expect(arg).toMatchObject({
      userId: 42,
      userEmail: "owner@example.com",
      type: "scan_complete",
    });
    expect(arg.emailContent.template).toBe("bulkScanComplete");
    expect(arg.emailContent.text).toContain("1 of 2 URLs scanned");
    expect(arg.emailContent.text).toContain(
      "https://one.example.com/ (3 findings)",
    );
    expect(arg.emailContent.text).toContain(
      "https://two.example.com/ (did not finish)",
    );
  });

  it("sends nothing when no URL completed", async () => {
    answerSummaryQueries([
      {
        scanId: 1,
        url: "https://one.example.com/",
        status: "failed",
        summary: {},
      },
    ]);

    await runBulkBatch({
      scans: [queuedScan(1, "https://one.example.com/")],
      authedUserId: 42,
      timeoutSeconds: 1800,
    });

    expect(mockSendNotificationEmail).not.toHaveBeenCalled();
  });

  it("never rejects when the summary cannot be built or sent", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    mockQuery.mockRejectedValue(new Error("db down"));

    await expect(
      runBulkBatch({
        scans: [queuedScan(1, "https://one.example.com/")],
        authedUserId: 42,
        timeoutSeconds: 1800,
      }),
    ).resolves.toBeUndefined();

    expect(mockSendNotificationEmail).not.toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });
});
