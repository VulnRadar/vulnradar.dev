import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { highlightsFor } from "@/lib/changelog/highlights";
import { CHANGELOG } from "@/lib/changelog/data";
import { GENERATED_CHECKS_LABEL } from "@/lib/config/check-stats.generated";

const highlights = highlightsFor("4.0.0");
if (!highlights) throw new Error("4.0.0 has no highlights");

const everything = [
  highlights.lead,
  highlights.apiMigration.intro,
  ...highlights.apiMigration.steps,
  ...[...highlights.items, ...highlights.breaking].flatMap((i) => [
    i.title,
    i.body,
  ]),
];

/** The page file a site path is served from, for the routes these link to. */
function pageFile(path: string): string {
  return join(process.cwd(), "app", path, "page.tsx");
}

describe("4.0.0 highlights", () => {
  it("has 10 to 15 items, some breaking changes and at most 6 migration steps", () => {
    expect(highlights.items.length).toBeGreaterThanOrEqual(10);
    expect(highlights.items.length).toBeLessThanOrEqual(15);
    expect(highlights.breaking.length).toBeGreaterThan(0);
    expect(highlights.apiMigration.steps.length).toBeLessThanOrEqual(6);
    expect(highlights.apiMigration.steps.length).toBeGreaterThan(0);
  });

  it("links only to pages (and anchors) that exist", () => {
    const hrefs = [
      ...highlights.items,
      ...highlights.breaking,
      { href: highlights.apiMigration.href },
    ].map((i) => i.href);
    for (const href of hrefs) {
      const [path, anchor] = href.split("#");
      expect(path.startsWith("/"), href).toBe(true);
      expect(existsSync(pageFile(path)), href).toBe(true);
      if (anchor) {
        expect(readFileSync(pageFile(path), "utf8"), href).toContain(
          `id="${anchor}"`,
        );
      }
    }
  });

  it("uses no em dash, en dash or middle dot", () => {
    for (const text of everything)
      expect(text).not.toMatch(/[\u2014\u2013\u00b7]/);
  });

  it("reads the check count instead of typing it", () => {
    expect(highlights.items.map((i) => i.title).join("\n")).toContain(
      GENERATED_CHECKS_LABEL,
    );
    const source = readFileSync(
      join(process.cwd(), "lib/changelog/highlights.ts"),
      "utf8",
    );
    expect(source).not.toMatch(/\d{3,}\+/);
  });

  it("points the migration at the guide that lists every difference", () => {
    expect(highlights.apiMigration.href).toBe("/docs/api/migrate-v4");
  });

  it("is the only version with highlights, and 4.0.0 is a real release", () => {
    expect(CHANGELOG.some((r) => r.version === "4.0.0")).toBe(true);
    expect(highlightsFor("3.9.1")).toBeNull();
    expect(highlightsFor("nope")).toBeNull();
  });
});
