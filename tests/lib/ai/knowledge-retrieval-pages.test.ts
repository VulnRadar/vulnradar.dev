import { beforeAll, describe, expect, it } from "vitest";

import { buildIndex } from "../../../scripts/knowledge/compile-knowledge-index.mjs";
import {
  FALLBACK_MAX_CHARS,
  READ_PART_CHARS,
  __resetKnowledgeIndexForTests,
  __setKnowledgeIndexForTests,
  buildRetrievedContextBlock,
  listKnowledgePages,
  readKnowledgeRef,
  retrieveKnowledge,
  type KnowledgeIndex,
} from "@/lib/ai/knowledge-retrieval";

/**
 * Refs, pages, source priors and reading a page back. Run against an index
 * built in memory from the compiled markdown with the real builder, so they
 * hold whether or not lib/ai/knowledge-index.json has been regenerated yet.
 */
const index = buildIndex() as KnowledgeIndex;

beforeAll(() => {
  __setKnowledgeIndexForTests(index);
  return () => __resetKnowledgeIndexForTests();
});

const SELF_HOST = "how do I self host vulnradar with docker compose";

describe("refs and pages", () => {
  it("gives every hit a ref made of its source and heading, under its page", () => {
    const hits = retrieveKnowledge(SELF_HOST);
    expect(hits.length).toBeGreaterThan(0);
    for (const hit of hits) {
      expect(hit.ref).toBe(`${hit.cmd}/${hit.heading}`);
      expect(hit.ref.startsWith(hit.page)).toBe(true);
    }
  });

  it("calls a docs page its first heading, and a legal or features page two", () => {
    const docs = retrieveKnowledge("docker compose backup", {
      sources: ["docs"],
    });
    for (const hit of docs) expect(hit.page.split(" > ")).toHaveLength(1);
    const legal = retrieveKnowledge("data retention scan history", {
      sources: ["legal"],
    });
    expect(legal.length).toBeGreaterThan(0);
    for (const hit of legal)
      expect(hit.page.split(" > ").length).toBeLessThanOrEqual(2);
  });

  it("does not count a size-split part as a different page", () => {
    const split = index.sections.find(([, , , heading]) =>
      / \(part 1 of \d+\)$/.test(heading),
    );
    expect(split).toBeDefined();
    const hits = retrieveKnowledge(split![3].replace(/ \(part.*$/, ""), {
      groupByPage: true,
    });
    for (const hit of hits) expect(hit.page).not.toMatch(/\(part \d+ of/);
  });
});

describe("one hit per page", () => {
  it("returns a page once, with the fragments folded into it named", () => {
    const grouped = retrieveKnowledge(SELF_HOST, {
      groupByPage: true,
      maxChars: 1_000_000,
      maxSections: 20,
    });
    const pages = grouped.map((h) => h.page);
    expect(new Set(pages).size).toBe(pages.length);

    const folded = grouped.filter((h) => h.more && h.more.length > 0);
    expect(folded.length).toBeGreaterThan(0);
    for (const hit of folded)
      for (const ref of hit.more!) {
        expect(ref).not.toBe(hit.ref);
        expect(ref.startsWith(`${hit.page}`)).toBe(true);
      }
  });

  it("keeps the best fragment as the hit", () => {
    const options = { maxChars: 1_000_000, maxSections: 1_000 };
    const flat = retrieveKnowledge(SELF_HOST, {
      ...options,
      groupByPage: false,
    });
    const grouped = retrieveKnowledge(SELF_HOST, {
      ...options,
      groupByPage: true,
    });
    for (const hit of grouped) {
      const best = flat.find((s) => s.page === hit.page)!;
      expect(hit.ref).toBe(best.ref);
      expect(hit.score).toBe(best.score);
    }
  });

  it("still fills the section cap with pages", () => {
    expect(
      retrieveKnowledge(SELF_HOST, { groupByPage: true, maxSections: 3 }),
    ).toHaveLength(3);
  });

  it("is off unless asked for, so a plain search returns every fragment: several of one page", () => {
    const pages = retrieveKnowledge(SELF_HOST, {
      maxSections: 20,
      groupByPage: false,
    }).map((h) => h.page);
    expect(new Set(pages).size).toBeLessThan(pages.length);
  });
});

describe("source priors", () => {
  it("keeps release notes out of a general question", () => {
    const first = retrieveKnowledge("how do I self host vulnradar", {
      groupByPage: true,
    })[0];
    expect(first.cmd).not.toBe("changelog");
  });

  it("lets a question about a release through", () => {
    for (const q of [
      "what changed in 3.9.0",
      "what is new in the latest release",
    ])
      expect(
        retrieveKnowledge(q, { groupByPage: true }).some(
          (h) => h.cmd === "changelog",
        ),
      ).toBe(true);
  });

  it("leaves a search of the changelog alone, so the prior cannot raise its cutoff", () => {
    const wide = { maxChars: 1_000_000, maxSections: 50 };
    const show = (hits: { ref: string; score: number }[]) =>
      hits.map((h) => [h.ref, h.score]);
    for (const q of ["webhooks", "rate limits", "webhook signature"]) {
      const alone = retrieveKnowledge(q, { ...wide, sources: ["changelog"] });
      // "when" is a stopword, so it adds nothing to a score, but it reads as
      // a release question: beside another source the changelog keeps its
      // unweighted score. A changelog-only search must return exactly that.
      const unweighted = retrieveKnowledge(`${q} when`, {
        ...wide,
        sources: ["changelog", "legal"],
      }).filter((h) => h.cmd === "changelog");
      expect(alone.length, q).toBeGreaterThan(2);
      expect(show(alone), q).toEqual(show(unweighted));
    }
  });

  it("still weighs the changelog down when it is searched beside another source", () => {
    const both = retrieveKnowledge("webhooks", {
      sources: ["changelog", "docs"],
      maxChars: 1_000_000,
      maxSections: 50,
    }).filter((h) => h.cmd === "changelog");
    const alone = retrieveKnowledge("webhooks", {
      sources: ["changelog"],
      maxChars: 1_000_000,
      maxSections: 50,
    });
    expect(both.length).toBeLessThan(alone.length);
    expect(both[0].score).toBeCloseTo(alone[0].score * 0.35);
  });
});

describe("the inline fallback", () => {
  it("spends at most half of what a plain search may", () => {
    expect(FALLBACK_MAX_CHARS).toBe(12_000);
    const block = buildRetrievedContextBlock(SELF_HOST)!;
    expect(block).not.toBeNull();
    const body = block.slice(block.indexOf("---"));
    expect(body.length).toBeLessThanOrEqual(FALLBACK_MAX_CHARS + 2_000);
  });

  it("gives one excerpt per page", () => {
    const block = buildRetrievedContextBlock(SELF_HOST)!;
    const titles = [...block.matchAll(/^--- (.+?) ---$/gm)].map((m) => m[1]);
    const pages = retrieveKnowledge(SELF_HOST, {
      groupByPage: true,
      maxChars: FALLBACK_MAX_CHARS,
    }).map((h) => `${h.label} :: ${h.heading}`);
    expect(titles).toEqual(pages);
  });

  it("lets a caller override the budget", () => {
    const small = buildRetrievedContextBlock(SELF_HOST, { maxChars: 3_000 })!;
    const normal = buildRetrievedContextBlock(SELF_HOST)!;
    expect(small.length).toBeLessThan(normal.length);
  });
});

describe("readKnowledgeRef", () => {
  it("reads back the section a search returned", () => {
    const hit = retrieveKnowledge("docker compose backup", {
      sources: ["docs"],
    })[0];
    const read = readKnowledgeRef(hit.ref)!;
    expect(read.ref).toBe(hit.ref);
    expect(read.part).toBe(1);
    expect(read.text).toContain(hit.text.slice(0, 200));
  });

  it("reads a whole page in parts, cut between sections and never inside one", () => {
    const first = readKnowledgeRef("docs/Self-Hosting")!;
    expect(first.parts).toBeGreaterThan(1);
    const sizes = [first.text.length];
    for (let part = 2; part <= first.parts; part++) {
      const next = readKnowledgeRef("docs/Self-Hosting", { part })!;
      expect(next.parts).toBe(first.parts);
      expect(next.text).not.toBe(first.text);
      sizes.push(next.text.length);
    }
    for (const size of sizes) expect(size).toBeLessThanOrEqual(READ_PART_CHARS);
    expect(
      readKnowledgeRef("docs/Self-Hosting", { part: first.parts + 1 }),
    ).toBeNull();
  });

  it("covers every section of the page exactly once across the parts", () => {
    const first = readKnowledgeRef("docs/Self-Hosting")!;
    const all = Array.from(
      { length: first.parts },
      (_, i) => readKnowledgeRef("docs/Self-Hosting", { part: i + 1 })!.text,
    ).join("\n\n");
    const inPage = index.sections.filter(
      ([fileIdx, , , heading]) =>
        index.files[fileIdx].cmd === "docs" &&
        heading.replace(/ \(part \d+ of \d+\)$/, "").split(" > ")[0] ===
          "Self-Hosting",
    );
    const bytes = inPage.reduce((sum, s) => sum + s[2], 0);
    // Trimmed and joined, so a little shorter than the bytes it came from.
    expect(all.length).toBeLessThanOrEqual(bytes);
    expect(all.length).toBeGreaterThan(bytes * 0.9);
  });

  it("reads the parts of a size-split section by its full name or by its base name", () => {
    const split = index.sections.find(([, , , heading]) =>
      / \(part 2 of \d+\)$/.test(heading),
    )!;
    const cmd = index.files[split[0]].cmd;
    const exact = readKnowledgeRef(`${cmd}/${split[3]}`)!;
    expect(exact.parts).toBe(1);
    const base = `${cmd}/${split[3].replace(/ \(part \d+ of \d+\)$/, "")}`;
    const whole = readKnowledgeRef(base)!;
    const parts = Array.from(
      { length: whole.parts },
      (_, i) => readKnowledgeRef(base, { part: i + 1 })!.text,
    );
    expect(parts.some((text) => text.includes(exact.text))).toBe(true);
    expect(parts.join("").length).toBeGreaterThan(exact.text.length);
  });

  it("returns null for a ref that is not an address", () => {
    expect(readKnowledgeRef("docs/No Such Page")).toBeNull();
    expect(readKnowledgeRef("nope/Self-Hosting")).toBeNull();
    expect(readKnowledgeRef("Self-Hosting")).toBeNull();
    expect(readKnowledgeRef("docs/")).toBeNull();
    expect(readKnowledgeRef("/docs")).toBeNull();
    expect(readKnowledgeRef("docs/Self-Hosting", { part: 0 })).toBeNull();
    expect(readKnowledgeRef("docs/Self-Hosting", { part: 1.5 })).toBeNull();
  });

  it("does not match a heading that only starts with the same letters", () => {
    expect(readKnowledgeRef("docs/Self")).toBeNull();
  });
});

describe("listKnowledgePages", () => {
  it("lists the docs pages in file order, with how many sections each has", () => {
    const pages = listKnowledgePages("docs");
    expect(pages.length).toBeGreaterThan(20);
    const selfHosting = pages.find((p) => p.title === "Self-Hosting")!;
    expect(selfHosting.ref).toBe("docs/Self-Hosting");
    expect(selfHosting.sections).toBeGreaterThan(1);
    expect(new Set(pages.map((p) => p.ref)).size).toBe(pages.length);
    expect(pages[0].title).toBe("Introduction");
  });

  it("lists the legal policies and the changelog releases", () => {
    expect(listKnowledgePages("legal").map((p) => p.title)).toContain(
      "Privacy Policy",
    );
    expect(
      listKnowledgePages("changelog").some((p) =>
        p.title.startsWith("v3.9.0 - "),
      ),
    ).toBe(true);
  });

  it("lists nothing for a source that does not exist", () => {
    expect(listKnowledgePages("nope")).toEqual([]);
  });

  it("gives a ref readKnowledgeRef accepts, for every docs page", () => {
    for (const page of listKnowledgePages("docs"))
      expect(readKnowledgeRef(page.ref), page.ref).not.toBeNull();
  });
});
