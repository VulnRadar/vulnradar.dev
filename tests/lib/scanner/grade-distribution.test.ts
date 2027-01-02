/**
 * The danger score curve over 2,000 synthetic scans: every letter happens, none
 * swallows the scale, and every scan lands where its golden row says.
 *
 * tests/fixtures/scoring/finding-sets.json was drawn once from the check
 * registry with a seeded generator (no real site's data), shaped like real
 * scans: most sites a handful of hardening gaps, mostly the common medium and
 * low ones, and a tail with exploitable findings, a few with their confidence
 * lowered by the noisy-check discount. Under the old curve the same sets
 * graded A+ 721, A 728, B 3, C 0, D 75, F 473: two humps and a letter that
 * could not happen.
 *
 * goldenGrade below is the curve written from the golden rows
 * (tests/lib/scanner/site-grade.test.ts), not from the code: it counts what
 * each row names and uses the weights only for the A and B line, which is
 * a weight by definition.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import type { SiteGrade } from "@/lib/scanner/site-grade";
import { tierOf } from "@/lib/scanner/finding-tier";
import { scoreLetter } from "./_score-letter";
import {
  CONFIG_SAFETY_UNSAFE_CRITICAL_EXPLOIT_WEIGHT,
  CONFIG_SAFETY_UNSAFE_HIGH_EXPLOIT_WEIGHT,
  CONFIG_SAFETY_CAUTION_MEDIUM_EXPLOIT_WEIGHT,
  CONFIG_SAFETY_CAUTION_HIGH_HARDENING_WEIGHT,
} from "@/lib/config/config-values";

interface Finding {
  id: string;
  severity: string;
  confidence: number;
}

const fixture = JSON.parse(
  fs.readFileSync(
    path.resolve(__dirname, "../../fixtures/scoring/finding-sets.json"),
    "utf8",
  ),
) as {
  checks: [string, string, number][];
  sets: (number | [number, number])[][];
};

const sets: Finding[][] = fixture.sets.map((set) =>
  set.map((entry, k) => {
    const [index, discounted] = Array.isArray(entry) ? entry : [entry];
    const [checkId, severity, confidence] = fixture.checks[index];
    return {
      id: `${checkId}--s${k}`,
      severity,
      confidence: discounted ?? confidence,
    };
  }),
);

const SEVERITY_WEIGHT: Record<string, number> = {
  critical: 4,
  high: 2,
  medium: 1,
  low: 0.3,
};
const TIER_WEIGHT = {
  exploitable: 1.5,
  hardening: 0.6,
  informational: 0.05,
  other: 0.05,
};
const SERIOUS = new Set(["medium", "high", "critical"]);
const HIGH = new Set(["high", "critical"]);

/** high 80 and up, medium 60 to 79, low under 60. */
const sure = (f: Finding) => f.confidence >= 80;
const fair = (f: Finding) => f.confidence >= 60 && f.confidence < 80;

function goldenGrade(findings: Finding[]): SiteGrade {
  const above = findings.filter((f) => f.severity !== "info");
  // Only a sure exploitable finding counts as exploitable in the verdict; a
  // fairly sure one counts as hardening, and an unsure one not at all.
  const exploit = (severity: string) =>
    above.filter(
      (f) => sure(f) && tierOf(f) === "exploitable" && f.severity === severity,
    ).length;
  const highHardening = above.filter(
    (f) =>
      (f.severity === "high" || f.severity === "critical") &&
      ((sure(f) && tierOf(f) === "hardening") ||
        (fair(f) &&
          (tierOf(f) === "hardening" || tierOf(f) === "exploitable"))),
  ).length;

  if (exploit("critical") >= CONFIG_SAFETY_UNSAFE_CRITICAL_EXPLOIT_WEIGHT)
    return "F";
  if (exploit("high") >= CONFIG_SAFETY_UNSAFE_HIGH_EXPLOIT_WEIGHT) return "D";
  if (exploit("high") >= 1) return "D";
  if (
    exploit("medium") >= CONFIG_SAFETY_CAUTION_MEDIUM_EXPLOIT_WEIGHT ||
    highHardening >= CONFIG_SAFETY_CAUTION_HIGH_HARDENING_WEIGHT
  )
    return "C";
  if (above.length === 0) return "A+";
  if (exploit("medium") >= 1) return "B";
  if (above.some((f) => sure(f) && HIGH.has(f.severity))) return "B";
  const missing = (id: string) =>
    above.some(
      (f) => sure(f) && SERIOUS.has(f.severity) && f.id.startsWith(`${id}--`),
    );
  if (
    missing("csp-missing") &&
    missing("hsts-missing") &&
    missing("clickjack-missing") &&
    missing("xcto-missing")
  )
    return "B";
  const serious = above.some(
    (f) =>
      SERIOUS.has(f.severity) &&
      (tierOf(f) === "exploitable" || tierOf(f) === "hardening"),
  );
  if (!serious) return "A";
  const weight = above.reduce(
    (sum, f) =>
      sum +
      (SEVERITY_WEIGHT[f.severity] ?? 0.1) *
        TIER_WEIGHT[tierOf(f)] *
        (sure(f) ? 1 : fair(f) ? 0.5 : 0.25),
    0,
  );
  return Math.round(weight) >= 3 ? "B" : "A";
}

describe("the grade distribution over 2,000 synthetic scans", () => {
  const grades = sets.map((findings) => scoreLetter(findings));
  const histogram = new Map<SiteGrade, number>();
  for (const g of grades) histogram.set(g, (histogram.get(g) ?? 0) + 1);

  it("is drawn from 2,000 sets", () => {
    expect(sets).toHaveLength(2000);
  });

  it("uses every letter", () => {
    expect([...histogram.keys()].sort()).toEqual(
      ["A", "A+", "B", "C", "D", "F"].sort(),
    );
  });

  it("puts no more than 45% of sites on one letter", () => {
    for (const [grade, count] of histogram) {
      expect(count / sets.length, grade).toBeLessThanOrEqual(0.45);
    }
  });

  it("grades every set the way its golden row says", () => {
    const wrong = sets
      .map((findings, i) => ({
        i,
        got: grades[i],
        want: goldenGrade(findings),
      }))
      .filter(({ got, want }) => got !== want);
    expect(wrong).toEqual([]);
  });
});
