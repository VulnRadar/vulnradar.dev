import { describe, expect, it } from "vitest";
import { runExposedFileTable } from "@/lib/scanner/exposed-files";
import { readSoft404Baseline } from "@/lib/scanner/soft-404";
import { loadCorpus } from "./_harness";
import {
  KNOWN_FP_PROBES,
  casesWith,
  firingsOf,
  rawFirings,
  storedFetch,
} from "./_probe-fixtures";

/**
 * known-fp-probes.json is known-fp.json for the kinds that make requests
 * (path-probe, dns-pack, referenced-resource): those kinds leave its pairs
 * out, and this suite holds it to the same rule, so it only shrinks.
 */

const cases = loadCorpus();

describe("known-fp-probes.json", () => {
  it("names real cases and request-kind checks, once each, with a note", () => {
    const caseIds = new Set(cases.map((c) => c.id));
    const seen = new Set<string>();
    const problems: string[] = [];
    for (const entry of KNOWN_FP_PROBES) {
      const key = `${entry.checkId} ${entry.case}`;
      if (seen.has(key)) problems.push(`${key}: listed twice`);
      seen.add(key);
      if (!caseIds.has(entry.case)) problems.push(`${key}: no such case`);
      if (!entry.note?.trim()) problems.push(`${key}: no note`);
    }
    expect(problems).toEqual([]);
  });

  // The kinds ran every case when they were imported, which filled rawFirings.
  it("every recorded pair still fires", () => {
    const stale = KNOWN_FP_PROBES.filter(
      (e) =>
        !(rawFirings.get(e.case) ?? []).some((f) => f.checkId === e.checkId),
    ).map(
      (e) =>
        `${e.checkId} ${e.case} no longer fires: remove it from tests/lib/scanner/corpus/known-fp-probes.json`,
    );
    expect(stale).toEqual([]);
  });
});

describe("the soft-404 baseline is what keeps the probe cases quiet", () => {
  it("the custom 200 404 would report debug.log without it, and nothing with it", async () => {
    const [c] = casesWith("probes.json").filter(
      (x) => x.id === "probes/custom-200-404-json",
    );
    const fetch = storedFetch(c!);
    const origin = new URL(c!.response.url).origin;
    const blind = await runExposedFileTable(origin, { fetch, baseline: null });
    expect(firingsOf(blind).map((f) => f.checkId)).toEqual([
      expect.stringMatching(/^async-debug-log/),
    ]);
    const baseline = await readSoft404Baseline(c!.response.url, fetch);
    expect(await runExposedFileTable(origin, { fetch, baseline })).toEqual([]);
  });
});
