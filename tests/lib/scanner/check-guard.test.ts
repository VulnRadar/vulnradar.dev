import vm from "node:vm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CheckClock,
  CHECK_TIME_LIMIT_MS,
  guardedCheck,
  PAGE_TIME_LIMIT_MS,
  wasCutOff,
} from "@/lib/scanner/check-guard";
import type { PathProbeCheck, ProbeResponse } from "@/lib/scanner/packs/types";

/**
 * Every check has a time limit, and a stopped check never reads as clean.
 */

const extraChecks = vi.hoisted(() => ({
  list: [] as unknown[],
  category: "headers",
}));
vi.mock("@/lib/scanner/registry", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/scanner/registry")>();
  return {
    ...actual,
    getChecksByCategory: (categories: string[]) => {
      const real = actual.getChecksByCategory(categories as never);
      return categories.includes(extraChecks.category)
        ? [...(extraChecks.list as typeof real), ...real]
        : real;
    },
  };
});

const mockSafeFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/scanner/safe-fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/scanner/safe-fetch")>()),
  safeFetch: mockSafeFetch,
}));

const slowDetector = vi.hoisted(() => ({ on: false }));
vi.mock("@/lib/scanner/checks/secrets-extended", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/lib/scanner/checks/secrets-extended")
    >();
  return {
    ...actual,
    detectors: new Proxy(actual.detectors, {
      get: (target, id: string) =>
        slowDetector.on && id === "secret-aws-access-key-id"
          ? () => neverEnds()
          : target[id],
    }),
  };
});

const { runSyncChecks, runSyncChecksYielding } =
  await import("@/lib/scanner/engine");
const { indexOfText } = await import("@/lib/scanner/_helpers");
const { runPathProbes } = await import("@/lib/scanner/probe-runner");
const { findScriptSecrets } = await import("@/lib/scanner/script-secrets");
const { runPatternSecretsScan } =
  await import("@/lib/scanner/github-repo-scan");
const { runExposedFileTable } = await import("@/lib/scanner/exposed-files");

/** Stands in for a check that takes too long. */
function neverEnds(): never {
  for (;;);
}

const named = (checkId: string, run: () => null) =>
  Object.assign(run, { checkId });

const PAGE = "https://shop.example/";
const html = () => new Headers({ "content-type": "text/html" });
const BODY = `<html><body>${"<p>words</p>".repeat(200)}</body></html>`;

/** The longest the process went without letting anything else run. */
async function longestPause(run: () => Promise<unknown>): Promise<number> {
  let last = performance.now();
  let longest = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
  }, 2);
  await run();
  await new Promise((resolve) => setTimeout(resolve, 5));
  clearInterval(timer);
  return longest;
}

