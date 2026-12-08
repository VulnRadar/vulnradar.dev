/**
 * The scan status poll loop (app/dashboard/poll-scan-status.ts).
 *
 * This is the piece of the scanning flow with real logic in it: a retry
 * budget that has to tell a dropped request apart from a failed scan, a
 * per-request deadline for a request that hangs without erroring, abort
 * handling for a cancelled or navigated-away-from scan, and the adaptive
 * interval that decides how soon to look again. It had no tests at all
 * (AUDIT-014#scanui-09), because it lived inside the dashboard page and
 * could not be imported without the whole component tree.
 *
 * Real timers with a tiny pollIntervalMs rather than fake ones: the loop
 * awaits a fetch between every sleep, so a fake clock has to be advanced
 * from outside an async loop it cannot see into, and the resulting tests
 * assert scheduling rather than behaviour. The delay policy itself is a
 * pure function (nextPollDelayMs) and is tested directly below.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  pollScanStatus,
  PollAbortedError,
  PollGaveUpError,
  maxWaitMs,
  nextPollDelayMs,
  type ScanProgressState,
} from "@/app/dashboard/poll-scan-status";
import { API } from "@/lib/config/client-constants";

/** A poll interval short enough that a multi-iteration test stays quick. */
const FAST = 5;

/** The 32 character public id v4 keys a scan by. */
const ID = "a1b2c3d4e5f60718293a4b5c6d7e8f90";

function jsonResponse(body: Record<string, unknown>, ok = true, status = 200) {
  return {
    ok,
    status,
    json: async () => body,
  } as unknown as Response;
}

/** Queues one response (or thrown error) per call, in order. */
function fetchSequence(items: (Response | Error)[]) {
  let i = 0;
  return vi.fn(async () => {
    const item = items[Math.min(i, items.length - 1)];
    i++;
    if (item instanceof Error) throw item;
    return item;
  });
}

