/**
 * Does the knowledge search put the right page in front of the model?
 *
 * The cases are questions with the pages that answer them
 * (tests/fixtures/ai-chat/retrieval-cases.json), asked two ways: as a reader
 * types them, which is what the inline fallback searches with, and as a
 * tool-calling model writes the query, which is keywords. A case is a hit at k
 * when one of the first k distinct pages is an acceptable one.
 *
 * The index is built in memory from the compiled markdown, with the same
 * builder as the committed one, so this measures the corpus as it is and does
 * not depend on someone having regenerated lib/ai/knowledge-index.json. The
 * CI drift gate is what keeps that file honest.
 *
 * Thresholds sit one case below what the engine scores today: the corpus
 * changes underneath this (every docs page edit moves a score), and a gate
 * that fails on one reshuffled neighbour teaches people to loosen it. A drop
 * of two is a real regression. Raise them when the engine gets better, not
 * when the corpus gets kinder.
 */
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";

import { buildIndex } from "../../../../scripts/knowledge/compile-knowledge-index.mjs";
import {
  __resetKnowledgeIndexForTests,
  __setKnowledgeIndexForTests,
  retrieveKnowledge,
  type KnowledgeIndex,
} from "@/lib/ai/knowledge-retrieval";

interface Case {
  natural: string;
  keywords: string;
  expectGroups: string[];
}

const { cases } = JSON.parse(
  readFileSync("tests/fixtures/ai-chat/retrieval-cases.json", "utf8"),
) as { cases: Case[] };

const index = buildIndex() as KnowledgeIndex;
const knownPages = new Set(
  (index.sections as [number, number, number, string, number][]).map(
    ([fileIdx, , , heading]) => `${index.files[fileIdx].cmd}/${heading}`,
  ),
);

beforeAll(() => {
  __setKnowledgeIndexForTests(index);
  return () => __resetKnowledgeIndexForTests();
});

/** Distinct pages, best first, the way search_knowledge groups them. */
function pagesFor(query: string): string[] {
  return retrieveKnowledge(query, {
    groupByPage: true,
    maxChars: 1_000_000,
    maxSections: 10,
  }).map((s) => s.page);
}

function measure(field: "natural" | "keywords") {
  const rank = (c: Case) =>
    pagesFor(c[field]).findIndex((page) =>
      c.expectGroups.some((g) => page.startsWith(g)),
    );
  const ranks = cases.map(rank);
  const within = (k: number) => ranks.filter((r) => r >= 0 && r < k).length;
  return {
    hit1: within(1),
    hit3: within(3),
    hit5: within(5),
    misses: cases
      .map((c, i) => ({ c, rank: ranks[i] }))
      .filter(({ rank }) => rank < 0 || rank >= 3)
      .map(
        ({ c, rank }) => `${c[field]} (rank ${rank < 0 ? "none" : rank + 1})`,
      ),
  };
}

describe("the cases still describe the corpus", () => {
  it("has 30 cases, each naming at least one page that exists", () => {
    expect(cases).toHaveLength(30);
    for (const c of cases) {
      expect(c.expectGroups.length, c.natural).toBeGreaterThan(0);
      for (const group of c.expectGroups) {
        const exists = [...knownPages].some((ref) => ref.startsWith(group));
        expect(
          exists,
          `${group} (for "${c.natural}") is not in the index`,
        ).toBe(true);
      }
    }
  });
});

describe("a reader's own sentence", () => {
  const result = measure("natural");

  it("finds an acceptable page in the first three for at least 26 of 30", () => {
    expect(
      result.hit3,
      `misses: ${result.misses.join("; ")}`,
    ).toBeGreaterThanOrEqual(26);
  });

  it("has one in the first five for at least 28", () => {
    expect(result.hit5).toBeGreaterThanOrEqual(28);
  });

  it("puts it first for at least 18", () => {
    expect(result.hit1).toBeGreaterThanOrEqual(18);
  });
});

describe("the keywords a model writes", () => {
  const result = measure("keywords");

  it("finds an acceptable page in the first three for at least 29 of 30", () => {
    expect(
      result.hit3,
      `misses: ${result.misses.join("; ")}`,
    ).toBeGreaterThanOrEqual(29);
  });

  it("has one in the first five for all 30", () => {
    expect(result.hit5).toBe(30);
  });

  it("puts it first for at least 24", () => {
    expect(result.hit1).toBeGreaterThanOrEqual(24);
  });
});

describe("the two questions this was built for", () => {
  it("answers 'how do I self host' with the Self-Hosting page, not a release note", () => {
    const pages = pagesFor("how do I self host vulnradar").slice(0, 3);
    expect(pages.some((p) => p.startsWith("docs/Self-Hosting"))).toBe(true);
    expect(pages.some((p) => p.startsWith("changelog/"))).toBe(false);
  });

  it("still answers a question about a release with the release", () => {
    expect(pagesFor("what changed in 3.9.0")[0]).toMatch(
      /^changelog\/v3\.9\.0/,
    );
  });
});
