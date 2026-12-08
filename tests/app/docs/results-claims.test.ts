import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";

import {
  CONFIG_SAFETY_CAUTION_HIGH_HARDENING_WEIGHT,
  CONFIG_SAFETY_CAUTION_MEDIUM_EXPLOIT_WEIGHT,
  CONFIG_SAFETY_UNSAFE_CRITICAL_EXPLOIT_WEIGHT,
  CONFIG_SAFETY_UNSAFE_HIGH_EXPLOIT_WEIGHT,
} from "@/lib/config/config-values";
import { getSafetyRating } from "@/lib/scanner/safety-rating";
import { GRADE_THRESHOLDS, SITE_GRADE_SUMMARY } from "@/lib/scanner/site-grade";
import { SAFETY_RATING_LABEL } from "@/components/public-scans/public-scans-types";
import {
  EXPLOITABLE_EXAMPLE,
  HARDENING_EXAMPLE,
  VERDICT_ORDER,
  VERDICT_THRESHOLDS,
  VERDICT_WORD,
  WORKED_EXAMPLE,
  FIXED_EXAMPLE,
  gradeRows,
  scenarioRows,
  scoreOf,
} from "@/app/docs/results/results-data";

vi.mock("next/navigation", () => ({
  usePathname: () => "/docs/results",
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));

const read = (file: string) => readFileSync(file, "utf8");
const page = read("app/docs/results/page.tsx");
const code = page.replace(/\/\*[\s\S]*?\*\//g, "");

describe("/docs/results renders the thresholds, it does not restate them", () => {
  it("has no literal comparison against a number", () => {
    expect(code).not.toMatch(/(>=|<=)\s*\d/);
    expect(code).not.toMatch(/\bat least \d|\b(two|three|five) or more\b/i);
  });

  it("names every CONFIG_SAFETY constant the verdict reads", () => {
    for (const name of [
      "CONFIG_SAFETY_UNSAFE_CRITICAL_EXPLOIT_WEIGHT",
      "CONFIG_SAFETY_UNSAFE_HIGH_EXPLOIT_WEIGHT",
      "CONFIG_SAFETY_CAUTION_MEDIUM_EXPLOIT_WEIGHT",
      "CONFIG_SAFETY_CAUTION_HIGH_HARDENING_WEIGHT",
    ]) {
      expect(code, name).toContain(name);
    }
    expect(Object.values(VERDICT_THRESHOLDS)).toEqual([
      CONFIG_SAFETY_UNSAFE_CRITICAL_EXPLOIT_WEIGHT,
      CONFIG_SAFETY_UNSAFE_HIGH_EXPLOIT_WEIGHT,
      CONFIG_SAFETY_CAUTION_MEDIUM_EXPLOIT_WEIGHT,
      CONFIG_SAFETY_CAUTION_HIGH_HARDENING_WEIGHT,
    ]);
  });

  it("uses the verdict thresholds in the table", () => {
    for (const key of Object.keys(VERDICT_THRESHOLDS)) {
      expect(code).toContain(`VERDICT_THRESHOLDS.${key}`);
    }
  });

  it("has every section the concept template and the spec name", () => {
    for (const id of [
      "model",
      "severity",
      "exploitable",
      "verdict",
      "danger-score",
      "grade",
      "confidence",
      "ai",
      "feedback",
      "example",
      "for-you",
      "next",
    ]) {
      expect(code, id).toContain(`id="${id}"`);
    }
    expect(code).toContain("/docs/troubleshooting#incomplete");
    expect(code).toContain("/docs/triage#false-positives");
  });
});

describe("the grade table", () => {
  it("has one row per threshold, in order, covering 0 to 10 with no gap", () => {
    const rows = gradeRows();
    expect(rows.map((r) => r.grade)).toEqual(
      GRADE_THRESHOLDS.map((t) => t.grade),
    );
    expect(rows.map((r) => r.range)).toEqual([
      "0",
      "1 to 2",
      "3 to 4",
      "5 to 6",
      "7 to 8",
      "9 to 10",
    ]);
    for (const row of rows) {
      expect(row.meaning).toBe(
        SITE_GRADE_SUMMARY[row.grade as keyof typeof SITE_GRADE_SUMMARY],
      );
    }
  });
});

describe("the verdict wording", () => {
  it("is the word the badge and the lists use", () => {
    expect(VERDICT_WORD).toEqual(SAFETY_RATING_LABEL);
    expect(VERDICT_ORDER).toEqual(["safe", "caution", "unsafe"]);
  });

  it("classes the example titles the way the page says", () => {
    const sample = (title: string) =>
      WORKED_EXAMPLE.find((f) => f.title === title)!;
    expect(getSafetyRating([sample(EXPLOITABLE_EXAMPLE)])).toBe("caution");
    expect(
      getSafetyRating([{ ...sample(HARDENING_EXAMPLE), severity: "high" }]),
    ).toBe("safe");
  });
});

describe("the scored examples", () => {
  it("the worked example is Caution, held at the top of its band", () => {
    expect(scoreOf(WORKED_EXAMPLE)).toEqual({
      verdict: "caution",
      score: 7,
      grade: "D",
    });
  });

  it("fixing the exploitable finding leaves a Clean verdict", () => {
    expect(scoreOf(FIXED_EXAMPLE).verdict).toBe("safe");
    expect(scoreOf(FIXED_EXAMPLE).score).toBeLessThan(
      scoreOf(WORKED_EXAMPLE).score,
    );
  });

  it("a Clean site grades no worse than B, Caution C or D, Exploitable D or F", () => {
    const allowed = {
      safe: ["A+", "A", "B"],
      caution: ["C", "D"],
      unsafe: ["D", "F"],
    } as const;
    const rows = scenarioRows();
    expect(rows.length).toBeGreaterThan(3);
    for (const row of rows) {
      expect(allowed[row.verdict], row.label).toContain(row.grade);
    }
    expect(new Set(rows.map((r) => r.verdict)).size).toBe(3);
  });
});

describe("the API fields the page names exist", () => {
  const types = read("lib/scanner/types.ts");
  it.each([
    "dangerScore",
    "engineConfidence",
    "incomplete",
    "siteGrade",
    "aiVerdict",
    "aiConfidence",
  ])("%s", (field) => {
    expect(types).toMatch(new RegExp(`\\b${field}\\??:`));
    expect(code).toContain(field);
  });
});

describe("the page renders", () => {
  it("shows the verdict words and the worked numbers", async () => {
    const mod = await import("@/app/docs/results/page");
    const html = renderToStaticMarkup(createElement(mod.default));
    for (const word of Object.values(VERDICT_WORD)) {
      expect(html).toContain(word);
    }
    expect(html).toContain("How a scan is scored");
    expect(html).not.toMatch(/[–—·]/);
  });
});
