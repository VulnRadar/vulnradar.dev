/**
 * A landing or pricing band pads its sections with one of the documented
 * pairs (CLAUDE.md, "Spacing conventions"):
 *
 *   py-8 sm:py-20    standard (32px on a phone, per the approved home mockup)
 *   py-8 sm:py-24    prominent
 *
 * Two landing bands were py-20 sm:py-28, so the home page breathed
 * differently from /pricing and /demo. The pricing hero and rail are the one
 * deliberate exception: they are the top of a page, not a band in the middle
 * of one, and keep the PRICING_* constants in components/pricing/
 * pricing-sections.ts.
 *
 * Source analysis over every vertical `py-N sm:py-M` pair written as a class
 * in these files.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..", "..", "..");

const ALLOWED = new Set([
  "py-8 sm:py-20",
  "py-8 sm:py-24",
  // The pricing rail, from pricing-sections.ts.
  "py-12 sm:py-16",
]);

function files(): string[] {
  const out: string[] = [];
  for (const dir of ["components/landing", "components/pricing"]) {
    for (const entry of readdirSync(path.join(ROOT, dir))) {
      if (/\.tsx?$/.test(entry)) out.push(`${dir}/${entry}`);
    }
  }
  out.push("app/pricing/page.tsx", "app/landing/page.tsx");
  // The nav is chrome, not a band; its padding is its own height.
  return out.filter((f) => !f.endsWith("landing-nav.tsx"));
}

const PAIR = /\bpy-(\d+(?:\.\d+)?) sm:py-(\d+(?:\.\d+)?)\b/g;

function pairsIn(source: string): string[] {
  return [...source.matchAll(PAIR)].map((m) => `py-${m[1]} sm:py-${m[2]}`);
}

describe("section padding on landing and pricing", () => {
  it("has bands to check", () => {
    const total = files().reduce(
      (n, f) => n + pairsIn(readFileSync(path.join(ROOT, f), "utf8")).length,
      0,
    );
    expect(total).toBeGreaterThan(8);
  });

  it("uses only the documented pairs", () => {
    const strays: string[] = [];
    for (const f of files()) {
      for (const pair of pairsIn(readFileSync(path.join(ROOT, f), "utf8"))) {
        if (!ALLOWED.has(pair)) strays.push(`${f}: ${pair}`);
      }
    }
    expect(strays).toEqual([]);
  });

  it("puts the two prominent landing bands on py-8 sm:py-24", () => {
    for (const f of [
      "components/landing/landing-features.tsx",
      "components/landing/landing-open-source.tsx",
    ]) {
      expect(readFileSync(path.join(ROOT, f), "utf8")).toContain(
        "py-8 sm:py-24",
      );
    }
  });
});
