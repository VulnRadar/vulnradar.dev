/**
 * issue-detail's text and headings (ux-a11y-2, ux-design-11).
 *
 * Source-text assertions, like finding-detail-a11y.test.ts: the file is a
 * client component and the claims are about which classes it writes.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { withEnglish } from "./_english";

const SRC = withEnglish(
  fs.readFileSync(
    path.resolve(__dirname, "../../../components/scanner/issue-detail.tsx"),
    "utf8",
  ),
);

describe("issue-detail's text and headings", () => {
  it("sets no text in a faded muted-foreground or foreground", () => {
    expect(SRC).not.toMatch(/text-muted-foreground\/\d+/);
    expect(SRC).not.toMatch(/text-foreground\/\d+/);
  });

  it("has no uppercase eyebrow as an h2; the section titles are panel-tier headings", () => {
    const h2s = [...SRC.matchAll(/<h2 className="([^"]*)">/g)].map((m) => m[1]);
    expect(h2s.length).toBeGreaterThanOrEqual(3);
    for (const className of h2s) expect(className).not.toContain("uppercase");
    for (const title of [
      "What the scanner saw",
      "What this means",
      "If left unfixed",
    ]) {
      expect(SRC).toMatch(
        new RegExp(
          `<h2 className="text-base font-semibold tracking-tight text-foreground">\\s*${title}\\s*</h2>`,
        ),
      );
    }
  });

  it("reads and compares a due date through the shared date helpers, not its own local-time ones", () => {
    expect(SRC).toContain('from "./due-date"');
    expect(SRC).not.toMatch(/function toDateInputValue/);
    expect(SRC).not.toMatch(/function isOverdue/);
    expect(SRC).not.toMatch(/\.getMonth\(\)|\.setHours\(/);
  });
});