beforeEach(() => {
  extraChecks.list = [];
  extraChecks.category = "headers";
  slowDetector.on = false;
  mockSafeFetch.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("guardedCheck", () => {
  it("stops a check that would never finish", () => {
    const startedAt = performance.now();
    let error: unknown;
    try {
      guardedCheck(neverEnds, 5000);
    } catch (err) {
      error = err;
    }
    expect(wasCutOff(error)).toBe(true);
    expect(performance.now() - startedAt).toBeLessThan(CHECK_TIME_LIMIT_MS * 4);
  });

  it("passes a result and a real error through", () => {
    expect(guardedCheck(() => "found", 5000)).toBe("found");
    expect(() =>
      guardedCheck(() => {
        throw new Error("broken");
      }, 5000),
    ).toThrow("broken");
    expect(wasCutOff(new Error("broken"))).toBe(false);
  });

  it("gives a check that was mostly waiting one more go", () => {
    // A busy server: the clock runs on, this thread hardly works.
    const wait = (ms: number) =>
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    let goes = 0;
    const slowOnce = () => {
      if (++goes > 1) return "found";
      for (;;) wait(10);
    };
    expect(guardedCheck(slowOnce, 5000)).toBe("found");

    // Not for ever, and not for one that was working all along.
    goes = 0;
    const alwaysWaits = () => {
      goes++;
      for (;;) wait(10);
    };
    expect(() => guardedCheck(alwaysWaits, 5000)).toThrow();
    expect(goes).toBe(2);
  });

  it("does not count waiting towards the page's time", () => {
    const clock = new CheckClock(50);
    clock.run(
      () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150),
      5000,
    );
    expect(clock.isUp).toBe(false);
  });

  it("works inside another guarded check", () => {
    expect(
      guardedCheck(() => `${guardedCheck(() => "in", 5000)}ner`, 5000),
    ).toBe("inner");
    const outer = () => {
      try {
        guardedCheck(neverEnds, 5000, 50);
      } catch {
        return "still running";
      }
    };
    expect(guardedCheck(outer, 5000, 2000)).toBe("still running");
  });
});

describe("a page with a check that never finishes", () => {
  it("counts the check as not run, names it, and keeps every other finding", () => {
    const clean = runSyncChecks(PAGE, html(), BODY);
    extraChecks.list = [named("test-never-ends", () => (neverEnds(), null))];
    const result = runSyncChecks(PAGE, html(), BODY);
    expect(clean.checksErrored).toBe(0);
    expect(result.erroredChecks).toEqual(["test-never-ends"]);
    expect(result.checksRun).toBe(clean.checksRun);
    expect(result.findings.map((f) => f.id)).toEqual(
      clean.findings.map((f) => f.id),
    );
  });

  it("applies the limit to headers and body alike", () => {
    extraChecks.list = [named("test-never-ends", () => (neverEnds(), null))];
    const headers = html();
    headers.set("x-long", "x".repeat(4000));
    expect(runSyncChecks(PAGE, headers, "short").erroredChecks).toContain(
      "test-never-ends",
    );
  });

  it("lets other requests run between slow checks", async () => {
    extraChecks.list = Array.from({ length: 6 }, (_, i) =>
      named(`test-never-ends-${i}`, () => (neverEnds(), null)),
    );
    let stopped = 0;
    const pause = await longestPause(async () => {
      stopped = (await runSyncChecksYielding(PAGE, html(), BODY)).checksErrored;
    });
    expect(stopped).toBe(6);
    // One check's limit and some room, never several checks in a row.
    expect(pause).toBeLessThan(CHECK_TIME_LIMIT_MS * 3);
  });
});

describe("CheckClock.runSome", () => {
  it("returns the results in order, a thrown error in its own place", () => {
    const outcomes = new CheckClock().runSome(
      [
        () => "a",
        () => {
          throw new Error("broken");
        },
        () => "c",
      ],
      0,
      5000,
    );
    expect(outcomes).toEqual([
      { value: "a" },
      { error: new Error("broken") },
      { value: "c" },
    ]);
  });

  it("gives a check stopped behind others a full limit of its own", () => {
    const clock = new CheckClock();
    const checks: (() => unknown)[] = [() => "a", neverEnds, () => "c"];
    // Behind another check: only what that one left of the limit.
    expect(clock.runSome(checks, 0, 5000)).toEqual([{ value: "a" }]);
    const [first] = clock.runSome(checks, 1, 5000);
    expect("error" in first! && wasCutOff(first.error)).toBe(true);
    expect(clock.runSome(checks, 2, 5000)).toEqual([{ value: "c" }]);
  });
});

describe("the guards of one page", () => {
  it("are shared by the categories: each one starts a thread", () => {
    const guards = vi.spyOn(vm.Script.prototype, "runInThisContext");
    const { checksRun } = runSyncChecks(PAGE, html(), BODY);
    const started = guards.mock.calls.length;
    guards.mockRestore();
    expect(checksRun).toBeGreaterThan(300);
    expect(started).toBeGreaterThan(0);
    // One reads the page and one runs the checks. The rest is room for a busy
    // machine, which gets fewer checks into a group.
    expect(started).toBeLessThan(10);
  });
});

describe("scans that run at the same time", () => {
  it("take turns", async () => {
    extraChecks.list = Array.from({ length: 2 }, (_, i) =>
      named(`test-never-ends-${i}`, () => (neverEnds(), null)),
    );
    const pause = await longestPause(() =>
      Promise.all(
        Array.from({ length: 5 }, () =>
          runSyncChecksYielding(PAGE, html(), BODY),
        ),
      ),
    );
    expect(pause).toBeLessThan(CHECK_TIME_LIMIT_MS * 3);
  });
});

describe("indexOfText", () => {
  it("finds what indexOf finds", () => {
    const long = "ab".repeat(200);
    for (const [text, find, from] of [
      ["x" + long + "c" + long, long + "c", 0],
      ["x" + long + long, long, 2],
      ["abc", "", 1],
      ["abc", "d", 0],
    ] as const)
      expect(indexOfText(text, find, from)).toBe(text.indexOf(find, from));
  });
});

describe("the time limit for one page", () => {
  it("stops after its limit, and lists what did not run as not run", () => {
    const real = process.threadCpuUsage.bind(process);
    const now = performance.now.bind(performance);
    let skipped = 0;
    const wall = vi
      .spyOn(performance, "now")
      .mockImplementation(() => now() + skipped);
    const clock = vi.spyOn(process, "threadCpuUsage").mockImplementation(() => {
      const { user, system } = real();
      return { user: user + skipped * 1000, system };
    });
    extraChecks.list = [
      named("test-takes-long", () => {
        skipped += PAGE_TIME_LIMIT_MS;
        return null;
      }),
      named("test-after-the-limit", () => null),
    ];
    const result = runSyncChecks(PAGE, html(), BODY);
    clock.mockRestore();
    wall.mockRestore();
    expect(result.erroredChecks).not.toContain("test-takes-long");
    expect(result.erroredChecks).toContain("test-after-the-limit");
    expect(result.checksErrored).toBe(result.erroredChecks.length);
    // One log line for all of them, not one each.
    expect(vi.mocked(console.error).mock.calls.length).toBeLessThan(5);
  });

  it("adds up the time of every check, not of the longest", () => {
    const clock = new CheckClock(60);
    const busy = () => {
      const from = process.threadCpuUsage().user;
      while (process.threadCpuUsage().user - from < 25_000);
    };
    let ran = 0;
    while (!clock.isUp && ran < 50) {
      clock.run(busy, 5000);
      ran++;
    }
    expect(ran).toBeLessThanOrEqual(3);
  });
});

describe("the same limit outside the page checks", () => {
  it("reports a probe run as cut off when a check on an answer is stopped", async () => {
    const check = {
      id: "test-never-ends",
      paths: ["/a"],
      method: "GET",
      scanTier: "quick",
      severity: "low",
      verify: () => (neverEnds(), null),
    } as unknown as PathProbeCheck;
    const answer = async (spec: { url: string }): Promise<ProbeResponse> => ({
      url: spec.url,
      status: 200,
      headers: html(),
      bytes: new Uint8Array(),
      body: BODY,
    });
    const run = (checks: PathProbeCheck[]) =>
      runPathProbes({
        scannedUrl: PAGE,
        tier: "quick",
        baseline: null,
        checks,
        fetch: answer,
      });
    expect((await run([check])).cutOff).toBe(true);
    expect(
      (await run([{ ...check, verify: () => null }])).cutOff,
    ).toBeUndefined();
  });

  it("pauses between checks on answers that arrive together", async () => {
    const checks = Array.from({ length: 6 }, (_, i) => ({
      id: `test-never-ends-${i}`,
      paths: [`/${i}`],
      method: "GET",
      scanTier: "quick",
      severity: "low",
      verify: () => (neverEnds(), null),
    })) as unknown as PathProbeCheck[];
    const pause = await longestPause(() =>
      runPathProbes({
        scannedUrl: PAGE,
        tier: "quick",
        baseline: null,
        checks,
        fetch: async (spec: { url: string }): Promise<ProbeResponse> => ({
          url: spec.url,
          status: 200,
          headers: html(),
          bytes: new Uint8Array(),
          body: BODY,
        }),
      }),
    );
    expect(pause).toBeLessThan(CHECK_TIME_LIMIT_MS * 3);
  });

  it("says so when a check on a script file is stopped", async () => {
    mockSafeFetch.mockImplementation(
      async () =>
        new Response(`var a=1;${" ".repeat(2000)}`, {
          headers: { "content-type": "text/javascript" },
        }),
    );
    const onCutOff = vi.fn();
    const read = () =>
      findScriptSecrets(PAGE, PAGE, `<script src="/a.js"></script>`, {
        onCutOff,
      });
    await read();
    expect(onCutOff).not.toHaveBeenCalled();
    extraChecks.category = "secrets-extended";
    extraChecks.list = [named("secret-github-pat", () => (neverEnds(), null))];
    await read();
    expect(onCutOff).toHaveBeenCalled();
  });

  it("says so when a check on a repository file is stopped, and still reads the rest", async () => {
    const files = [
      { path: "a.txt", content: "a ".repeat(1000) },
      { path: "b.txt", content: "b ".repeat(1000) },
    ];
    const onCutOff = vi.fn();
    await runPatternSecretsScan(files, onCutOff);
    expect(onCutOff).not.toHaveBeenCalled();
    slowDetector.on = true;
    await runPatternSecretsScan(files, onCutOff);
    expect(onCutOff).toHaveBeenCalledTimes(2);
  });

  it("says so when a check on an exposed-file answer is stopped", async () => {
    const onCutOff = vi.fn();
    const read = (body: string) =>
      runExposedFileTable(
        PAGE,
        {
          baseline: null,
          fetch: async (url) => ({
            url,
            status: 200,
            headers: html(),
            bytes: new Uint8Array(),
            body,
          }),
        },
        onCutOff,
      );
    await read(BODY);
    expect(onCutOff).not.toHaveBeenCalled();
    let slow = 2;
    await read({
      length: 5000,
      toString: () => {
        // Twice, because a busy machine gives a stopped check another go. The
        // table has too many checks to be slow in every one.
        if (slow-- > 0) neverEnds();
        return "";
      },
    } as unknown as string);
    expect(onCutOff).toHaveBeenCalled();
  });
});
