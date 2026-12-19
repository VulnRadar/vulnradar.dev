import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  CHECK_IDS,
  knownFpKey,
  loadCorpus,
  lookAlikeCovers,
  type KnownFp,
} from "../lib/scanner/corpus/_harness";
import { KNOWN_FP_PROBES } from "../lib/scanner/corpus/_probe-fixtures";

/**
 * A check cannot merge without both kinds of corpus case: a true positive
 * that proves it fires on the real thing, and a look-alike that proves it
 * stays quiet on what only resembles it. The checks that predate the rule are
 * frozen in legacy-uncovered.json, which only shrinks.
 */

const CORPUS_DIR = "tests/lib/scanner/corpus";
const LEGACY_FILE = `${CORPUS_DIR}/legacy-uncovered.json`;
const read = (file: string) =>
  JSON.parse(readFileSync(path.resolve(__dirname, "../..", file), "utf8"));

const cases = loadCorpus();
// A pair a request kind fires on is as recorded as one the passive kinds fire
// on: known-fp-probes.json must not be a way to count a look-alike as covered.
const knownFp = new Set(
  [
    ...(read(`${CORPUS_DIR}/known-fp.json`) as KnownFp[]),
    ...KNOWN_FP_PROBES,
  ].map(knownFpKey),
);
const legacy = read(LEGACY_FILE) as string[];

function missing(checkId: string): string[] {
  const out: string[] = [];
  if (
    !cases.some(
      (c) =>
        c.expect.kind === "true-positive" &&
        c.expect.mustFire.includes(checkId),
    )
  )
    out.push("a true-positive case naming it in mustFire");
  if (!cases.some((c) => lookAlikeCovers(c, checkId, knownFp)))
    out.push(`a look-alike case naming it (or "*") in mustNotFire`);
  return out;
}

const uncovered = new Map(
  [...CHECK_IDS]
    .map((id) => [id, missing(id)] as const)
    .filter(([, m]) => m.length > 0),
);

describe("every check has a true-positive and a look-alike corpus case", () => {
  it("a check outside the legacy list has both", () => {
    const frozen = new Set(legacy);
    const problems = [...uncovered]
      .filter(([id]) => !frozen.has(id))
      .map(
        ([id, need]) =>
          `${id} needs ${need.join(" and ")}: add a case under tests/fixtures/scanner-corpus/<group>/<case>/ (see its README.md)`,
      );
    expect(problems).toEqual([]);
  });

  it("the legacy list only shrinks", () => {
    const problems: string[] = [];
    for (const id of legacy) {
      if (!CHECK_IDS.has(id))
        problems.push(
          `${id} is no longer a check: remove it from ${LEGACY_FILE}`,
        );
      else if (!uncovered.has(id))
        problems.push(
          `${id} now has both cases: remove it from ${LEGACY_FILE}`,
        );
    }
    expect(problems).toEqual([]);
  });

  it("the legacy list is sorted and has no duplicates", () => {
    expect(legacy).toEqual([...new Set(legacy)].sort());
  });
});