const originalFetch = globalThis.fetch;

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("pollScanStatus", () => {
  it("polls the status route with the scan's public id", async () => {
    const fetchMock = fetchSequence([jsonResponse({ status: "completed" })]);
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await pollScanStatus(ID, 5000, undefined, FAST);

    expect(fetchMock.mock.calls[0]).toEqual([
      API.SCAN_STATUS(ID),
      expect.anything(),
    ]);
  });

  it("returns as soon as the scan reports completed", async () => {
    const fetchMock = fetchSequence([
      jsonResponse({ status: "completed", result: { url: "https://a.test" } }),
    ]);
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const data = await pollScanStatus(ID, 5000, undefined, FAST);

    expect(data.status).toBe("completed");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns a failed scan rather than treating it as a poll error", async () => {
    globalThis.fetch = fetchSequence([
      jsonResponse({
        status: "failed",
        errorMessage: "DNS lookup failed",
        failureKind: "target_unreachable",
      }),
    ]) as unknown as typeof fetch;

    const data = await pollScanStatus(ID, 5000, undefined, FAST);

    expect(data.status).toBe("failed");
    expect(data.errorMessage).toBe("DNS lookup failed");
    expect(data.failureKind).toBe("target_unreachable");
  });

  it("keeps polling while the scan is still running", async () => {
    const fetchMock = fetchSequence([
      jsonResponse({ status: "pending" }),
      jsonResponse({ status: "running" }),
      jsonResponse({ status: "completed" }),
    ]);
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const data = await pollScanStatus(ID, 5000, undefined, FAST);

    expect(data.status).toBe("completed");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("reports the server's own progress counters, defaulting the missing ones", async () => {
    globalThis.fetch = fetchSequence([
      jsonResponse({
        status: "running",
        currentCategory: "headers",
        categoriesCompleted: 3,
        categoriesTotal: 20,
      }),
      jsonResponse({ status: "completed" }),
    ]) as unknown as typeof fetch;

    const progress: unknown[] = [];
    await pollScanStatus(ID, 5000, (p) => progress.push(p), FAST);

    expect(progress[0]).toEqual({
      currentCategory: "headers",
      categoriesCompleted: 3,
      categoriesTotal: 20,
      partialFindings: [],
    });
    // A terminal response that carries no counters must not report NaN.
    expect(progress[1]).toEqual({
      currentCategory: null,
      categoriesCompleted: 0,
      categoriesTotal: 0,
      partialFindings: [],
    });
  });

  it("survives isolated failures: the strike count resets on any success", async () => {
    // Five failures, a success, then five more. Six *consecutive* failures
    // is the give-up threshold, so this must still finish rather than
    // abandoning a scan that is running perfectly well server-side.
    const fetchMock = fetchSequence([
      new Error("network"),
      new Error("network"),
      new Error("network"),
      new Error("network"),
      new Error("network"),
      jsonResponse({ status: "running" }),
      new Error("network"),
      new Error("network"),
      jsonResponse({ status: "completed" }),
    ]);
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const data = await pollScanStatus(ID, 10_000, undefined, FAST);

    expect(data.status).toBe("completed");
  });

  it("gives up after six consecutive failures, and says the scan is still running", async () => {
    globalThis.fetch = fetchSequence([
      new Error("network"),
    ]) as unknown as typeof fetch;

    await expect(pollScanStatus(ID, 10_000, undefined, FAST)).rejects.toThrow(
      /still running/i,
    );
  });

  describe("while the browser is offline", () => {
    let online = false;
    const events = new EventTarget();
    const goOnline = () => {
      online = true;
      events.dispatchEvent(new Event("online"));
    };

    beforeEach(() => {
      online = false;
      vi.stubGlobal("navigator", {
        get onLine() {
          return online;
        },
      });
      vi.stubGlobal("window", events);
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("waits for the connection instead of giving up on a scan that is still running", async () => {
      // A Wi-Fi drop used to spend the six-strike budget in about twelve
      // seconds and end the tracking for a scan that then finished normally.
      const fetchMock = vi.fn(async () => {
        if (!online) throw new TypeError("Failed to fetch");
        return jsonResponse({
          status: "completed",
          result: { url: "https://a.test" },
        });
      });
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const polled = pollScanStatus(ID, 10_000, undefined, FAST);
      // Long enough for many more than six strikes at this interval.
      await new Promise((resolve) => setTimeout(resolve, 100));
      goOnline();

      await expect(polled).resolves.toMatchObject({ status: "completed" });
      // One attempt that found the device offline, then one after it came
      // back: nothing is sent while there is no connection to send it on.
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("still stops at once when the scan is cancelled while offline", async () => {
      globalThis.fetch = vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }) as unknown as typeof fetch;
      const controller = new AbortController();

      const polled = pollScanStatus(
        ID,
        10_000,
        undefined,
        FAST,
        controller.signal,
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
      controller.abort();

      await expect(polled).rejects.toBeInstanceOf(PollAbortedError);
    });
  });

  it("treats a non-ok status response as a failed poll, not a failed scan", async () => {
    globalThis.fetch = fetchSequence([
      jsonResponse({ status: "running" }, false, 502),
    ]) as unknown as typeof fetch;

    await expect(pollScanStatus(ID, 10_000, undefined, FAST)).rejects.toThrow(
      /still running/i,
    );
  });

  it("throws PollAbortedError immediately when the caller's signal is already aborted", async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const controller = new AbortController();
    controller.abort();

    await expect(
      pollScanStatus(ID, 5000, undefined, FAST, controller.signal),
    ).rejects.toBeInstanceOf(PollAbortedError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("throws PollAbortedError, not the give-up message, when aborted mid-request", async () => {
    const controller = new AbortController();
    globalThis.fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      // A real fetch rejects when its signal aborts; the loop must read that
      // as "the user cancelled", not as one more network strike.
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new Error("aborted")),
        );
        setTimeout(() => controller.abort(), 1);
      });
    }) as unknown as typeof fetch;

    await expect(
      pollScanStatus(ID, 5000, undefined, FAST, controller.signal),
    ).rejects.toBeInstanceOf(PollAbortedError);
  });

  it("aborts a request that hangs past its own deadline instead of stalling forever", async () => {
    let started = 0;
    globalThis.fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      started++;
      // Never resolves on its own. Only the loop's per-request deadline can
      // end it, which is the whole point: a hung request throws nothing, so
      // without the deadline the retry budget never fires.
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new Error("deadline")),
        );
      });
    }) as unknown as typeof fetch;

    await expect(pollScanStatus(ID, 10_000, undefined, FAST)).rejects.toThrow(
      /still running/i,
    );
    // Six strikes, so six requests were started and each was cut off.
    expect(started).toBe(6);
  });

  it("stops at maxWaitMs with a message that points at history", async () => {
    globalThis.fetch = fetchSequence([
      jsonResponse({ status: "running" }),
    ]) as unknown as typeof fetch;

    await expect(pollScanStatus(ID, 30, undefined, FAST)).rejects.toThrow(
      /taking longer than expected/i,
    );
  });

  it("tells the dashboard it stopped waiting, as opposed to the scan failing", async () => {
    // The page draws a calm "still running, it will be in History" state for
    // this and a failure screen for everything else, so the two give-up paths
    // have to be distinguishable from an ordinary Error without reading prose.
    globalThis.fetch = fetchSequence([
      jsonResponse({ status: "running" }),
    ]) as unknown as typeof fetch;
    const timedOut = await pollScanStatus(ID, 30, undefined, FAST).catch(
      (e) => e,
    );
    expect(timedOut).toBeInstanceOf(PollGaveUpError);
    expect(timedOut.reason).toBe("timeout");

    globalThis.fetch = fetchSequence([
      new Error("network"),
    ]) as unknown as typeof fetch;
    const lost = await pollScanStatus(ID, 10_000, undefined, FAST).catch(
      (e) => e,
    );
    expect(lost).toBeInstanceOf(PollGaveUpError);
    expect(lost.reason).toBe("connection");
  });

  it("does not report a cancel as the client giving up", async () => {
    const controller = new AbortController();
    controller.abort();
    globalThis.fetch = vi.fn() as unknown as typeof fetch;
    const err = await pollScanStatus(
      ID,
      5000,
      undefined,
      FAST,
      controller.signal,
    ).catch((e) => e);
    expect(err).toBeInstanceOf(PollAbortedError);
    expect(err).not.toBeInstanceOf(PollGaveUpError);
  });

  it("forwards the findings the status route has been streaming all along", async () => {
    // The server has reported these per finished check family since progress
    // tracking landed; this loop never declared the field, so the only thing
    // a three-minute crawl could show was a counter.
    globalThis.fetch = fetchSequence([
      jsonResponse({
        status: "running",
        categoriesCompleted: 2,
        categoriesTotal: 17,
        partialFindings: [
          { severity: "high", title: "Missing HSTS" },
          { severity: "bogus", title: "Dropped" },
        ],
      }),
      jsonResponse({ status: "completed", result: { url: "https://a.test" } }),
    ]) as unknown as typeof fetch;

    const seen: ScanProgressState[] = [];
    await pollScanStatus(ID, 5000, (p) => seen.push(p), FAST);

    expect(seen[0].partialFindings).toEqual([
      { severity: "high", title: "Missing HSTS" },
    ]);
  });

  it("reports an empty findings list rather than undefined before anything is found", async () => {
    globalThis.fetch = fetchSequence([
      jsonResponse({ status: "completed", result: { url: "https://a.test" } }),
    ]) as unknown as typeof fetch;

    const seen: ScanProgressState[] = [];
    await pollScanStatus(ID, 5000, (p) => seen.push(p), FAST);

    expect(seen[0].partialFindings).toEqual([]);
  });
});

