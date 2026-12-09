import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const css = readFileSync(join(process.cwd(), "public", "sitemap.css"), "utf8");
// Comments can mention anything; the rules are what the browser reads.
const rules = css.replace(/\/\*[\s\S]*?\*\//g, "");

/** The declarations of every rule whose selector list contains `selector`. */
function declarationsOf(selector: string): string {
  const found = [...rules.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].filter((m) =>
    m[1].split(",").some((s) => s.trim() === selector),
  );
  return found.map((m) => m[2]).join(";");
}

describe("public/sitemap.css", () => {
  it("opens with the two namespace rules, before anything else", () => {
    const statements = rules
      .split(/[;{}]/)
      .map((s) => s.trim())
      .filter(Boolean);
    expect(statements[0]).toBe(
      "@namespace url(http://www.sitemaps.org/schemas/sitemap/0.9)",
    );
    expect(statements[1]).toBe(
      "@namespace xhtml url(http://www.w3.org/1999/xhtml)",
    );
    expect(rules.indexOf("@namespace")).toBeLessThan(rules.indexOf("urlset"));
  });

  it("styles urlset, url, loc, lastmod and the xhtml links", () => {
    for (const selector of [
      "urlset",
      "urlset::before",
      "url",
      "loc",
      "lastmod",
      "xhtml|link",
    ]) {
      expect(declarationsOf(selector), selector).not.toBe("");
    }
  });

  it("shows each alternate as its hreflang and href", () => {
    expect(declarationsOf("xhtml|link")).toMatch(/display:\s*block/);
    expect(declarationsOf("xhtml|link::before")).toContain(
      'content: attr(hreflang) " " attr(href)',
    );
  });

  it("follows the light and dark preference", () => {
    expect(rules).toContain("@media (prefers-color-scheme: dark)");
  });

  it("pulls in nothing: no @import and no url() beyond the two namespaces", () => {
    expect(rules).not.toContain("@import");
    expect([...rules.matchAll(/url\(([^)]*)\)/g)].map((m) => m[1])).toEqual([
      "http://www.sitemaps.org/schemas/sitemap/0.9",
      "http://www.w3.org/1999/xhtml",
    ]);
  });

  it("has no em dash, en dash or middle dot", () => {
    expect(css).not.toMatch(/[—–·]/);
  });
});
