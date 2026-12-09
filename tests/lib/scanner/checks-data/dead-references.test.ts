/**
 * A reference link that answered 404, 410 or a host that no longer resolves is
 * worse than no link: the check page sends a reader to an error page under a
 * heading that promises a source. dead-references.json lists every URL that
 * was replaced or deleted, with the category file it came from, and this test
 * fails while that file still names it, so a dead link cannot come back by a
 * copy from an older page. A 403 or a bot challenge is not dead and is never
 * listed here. The header, content and remaining categories each add their own
 * entries to the one list.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

interface DeadReference {
  url: string;
  category: string;
  status: number | string;
  /** The page that now holds the material, or null when the link was deleted. */
  replacement: string | null;
}

const DIR = join(process.cwd(), "lib", "scanner", "checks-data");

// A category is a checks-data file: active-probes.json has no entry in
// ALL_CATEGORIES but its reference links are as capable of dying as any other.
const CATEGORIES = readdirSync(DIR)
  .filter((name) => name.endsWith(".json"))
  .map((name) => name.replace(/\.json$/, ""));

const dead = JSON.parse(
  readFileSync(
    join(
      process.cwd(),
      "tests",
      "lib",
      "scanner",
      "checks-data",
      "dead-references.json",
    ),
    "utf8",
  ),
) as DeadReference[];

function referencesIn(category: string): string[] {
  const checks = JSON.parse(
    readFileSync(join(DIR, `${category}.json`), "utf8"),
  ) as { references?: string[] }[];
  return checks.flatMap((check) => check.references ?? []);
}

describe("dead reference links", () => {
  it("lists entries with a known category and an https replacement or null", () => {
    expect(dead.length).toBeGreaterThan(0);
    for (const entry of dead) {
      expect(entry.url, entry.url).toMatch(/^https:\/\//);
      expect(CATEGORIES, entry.url).toContain(entry.category);
      expect(
        entry.replacement === null || entry.replacement.startsWith("https://"),
        entry.url,
      ).toBe(true);
      expect(entry.replacement, entry.url).not.toBe(entry.url);
    }
  });

  it("lists each url once per category", () => {
    const keys = dead.map((entry) => `${entry.category} ${entry.url}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("is no longer referenced by the category file it came from", () => {
    const stillThere = dead
      .filter((entry) => referencesIn(entry.category).includes(entry.url))
      .map((entry) => `${entry.category}: ${entry.url}`);
    expect(stillThere).toEqual([]);
  });

  it("keeps a replacement in the same category file", () => {
    const missing = dead
      .filter(
        (entry) =>
          entry.replacement &&
          !referencesIn(entry.category).includes(entry.replacement),
      )
      .map((entry) => `${entry.category}: ${entry.replacement}`);
    expect(missing).toEqual([]);
  });
});
