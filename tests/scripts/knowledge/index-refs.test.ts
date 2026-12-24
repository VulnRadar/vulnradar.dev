import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import {
  __resetKnowledgeIndexForTests,
  __setKnowledgeIndexForTests,
  retrieveKnowledge,
  type KnowledgeIndex,
} from "@/lib/ai/knowledge-retrieval";

import {
  HEADING_BOOST,
  INDEX_VERSION,
  MAX_TERMS_PER_SECTION,
  MIN_SECTION_BYTES,
  RARE_TERMS_PER_SECTION,
  assertUniqueRefs,
  buildIndex,
  indexableSections,
  splitSections,
} from "../../../scripts/knowledge/compile-knowledge-index.mjs";

type Section = {
  path: string;
  start: number;
  end: number;
  root?: boolean;
};
type Index = ReturnType<typeof buildIndex>;

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** A throwaway corpus: { "file.md": "markdown" } -> an index over it. */
function indexOf(files: Record<string, string>): Index {
  const aiDir = mkdtempSync(path.join(tmpdir(), "knowledge-index-"));
  dirs.push(aiDir);
  for (const [name, body] of Object.entries(files))
    writeFileSync(path.join(aiDir, name), body);
  return buildIndex({
    aiDir,
    sources: Object.keys(files).map((file) => ({
      file,
      cmd: file.replace(/\.md$/, ""),
      label: file,
    })),
  });
}

const refsOf = (index: Index) =>
  (index.sections as [number, number, number, string, number][]).map(
    ([fileIdx, , , heading]) => `${index.files[fileIdx].cmd}/${heading}`,
  );

describe("assertUniqueRefs", () => {
  it("passes when every ref is its own", () => {
    expect(() =>
      assertUniqueRefs(["docs/A", "docs/B", "legal/A"]),
    ).not.toThrow();
  });

  it("names the ref that would address two places", () => {
    expect(() => assertUniqueRefs(["docs/A", "docs/B", "docs/A"])).toThrow(
      /1 duplicate section ref.*"docs\/A"/,
    );
  });
});

describe("indexableSections", () => {
  const md = [
    "# Title",
    "A paragraph about the file itself, which should never be a hit.",
    "## Rate Limits",
    "### Sections",
    "The limits that apply to every request a key makes, per minute and per day.",
    "## Extraction summary (for debugging)",
    "| a | b |",
    "## Empty",
    "## Real page",
    "Real content, comfortably over the floor for a section of its own.",
  ].join("\n");
  const raw = splitSections(md) as Section[];
  const kept = indexableSections(raw) as Section[];

  it("drops the document title and the preamble under it", () => {
    expect(raw[0].root).toBe(true);
    expect(kept.map((s) => s.path)).not.toContain("Title");
  });

  it("drops a debug table", () => {
    expect(kept.map((s) => s.path.toLowerCase()).join("|")).not.toMatch(
      /debugging|extraction summary/,
    );
  });

  it("folds a heading with nothing under it into the child behind it", () => {
    const rateLimits = raw.find((s) => s.path === "Rate Limits")!;
    expect(rateLimits.end - rateLimits.start).toBeLessThan(MIN_SECTION_BYTES);
    const child = kept.find((s) => s.path === "Rate Limits > Sections")!;
    expect(child.start).toBe(rateLimits.start);
    expect(kept.map((s) => s.path)).not.toContain("Rate Limits");
  });

  it("drops a small section that has no child to take its heading", () => {
    expect(kept.map((s) => s.path)).not.toContain("Empty");
    expect(kept.map((s) => s.path)).toContain("Real page");
  });

  it("does not touch its input", () => {
    const before = JSON.stringify(raw);
    indexableSections(raw);
    expect(JSON.stringify(raw)).toBe(before);
  });
});

