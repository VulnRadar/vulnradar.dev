import { describe, it, expect, vi } from "vitest";
import type { ScanResult, Vulnerability } from "@/lib/scanner/types";

/**
 * GitHub code scanning reads two things off a SARIF file to decide how loudly
 * to show an alert: the rule's `properties.precision` and the result's `rank`.
 * Precision follows the check's evidence class, which is a property of the
 * check and not of one scan, so the class table is stubbed here: this suite
 * proves the mapping, tests/lib/scanner/evidence-class.test.ts proves the table.
 */

const CLASSES: Record<string, string> = {
  "git-head-exposed": "proof",
  "hsts-missing": "observed",
  "xss-indicators": "inferred",
  "weak-signal": "heuristic",
};
vi.mock("@/lib/scanner/evidence-class", () => ({
  evidenceClassOf: (checkId: string) => CLASSES[checkId],
}));

const { generateSarifReport } = await import("@/lib/reports/sarif-report");

function finding(overrides: Partial<Vulnerability> = {}): Vulnerability {
  return {
    id: "hsts-missing--abc123",
    title: "Missing HSTS Header",
    severity: "medium",
    category: "headers",
    description: "No Strict-Transport-Security header.",
    evidence: "Header absent.",
    riskImpact: "Downgrade attacks stay possible.",
    explanation: "x",
    fixSteps: [],
    codeExamples: [],
    ...overrides,
  };
}

function result(findings: Vulnerability[]): ScanResult {
  return {
    url: "https://example.com",
    scannedAt: "2026-01-15T10:30:00.000Z",
    duration: 1,
    findings,
    summary: {
      critical: 0,
      high: 0,
      medium: findings.length,
      low: 0,
      info: 0,
      total: findings.length,
    },
  };
}

describe("SARIF confidence", () => {
  it.each([
    ["git-head-exposed--a1", "very-high"],
    ["hsts-missing--a1", "high"],
    ["xss-indicators--a1", "medium"],
    ["weak-signal--a1", "low"],
  ])("gives the rule for %s the precision %s", (id, precision) => {
    const run = generateSarifReport(result([finding({ id })])).runs[0];
    expect(run.tool.driver.rules[0].properties.precision).toBe(precision);
  });

  it("leaves precision out for a check with no evidence class", () => {
    const run = generateSarifReport(
      result([finding({ id: "retired-check--a1" })]),
    ).runs[0];
    expect(run.tool.driver.rules[0].properties).not.toHaveProperty("precision");
  });

  it("ranks each result by its confidence, and leaves rank out when there is none", () => {
    const run = generateSarifReport(
      result([
        finding({ id: "hsts-missing--a1", confidence: 92 }),
        finding({ id: "hsts-missing--a2" }),
        // A JSONB row can hold null, and SARIF's schema refuses a null rank.
        finding({
          id: "hsts-missing--a3",
          confidence: null as unknown as number,
        }),
      ]),
    ).runs[0];
    expect(run.results[0].rank).toBe(92);
    expect(run.results[1]).not.toHaveProperty("rank");
    expect(run.results[2]).not.toHaveProperty("rank");
  });

  it("says in the run's properties how many findings a minimum confidence left out", () => {
    const filtered = generateSarifReport(result([finding()]), {
      excludedLowConfidence: 3,
    }).runs[0];
    expect(filtered.properties).toEqual({ excludedLowConfidence: 3 });
    const whole = generateSarifReport(result([finding()])).runs[0];
    expect(whole).not.toHaveProperty("properties");
  });
});
