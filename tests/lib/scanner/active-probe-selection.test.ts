/**
 * Proves that buildBranches (via runAsyncChecksDetailed) runs ONLY the active
 * probes named in the `scanners` filter, not all nine, and that the legacy
 * bare "active-probes" selector still runs every one (back-compat).
 *
 * The five directory probes are mocked at the module boundary so we can assert
 * exactly which were invoked. dns/tls/http/runtime-config are mocked for the
 * same reason async-checks.test.ts mocks them: to keep the module import and
 * the branch machinery off the network and the database.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("dns/promises", () => ({
  resolveTxt: vi.fn().mockRejectedValue(new Error("dns disabled")),
  resolveCaa: vi.fn().mockRejectedValue(new Error("dns disabled")),
  resolveMx: vi.fn().mockRejectedValue(new Error("dns disabled")),
  resolveSoa: vi.fn().mockRejectedValue(new Error("dns disabled")),
  resolveCname: vi.fn().mockRejectedValue(new Error("dns disabled")),
  resolve4: vi.fn().mockRejectedValue(new Error("dns disabled")),
  resolve6: vi.fn().mockRejectedValue(new Error("dns disabled")),
  resolveNs: vi.fn().mockRejectedValue(new Error("dns disabled")),
  lookup: vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]),
}));

vi.mock("tls", () => ({
  default: { connect: vi.fn() },
  connect: vi.fn(),
}));

vi.mock("http", () => ({
  default: { request: vi.fn() },
  request: vi.fn(),
}));

vi.mock("@/lib/config/runtime-config", async () => {
  const { SETTINGS_REGISTRY } = await import("@/lib/config/registry");
  return {
    getSetting: vi.fn(
      async (key: keyof typeof SETTINGS_REGISTRY) =>
        SETTINGS_REGISTRY[key].default,
    ),
  };
});

// The five form/URL-driven probes async-checks.ts imports from here. Mocked so
// this test observes exactly which the active-probes branch chose to invoke.
vi.mock("@/lib/scanner/active-probes", () => ({
  checkActiveProbes: vi.fn(async () => []),
  checkSqlInjectionProbe: vi.fn(async () => []),
  checkSstiProbe: vi.fn(async () => []),
  checkCommandInjectionProbe: vi.fn(async () => []),
  checkOpenRedirectProbe: vi.fn(async () => []),
}));

// The branch runs only inside a server proof (lib/domains/target-proof.ts,
// which has its own suite). This file is about which probes it picks, so the
// proof is taken as given.
vi.mock("@/lib/domains/target-proof", () => ({
  onProvenTarget: (
    _proof: unknown,
    _url: string,
    fn: (proof: unknown) => unknown,
  ) => fn({ testedForms: new Set() }),
}));

import { runAsyncChecksDetailed } from "@/lib/scanner/async-checks";
import { getSetting } from "@/lib/config/runtime-config";
import { SETTINGS_REGISTRY } from "@/lib/config/registry";
import type { Vulnerability } from "@/lib/scanner/types";
import {
  checkActiveProbes,
  checkSqlInjectionProbe,
  checkSstiProbe,
  checkCommandInjectionProbe,
  checkOpenRedirectProbe,
} from "@/lib/scanner/active-probes";

const directoryProbes = [
  checkActiveProbes,
  checkSqlInjectionProbe,
  checkSstiProbe,
  checkCommandInjectionProbe,
  checkOpenRedirectProbe,
] as unknown as ReturnType<typeof vi.fn>[];

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => "",
    })),
  );
  for (const probe of directoryProbes) probe.mockClear();
  vi.mocked(getSetting).mockImplementation(
    (async (key: keyof typeof SETTINGS_REGISTRY) =>
      SETTINGS_REGISTRY[key].default) as never,
  );
});

describe("active-probes branch runs only the selected probes", () => {
  it("selecting one probe runs that probe and none of the others", async () => {
    await runAsyncChecksDetailed("https://example.com", ["active-probes:xss"]);

    expect(checkActiveProbes).toHaveBeenCalledTimes(1);
    expect(checkSqlInjectionProbe).not.toHaveBeenCalled();
    expect(checkSstiProbe).not.toHaveBeenCalled();
    expect(checkCommandInjectionProbe).not.toHaveBeenCalled();
    expect(checkOpenRedirectProbe).not.toHaveBeenCalled();
  });

  it("selecting a different single probe runs only that one", async () => {
    await runAsyncChecksDetailed("https://example.com", ["active-probes:sqli"]);

    expect(checkSqlInjectionProbe).toHaveBeenCalledTimes(1);
    expect(checkActiveProbes).not.toHaveBeenCalled();
    expect(checkSstiProbe).not.toHaveBeenCalled();
  });

  it("runs no active probe at all when the filter names only ordinary categories", async () => {
    // "headers" builds no async branch and no active probe, so nothing here
    // touches the network. The run-everything (null filter) case is covered by
    // getPlannedAsyncBranches in async-checks.test.ts, which asserts the
    // active-probes branch is never planned without an explicit opt-in.
    await runAsyncChecksDetailed("https://example.com", ["headers"]);
    for (const probe of directoryProbes) expect(probe).not.toHaveBeenCalled();
  });

  it("legacy bare active-probes still runs all five directory probes (back-compat)", async () => {
    await runAsyncChecksDetailed("https://example.com", ["active-probes"]);
    for (const probe of directoryProbes) expect(probe).toHaveBeenCalledTimes(1);
  });
});

describe("a probe that does not finish", () => {
  const finding = { id: "proven" } as unknown as Vulnerability;
  const run = () =>
    runAsyncChecksDetailed("https://example.com", [
      "active-probes:xss",
      "active-probes:sqli",
    ]);

  it("keeps the others' findings when one hangs past the time limit", async () => {
    // 100 ms of probing: the limit less the 2 s the branch keeps back.
    vi.mocked(getSetting).mockImplementation((async (key: string) =>
      key === "SCANNER_ASYNC_BRANCH_TIMEOUT_MS" ? 2100 : 0) as never);
    vi.mocked(checkActiveProbes).mockResolvedValueOnce([finding]);
    vi.mocked(checkSqlInjectionProbe).mockReturnValueOnce(
      new Promise(() => {}),
    );
    const result = await run();
    expect(result.findings).toEqual([finding]);
    expect(result.incomplete).toEqual(["active-probes"]);
    // What it was given to stop on has fired.
    expect(vi.mocked(checkSqlInjectionProbe).mock.calls[0][1]?.aborted).toBe(
      true,
    );
  });

  it("reports the branch unfinished when a probe says so or throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(checkActiveProbes).mockResolvedValueOnce([finding]);
    vi.mocked(checkSqlInjectionProbe).mockImplementationOnce(
      async (_url, _signal, onIncomplete) => {
        onIncomplete?.();
        return [];
      },
    );
    const said = await run();
    vi.mocked(checkActiveProbes).mockResolvedValueOnce([finding]);
    vi.mocked(checkSqlInjectionProbe).mockRejectedValueOnce(new Error("bug"));
    const threw = await run();
    for (const result of [said, threw]) {
      expect(result.findings).toEqual([finding]);
      expect(result.incomplete).toEqual(["active-probes"]);
    }
  });

  it("reports nothing unfinished when every probe did finish", async () => {
    expect((await run()).incomplete).toEqual([]);
  });
});