describe("buildIndex", () => {
  it("scores a heading word above the same word in the body", () => {
    const index = indexOf({
      "docs.md": [
        "# Docs",
        "## Zebra",
        "A zebra is the only animal this section is about, at length.",
        "## Other",
        "This section merely has the word zebra somewhere in its body text.",
      ].join("\n"),
    });
    const postings = index.postings.zebra as [number, number][];
    const byTf = new Map(postings);
    // Both mention it once in the body: the rest of the difference is the
    // boost (and the heading line the section's own text starts with).
    expect(byTf.get(1)).toBe(1);
    expect(byTf.get(0)! - byTf.get(1)!).toBeGreaterThanOrEqual(HEADING_BOOST);
  });

  it("keeps a word said once in a long section when few sections use it", () => {
    // More words said twice than the frequency cut keeps, then one word said
    // once that no other section has. The cut alone dropped it.
    const common = Array.from(
      { length: MAX_TERMS_PER_SECTION + 20 },
      (_, i) =>
        `word${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`,
    );
    const body = [...common, ...common].join(" ");
    const index = indexOf({
      "docs.md": [
        "# Docs",
        "## Long",
        `${body} pterodactyl`,
        "## Other",
        `${body}`,
      ].join("\n"),
    });
    expect(index.postings.pterodactyl).toEqual([[0, 1]]);
    const [long, other] = index.sections as [
      number,
      number,
      number,
      string,
      number,
    ][];
    // The rare word is not part of the length every score normalises by.
    expect(long[4]).toBe(other[4]);
    const postingsOfLong = Object.values(index.postings).filter((list) =>
      (list as [number, number][]).some(([idx]) => idx === 0),
    );
    expect(postingsOfLong.length).toBeLessThanOrEqual(
      MAX_TERMS_PER_SECTION + RARE_TERMS_PER_SECTION,
    );
  });

  it("stamps the version the loader insists on", () => {
    const index = indexOf({
      "docs.md": "# Docs\n## Page\nA page with enough body to be indexed.\n",
    });
    expect(index.version).toBe(INDEX_VERSION);
    expect(INDEX_VERSION).toBe(2);
  });

  it("fails on two sections with one heading path in a file", () => {
    expect(() =>
      indexOf({
        "features.md": [
          "# Features",
          "## Home",
          "The home page of the product, described at some length.",
          "## Home",
          "Another page that carries the same title as the first one.",
        ].join("\n"),
      }),
    ).toThrow(/duplicate section ref.*"features\/Home"/);
  });

  it("allows the same heading in two different files", () => {
    const index = indexOf({
      "docs.md":
        "# Docs\n## Privacy\nHow the docs describe privacy in prose.\n",
      "legal.md":
        "# Legal\n## Privacy\nThe policy itself, in the legal file.\n",
    });
    expect(refsOf(index)).toEqual(["docs/Privacy", "legal/Privacy"]);
  });

  it("fails on a file with no headings, and on a missing one", () => {
    expect(() => indexOf({ "docs.md": "no headings here\n" })).toThrow(
      /0 sections/,
    );
    expect(() =>
      buildIndex({
        aiDir: tmpdir(),
        sources: [{ file: "nope-knowledge.md", cmd: "nope", label: "x" }],
      }),
    ).toThrow(/missing nope-knowledge\.md/);
  });
});

describe("the real corpus", () => {
  const index = buildIndex();
  const refs = refsOf(index);

  it("builds, which means no two sections share a ref", () => {
    expect(new Set(refs).size).toBe(refs.length);
  });

  it("writes every ref as source/heading path", () => {
    expect(refs.some((r) => r.startsWith("docs/Self-Hosting"))).toBe(true);
    expect(refs.some((r) => /^changelog\/v\d+\.\d+\.\d+ - /.test(r))).toBe(
      true,
    );
    for (const ref of refs) expect(ref).toMatch(/^[a-z]+\/\S/);
  });

  it("indexes no debug table, no preamble and no bare heading", () => {
    const sections = index.sections as [
      number,
      number,
      number,
      string,
      number,
    ][];
    for (const [, , , heading] of sections) {
      expect(heading).not.toMatch(/for debugging|extraction summary/i);
      expect(heading).not.toMatch(/AI Knowledge$/);
    }
    const bareHeadings = sections.filter(([, , bytes]) => bytes < 40);
    expect(bareHeadings.map((s) => s[3])).toEqual([]);
  });

  it("finds the two pages that name a Pterodactyl panel, each by its own fact", () => {
    __setKnowledgeIndexForTests(index as KnowledgeIndex);
    try {
      const pages = (query: string) =>
        retrieveKnowledge(query, { groupByPage: true }).map((r) => r.page);
      expect(pages("pterodactyl panel").slice(0, 2).sort()).toEqual([
        "docs/Backups, upgrades and rollback",
        "docs/Going to production",
      ]);
      expect(pages("update from the admin panel on pterodactyl")[0]).toBe(
        "docs/Backups, upgrades and rollback",
      );
    } finally {
      __resetKnowledgeIndexForTests();
    }
  });
});
