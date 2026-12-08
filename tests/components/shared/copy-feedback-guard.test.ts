/**
 * A copy button goes through useCopyFeedback (components/shared/
 * copy-feedback.tsx). Eleven hand-rolled ones called copyToClipboard
 * themselves and kept their own timer: no announcement for a screen reader, a
 * setTimeout that outlived the unmount, and a "Copied" that stayed up for
 * 1500, 1800 or 2000ms depending on the surface.
 *
 * A file under app/ or components/ that imports copyToClipboard must also
 * import useCopyFeedback, or be on ANNOUNCES_ITSELF with the reason it does
 * not need the hook. The list is closed: a new entry needs the same sentence.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..", "..", "..");

/** File to why a screen-reader user still hears the copy happen. */
const ANNOUNCES_ITSELF: Record<string, string> = {
  "components/compare/compare-actions-menu.tsx":
    "the confirmation is a toast, which is a live region",
  "components/shared/copyable-heading.tsx":
    "renders its own role=status announcement beside the heading",
};

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (/\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

const IMPORTS_COPY = /import\s*\{[^}]*\bcopyToClipboard\b[^}]*\}\s*from/;
const IMPORTS_HOOK = /\buseCopyFeedback\b/;

describe("copy buttons", () => {
  const importers = ["app", "components"]
    .flatMap((d) => sourceFiles(path.join(ROOT, d)))
    .map((file) => ({
      rel: path.relative(ROOT, file).replace(/\\/g, "/"),
      source: readFileSync(file, "utf8"),
    }))
    .filter(({ source }) => IMPORTS_COPY.test(source));

  it("finds files that copy", () => {
    expect(importers.length).toBeGreaterThan(0);
  });

  it("use useCopyFeedback unless they announce the copy themselves", () => {
    const strays = importers
      .filter(
        ({ rel, source }) =>
          !IMPORTS_HOOK.test(source) && !(rel in ANNOUNCES_ITSELF),
      )
      .map(({ rel }) => rel);
    expect(strays).toEqual([]);
  });

  it("keeps the allow-list honest", () => {
    const names = new Set(importers.map(({ rel }) => rel));
    for (const rel of Object.keys(ANNOUNCES_ITSELF)) {
      expect(names.has(rel), `${rel} no longer imports copyToClipboard`).toBe(
        true,
      );
    }
  });

  it("the error page announces its copy", () => {
    const source = readFileSync(path.join(ROOT, "app/error.tsx"), "utf8");
    expect(source).toMatch(/useCopyFeedback/);
    expect(source).toMatch(/CopiedAnnouncement/);
    expect(source).not.toMatch(/copyToClipboard/);
    expect(source).not.toMatch(/setTimeout/);
  });
});
