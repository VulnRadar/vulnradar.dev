import { describe, expect, it } from "vitest";
import path from "node:path";

import { compileDocs } from "../../../scripts/knowledge/compile-docs-knowledge.mjs";
import {
  MAX_SECTION_BYTES,
  enforceSizeLimit,
  splitSections,
  uniquePath,
} from "../../../scripts/knowledge/compile-knowledge-index.mjs";

const ROOT = path.resolve(__dirname, "../../..");

describe("splitSections", () => {
  it("does not read a shell comment inside a fence as a heading", () => {
    const md = [
      "# Title",
      "## Page",
      "text",
      "```bash",
      "# not a heading",
      "```",
      "### Real",
      "more",
    ].join("\n");
    expect(splitSections(md).map((s: { path: string }) => s.path)).toEqual([
      "Title",
      "Page",
      "Page > Real",
    ]);
  });
});

describe("uniquePath", () => {
  it("numbers the second and later use of a path", () => {
    const seen = new Set<string>();
    expect(["A", "B", "A", "A"].map((p) => uniquePath(p, seen))).toEqual([
      "A",
      "B",
      "A (2)",
      "A (3)",
    ]);
  });
});

describe("the compiled docs knowledge, as the index builder sees it", () => {
  const { markdown } = compileDocs({ root: ROOT });
  const buffer = Buffer.from(markdown, "utf8");
  const sections = splitSections(markdown);

  it("gives no two sections the same heading path", () => {
    const paths = sections.map((s: { path: string }) => s.path);
    const duplicated = paths.filter(
      (p: string, i: number) => paths.indexOf(p) !== i,
    );
    expect(duplicated).toEqual([]);
  });

  it("chunks every long section: nothing is over the ceiling", () => {
    expect(
      sections.some(
        (s: { start: number; end: number }) =>
          s.end - s.start > MAX_SECTION_BYTES,
      ),
    ).toBe(true);
    for (const section of sections) {
      for (const part of enforceSizeLimit(section, buffer)) {
        expect(part.end - part.start, part.path).toBeLessThanOrEqual(
          MAX_SECTION_BYTES,
        );
      }
    }
  });

  it("cuts a long section into parts that cover it exactly, in order", () => {
    const long = sections.find(
      (s: { start: number; end: number }) =>
        s.end - s.start > MAX_SECTION_BYTES,
    );
    const parts = enforceSizeLimit(long, buffer);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts[0].start).toBe(long.start);
    expect(parts[parts.length - 1].end).toBe(long.end);
    for (let i = 1; i < parts.length; i++)
      expect(parts[i].start).toBe(parts[i - 1].end);
    expect(parts[0].path).toMatch(/\(part 1 of \d+\)$/);
  });
});