describe("nextPollDelayMs", () => {
  it("polls fast for the first couple of seconds, for a result that is effectively immediate", () => {
    expect(nextPollDelayMs(0, false, 2000)).toBe(500);
    expect(nextPollDelayMs(2499, false, 2000)).toBe(500);
  });

  it("drops back to the configured interval once past that window", () => {
    expect(nextPollDelayMs(2500, false, 2000)).toBe(2000);
    expect(nextPollDelayMs(60_000, false, 2000)).toBe(2000);
  });

  it("tightens up again once the server reports the final check family", () => {
    // This is the window the result actually lands in, and a flat interval
    // spent up to a full 2s of it showing a progress bar for a finished scan.
    expect(nextPollDelayMs(60_000, true, 2000)).toBe(500);
  });

  it("never polls faster than a deployment's own configured interval", () => {
    // A self-host that sets a deliberately long interval is not overridden,
    // and one that sets a short one is not slowed down.
    expect(nextPollDelayMs(0, false, 200)).toBe(200);
    expect(nextPollDelayMs(60_000, true, 200)).toBe(200);
  });
});

describe("maxWaitMs", () => {
  it("is the server's budget plus a minute, so the client never gives up first", () => {
    // The defaults: a 300s scan watchdog and a 900s crawl watchdog.
    expect(maxWaitMs(300)).toBe(360_000);
    expect(maxWaitMs(900)).toBe(960_000);
  });

  it("follows a raised budget instead of a fixed 6 or 16 minutes", () => {
    // An admin who raises the crawl budget to an hour must not have the
    // dashboard call a still-running crawl failed at the sixteen minute mark.
    expect(maxWaitMs(3600)).toBeGreaterThan(16 * 60 * 1000);
    expect(maxWaitMs(3600)).toBe(3_660_000);
  });
});
