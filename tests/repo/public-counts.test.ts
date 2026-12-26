import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  ACTIVE_PROBE_COUNT,
  EXACT_CHECK_COUNT,
  EXACT_DETERMINISTIC_CHECK_COUNT,
  EXACT_HEURISTIC_CHECK_COUNT,
  GENERATED_CHECKS_LABEL,
} from "@/lib/config/check-stats.generated";
import { ACTIVE_PROBE_IDS } from "@/lib/scanner/active-probe-catalog";
import { escapeRegExp } from "@/lib/scanner/_helpers";
import {
  ROOT,
  relativePath,
  sourceFiles,
  stripComments,
} from "./_source-files";

/**
 * Public copy states a check count only through the generated constants. A
 * number typed into a page, a message file, the README or a public text file
 * goes stale the next time a check is added, and two of them already had:
 * "905+" and "5 active probes" were live while the code said otherwise. The
 * README is the one file that cannot import, so its count sits between two
 * markers that `npm run build:knowledge` rewrites, and this test pins them.
 */

const SCANNED_DIRS = ["app", "components", "hooks", "lib", "public"];
// Generated from the checks, or history: an old release's notes quote the
// count of their day, and the AI knowledge files are rebuilt from the docs.
const SKIP_PREFIXES = [
  "lib/ai/",
  "lib/changelog/",
  "lib/config/check-stats.generated",
  "lib/scanner/checks-data/",
  // Keyed by the English sentence as it read that day. The page puts its own
  // number into the translation, or shows English (lookup.ts, tested in
  // tests/components/docs/docs-translate.test.tsx).
  "lib/docs/translations/",
  // Internal design notes, shown nowhere: its "800+" is a target from 2025.
  "lib/scanner/LEARNING.md",
];
const TEXT_FILE = /\.(ts|tsx|json|txt|md)$/;
// docs-search-index.json is generated from the docs by build:knowledge.
const SKIP = new Set([
  "public/docs-search-index.json",
  // Written by build-og-image.mjs: the count drawn on the picture, which
  // tests/app/_og/site-card.test.ts holds equal to the real label.
  "lib/config/og-image.generated.ts",
]);

function files(dir: string): string[] {
  const full = path.join(ROOT, dir);
  if (!existsSync(full)) return [];
  if (dir === "app" || dir === "components" || dir === "hooks") {
    return sourceFiles(full);
  }
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (TEXT_FILE.test(e.name)) out.push(p);
    }
  };
  walk(full);
  return out;
}

// A number of three or more digits next to the word "checks", a count beside
// "deterministic" or "heuristic", a count of active probes, and the two stale
// values the live site shows.
const HARDCODED: [RegExp, string][] = [
  [
    /\b\d{1,3}(?:,\d{3})+\+?\s+(?:security\s+)?checks?\b/i,
    "a typed check count",
  ],
  [/\b\d{3,}\+?\s+(?:security\s+)?checks\b/i, "a typed check count"],
  [/\b\d[\d,]*\+?[ \t]+(?:deterministic|heuristic)\b/i, "a typed split count"],
  [/\b\d+\s+active probes\b/i, "a typed active-probe count"],
  [/\b905\b/, "the stale 905 count"],
  [/\b1,?105\b/, "a stale copy of an earlier label"],
  // The current values, so a count copied out of the generated file is caught
  // too, whatever it is the day this runs.
  [
    new RegExp(`\\b${escapeRegExp(GENERATED_CHECKS_LABEL).replace(",", ",?")}`),
    "a typed copy of the current label",
  ],
  [
    new RegExp(`\\b${EXACT_CHECK_COUNT}\\s+(?:security\\s+)?checks?\\b`, "i"),
    "a typed copy of the exact count",
  ],
];

function hardcodedIn(text: string, file: string): string[] {
  const body = /\.tsx?$/.test(file) ? stripComments(text) : text;
  const hits: string[] = [];
  for (const [re, what] of HARDCODED) {
    const m = re.exec(body);
    if (m) hits.push(`${file}: ${what} ("${m[0]}")`);
  }
  return hits;
}

describe("public check counts", () => {
  it("are never typed into app, components, messages, public files or seo copy", () => {
    const hits: string[] = [];
    for (const dir of SCANNED_DIRS) {
      for (const file of files(dir)) {
        const rel = relativePath(file);
        if (SKIP.has(rel) || SKIP_PREFIXES.some((p) => rel.startsWith(p)))
          continue;
        hits.push(...hardcodedIn(readFileSync(file, "utf8"), rel));
      }
    }
    expect(hits).toEqual([]);
  });

  it("are not typed into any language's messages, in any thousands format", () => {
    const digits = String(EXACT_CHECK_COUNT);
    const grouped = `${digits.slice(0, -3)}[.,\\s\\u00a0\\u202f]?${digits.slice(-3)}`;
    const current = new RegExp(`(?<![\\d.,])${grouped}(?![\\d])`);
    // A number of three or more digits beside the word for "check" in the
    // six shipped languages, so "1.105 Prüfungen" or "1 105 vérifications"
    // cannot slip past the English-only patterns above.
    const localized =
      /\d{1,3}(?:[.,\s\u00a0\u202f]\d{3})+\+?\s*(?:件の)?(?:checks?|Prüfungen|comprobaciones|vérifications|verificações|チェック)|\d{3,}\+?\s*(?:件の)?(?:checks?|Prüfungen|comprobaciones|vérifications|verificações|チェック)/i;
    const hits: string[] = [];
    const root = path.join(ROOT, "lib/i18n/messages");
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const f = path.join(d, e.name);
        if (e.isDirectory()) walk(f);
        else if (e.name.endsWith(".json")) {
          const text = readFileSync(f, "utf8");
          for (const re of [current, localized]) {
            const m = re.exec(text);
            if (m) hits.push(`${relativePath(f)}: "${m[0]}"`);
          }
        }
      }
    };
    walk(root);
    expect(hits).toEqual([]);
  });

  it("are not typed into the README outside the generated block", () => {
    const readme = readFileSync(path.join(ROOT, "README.md"), "utf8");
    const outside = readme.replace(
      /<!-- checks-count:start -->[\s\S]*<!-- checks-count:end -->/,
      "",
    );
    expect(hardcodedIn(outside, "README.md")).toEqual([]);
  });

  it("match the generated constants inside the README block", () => {
    const readme = readFileSync(path.join(ROOT, "README.md"), "utf8");
    const block =
      /<!-- checks-count:start -->([\s\S]*)<!-- checks-count:end -->/.exec(
        readme,
      );
    expect(block).not.toBeNull();
    expect(block![1]).toContain(
      `${GENERATED_CHECKS_LABEL} checks: ${EXACT_DETERMINISTIC_CHECK_COUNT} deterministic, ${EXACT_HEURISTIC_CHECK_COUNT} heuristic`,
    );
  });

  it("add up: the split covers every check, and the probe count is the catalog's", () => {
    expect(EXACT_DETERMINISTIC_CHECK_COUNT + EXACT_HEURISTIC_CHECK_COUNT).toBe(
      EXACT_CHECK_COUNT,
    );
    expect(ACTIVE_PROBE_COUNT).toBe(ACTIVE_PROBE_IDS.length);
  });

  it("catches the shapes it exists for", () => {
    for (const bad of [
      "905+ checks",
      "1,105+ deterministic checks",
      "5 active probes",
      "runs 810 security checks",
    ]) {
      expect(hardcodedIn(bad, "x.json")).not.toEqual([]);
    }
    expect(
      hardcodedIn("{checks} checks, {count} active probes", "x.json"),
    ).toEqual([]);
  });
});
