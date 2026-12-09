import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  alternativeEntries,
  alternativeHash,
  alternativesIndexHash,
  alternativesShared,
  buildLastModifiedMap,
  categoryHash,
  checkHash,
  checksIndexHash,
  code,
  objectEntry,
} from "../../../scripts/knowledge/seo-last-modified.mjs";

const read = (file: string) =>
  readFileSync(path.join(process.cwd(), file), "utf8");

const check = {
  id: "csp-missing",
  title: "Missing CSP",
  category: "headers",
  severity: "High",
  description: "No policy.",
  riskImpact: "XSS",
  explanation: "Because.",
  fixSteps: ["Add a header"],
  codeExamples: [],
  references: [],
  _idx: 4,
};

describe("buildLastModifiedMap", () => {
  const hashes = { a: "h1", b: "h2" };

  it("keeps the date of a page whose hash did not change", () => {
    const previous = { a: { hash: "h1", lastModified: "2026-01-05" } };
    expect(buildLastModifiedMap(hashes, previous, "2026-12-09").a).toEqual({
      hash: "h1",
      lastModified: "2026-01-05",
    });
  });

  it("gives a changed page the compile date", () => {
    const previous = { a: { hash: "old", lastModified: "2026-01-05" } };
    expect(buildLastModifiedMap(hashes, previous, "2026-12-09").a).toEqual({
      hash: "h1",
      lastModified: "2026-12-09",
    });
  });

  it("dates a new page with the compile date and drops a removed one", () => {
    const previous = { gone: { hash: "x", lastModified: "2026-01-05" } };
    const map = buildLastModifiedMap(hashes, previous, "2026-12-09");
    expect(map.b.lastModified).toBe("2026-12-09");
    expect(Object.keys(map)).toEqual(["a", "b"]);
  });
});

describe("check and listing hashes", () => {
  it("ignores fields the page does not render and key order", () => {
    const reordered = Object.fromEntries(Object.entries(check).reverse());
    expect(checkHash({ ...reordered, _idx: 99 })).toBe(checkHash(check));
  });

  it("changes with a rendered field, such as one fix step", () => {
    expect(checkHash({ ...check, fixSteps: ["Add two headers"] })).not.toBe(
      checkHash(check),
    );
  });

  it("redates the category page for a description but not for a fix step", () => {
    const hash = (c: typeof check) => categoryHash([c], "seo", "meta");
    expect(hash({ ...check, fixSteps: ["other"] })).toBe(hash(check));
    expect(hash({ ...check, description: "Changed." })).not.toBe(hash(check));
    expect(categoryHash([check], "seo2", "meta")).not.toBe(hash(check));
  });

  it("redates /checks for a title but not for a description", () => {
    const hash = (c: typeof check) =>
      checksIndexHash({ headers: [c] }, "meta source");
    expect(hash({ ...check, description: "Changed." })).toBe(hash(check));
    expect(hash({ ...check, title: "Changed" })).not.toBe(hash(check));
  });
});

describe("reading the TypeScript sources as text", () => {
  it("finds a category's entry in CATEGORY_SEO and in CATEGORY_META", () => {
    expect(
      objectEntry(
        read("lib/seo/checks-content.ts"),
        "export const CATEGORY_SEO",
        "headers",
      ),
    ).toContain('heading: "Security Headers Scanner"');
    expect(
      objectEntry(
        read("lib/scanner/category-meta.ts"),
        "export const CATEGORY_META",
        "information-disclosure",
      ),
    ).toContain('label: "Info disclosure"');
  });

  it("is the same for CRLF and LF, and ignores comment lines", () => {
    const lf = "a\n// note\nb\n";
    expect(code(lf.replace(/\n/g, "\r\n"))).toBe(code("a\nb\n"));
  });

  it("splits lib/seo/alternatives.ts into one entry per competitor", () => {
    const source = read("lib/seo/alternatives.ts");
    const entries = alternativeEntries(source);
    expect(Object.keys(entries).length).toBeGreaterThanOrEqual(4);
    expect(entries.detectify).toContain('name: "Detectify"');
    expect(entries.detectify).not.toContain('name: "Intruder"');
    expect(alternativesShared(source)[0]).toContain("licensing:");
  });

  it("redates one comparison page and the index for its own edit only", () => {
    const entries = {
      one: '    slug: "one",\n    name: "One",\n    category: "C",\n    summary:\n      "S",\n    rows: [{ feature: "Pricing model", them: "P" }],',
      two: '    slug: "two",\n    name: "Two",\n    category: "C",\n    summary: "S",\n    rows: [{ feature: "Pricing model", them: "P" }],',
    };
    const shared = ["vr"];
    const faqEdit = {
      ...entries,
      one: `${entries.one}\n    faq: [{ question: "q" }],`,
    };
    // A field the index does not render: only the page itself is redated.
    expect(alternativeHash(faqEdit.one, shared)).not.toBe(
      alternativeHash(entries.one, shared),
    );
    expect(alternativesIndexHash(faqEdit, shared)).toBe(
      alternativesIndexHash(entries, shared),
    );
    // A field the index renders.
    const renamed = { ...entries, one: entries.one.replace('"One"', '"Uno"') };
    expect(alternativesIndexHash(renamed, shared)).not.toBe(
      alternativesIndexHash(entries, shared),
    );
    // The shared answers redate every page.
    expect(alternativeHash(entries.two, ["vr2"])).not.toBe(
      alternativeHash(entries.two, shared),
    );
  });
});
