/**
 * The route lists the wave 8g gate loads (tests/e2e/routes/*.json) are written
 * by different clusters, and they had drifted: one loaded /teams/<id>, which
 * is not a route (the team page is /teams?team=<id>), and /shared/<scan id>,
 * where /shared takes a share token; and placeholders were spelled six ways
 * ({token}, :teamId, SEED_SCAN_A, {seeded-...}). One spelling, {camelCase},
 * and every path has to land on a page that exists in app/.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..", "..");
const DIR = path.join(ROOT, "tests", "e2e", "routes");
const APP = path.join(ROOT, "app");

const lists = fs
  .readdirSync(DIR)
  .filter((f) => f.endsWith(".json"))
  .map((file) => ({
    file,
    paths: (
      JSON.parse(fs.readFileSync(path.join(DIR, file), "utf8")) as {
        routes: { path: string }[];
      }
    ).routes.map((r) => r.path),
  }));

const PLACEHOLDER = /{[^}]*}/g;
const GOOD_PLACEHOLDER = /^{[a-z][A-Za-z]*}$/;

/** Whether app/ has a page for this pathname: a static folder, else a dynamic one. */
function hasPage(pathname: string): boolean {
  let dir = APP;
  for (const segment of pathname.split("/").filter(Boolean)) {
    const entries = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory());
    const literal =
      !segment.startsWith("{") && entries.find((e) => e.name === segment);
    const dynamic = entries.find((e) => /^\[[^.]/.test(e.name));
    const next = literal || dynamic;
    if (!next) return false;
    dir = path.join(dir, next.name);
  }
  return fs.existsSync(path.join(dir, "page.tsx"));
}

describe("the wave 8g route lists", () => {
  it("found the lists", () => {
    expect(lists.length).toBeGreaterThanOrEqual(8);
  });

  it.each(lists)("$file spells every placeholder {camelCase}", ({ paths }) => {
    for (const p of paths) {
      for (const ph of p.match(PLACEHOLDER) ?? []) {
        expect(ph, p).toMatch(GOOD_PLACEHOLDER);
      }
      expect(p, p).not.toMatch(/[:]{1}[a-z]|SEED_/);
    }
  });

  it.each(lists)("$file lists only paths that are pages", ({ paths }) => {
    for (const p of paths) {
      const pathname = p.split("?")[0];
      expect(pathname.startsWith("/"), p).toBe(true);
      expect(hasPage(pathname), p).toBe(true);
    }
  });

  it("knows a path that is not a page when it sees one", () => {
    expect(hasPage("/teams/{teamId}")).toBe(false);
    expect(hasPage("/teams")).toBe(true);
    expect(hasPage("/shared/{token}")).toBe(true);
  });
});
