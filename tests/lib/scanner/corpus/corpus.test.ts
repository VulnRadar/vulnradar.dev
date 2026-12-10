import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { SUBJECT_CHARS } from "../inventory/_assert-linear";
import {
  CHECK_IDS,
  KINDS,
  judgeCase,
  knownFpKey,
  loadCorpus,
  runCase,
  validateCase,
  type CorpusCase,
  type KnownFp,
} from "./_harness";

/**
 * Every check over every stored case. A true-positive case proves its checks
 * fire on the real thing; a look-alike case proves nothing fires on the thing
 * that only resembles it. tests/fixtures/scanner-corpus/README.md says how to
 * add one.
 */

const cases = loadCorpus();
const knownFpEntries = JSON.parse(
  readFileSync(path.join(__dirname, "known-fp.json"), "utf8"),
) as KnownFp[];
const knownFp = new Set(knownFpEntries.map(knownFpKey));

/** The owner's bar for the whole corpus on a CI runner. */
const CORPUS_BUDGET_MS = 20_000;

/**
 * A linear case's body grown to 256 KB, through every check. Healthy runs
 * measure well under a second at that size; a backtracking pattern measures
 * tens of seconds, so the line has room on a loaded runner either way.
 */
const LINEAR_CEILING_MS = 4_000;

let spentMs = 0;

function timed<T>(fn: () => T): [T, number] {
  const started = performance.now();
  const out = fn();
  const elapsed = performance.now() - started;
  spentMs += elapsed;
  return [out, elapsed];
}

function grown(body: string): string {
  if (body.length === 0) return body;
  return body
    .repeat(Math.ceil(SUBJECT_CHARS / body.length))
    .slice(0, SUBJECT_CHARS);
}

function caseProblems(c: CorpusCase): string[] {
  const [result] = timed(() => runCase(c));
  return judgeCase(c, result, knownFp, new Set());
}

describe("scanner corpus: format", () => {
  it("has a kind that runs the page", () => {
    expect(KINDS.map((k) => k.name)).toContain("page");
  });

  it("is seeded with at least 60 look-alikes and 30 true positives", () => {
    const count = (kind: string) =>
      cases.filter((c) => c.expect.kind === kind).length;
    expect(count("look-alike")).toBeGreaterThanOrEqual(60);
    expect(count("true-positive")).toBeGreaterThanOrEqual(30);
  });

  it("every case is well formed", () => {
    expect(cases.flatMap(validateCase)).toEqual([]);
  });

  it("known-fp.json names real checks and cases, once each", () => {
    const caseIds = new Set(cases.map((c) => c.id));
    const problems: string[] = [];
    const seen = new Set<string>();
    for (const entry of knownFpEntries) {
      const key = knownFpKey(entry);
      if (seen.has(key)) problems.push(`${key}: listed twice`);
      seen.add(key);
      if (!CHECK_IDS.has(entry.checkId)) problems.push(`${key}: no such check`);
      if (!caseIds.has(entry.case)) problems.push(`${key}: no such case`);
      if (!entry.note?.trim()) problems.push(`${key}: no note`);
    }
    expect(problems).toEqual([]);
  });
});

describe("scanner corpus: cases", () => {
  for (const c of cases) {
    it(c.id, () => {
      expect(caseProblems(c)).toEqual([]);
    });
  }
});

describe("scanner corpus: linear time", () => {
  for (const c of cases.filter((c) => c.expect.linear)) {
    it(`${c.id} at ${SUBJECT_CHARS / 1024} KB`, () => {
      const body = grown(c.body);
      let [, elapsed] = timed(() => runCase(c, body));
      // A busy runner gets one retry, the rule _assert-linear.ts uses.
      if (elapsed > LINEAR_CEILING_MS)
        elapsed = Math.min(elapsed, timed(() => runCase(c, body))[1]);
      expect(
        elapsed,
        `${c.id} took ${Math.round(elapsed)}ms at ${body.length} chars`,
      ).toBeLessThan(LINEAR_CEILING_MS);
    }, 60_000);
  }
});

describe("scanner corpus: the known false positives only shrink", () => {
  it("every recorded pair still fires", () => {
    const stale: string[] = [];
    for (const entry of knownFpEntries) {
      const c = cases.find((x) => x.id === entry.case);
      if (!c) continue;
      const skipped = new Set<string>();
      const [result] = timed(() => runCase(c));
      judgeCase(c, result, knownFp, skipped);
      if (!skipped.has(knownFpKey(entry)))
        stale.push(
          `${knownFpKey(entry)} no longer fires: remove it from tests/lib/scanner/corpus/known-fp.json`,
        );
    }
    expect(stale).toEqual([]);
  });

  it(`the whole corpus ran in under ${CORPUS_BUDGET_MS / 1000} s`, () => {
    expect(spentMs).toBeLessThan(CORPUS_BUDGET_MS);
  });
});
