/**
 * The findings list's confidence filter and sort, as plain functions. The
 * thresholds come from lib/scanner/confidence.ts: no number in here is the
 * engine's 80 or 60 typed a second time.
 */
import { describe, expect, it } from "vitest";
import {
  filterFindings,
  matchesConfidenceFilter,
  parseConfidenceFilter,
  shownConfidence,
  type FindingFilters,
} from "@/components/scanner/finding-list";
import { SEVERITY_ORDER } from "@/components/scanner/severity-badge";
import {
  CONFIDENCE_THRESHOLDS,
  LEGACY_CONFIDENCE,
} from "@/lib/scanner/confidence";
import type { Vulnerability } from "@/lib/scanner/types";

const HIGH = CONFIDENCE_THRESHOLDS.high;
const MEDIUM = CONFIDENCE_THRESHOLDS.medium;
const LOW = MEDIUM - 1;

function finding(id: string, over: Partial<Vulnerability> = {}): Vulnerability {
  return {
    id,
    title: id,
    severity: "medium",
    category: "headers",
    description: "",
    evidence: "",
    riskImpact: "",
    explanation: "",
    fixSteps: [],
    codeExamples: [],
    ...over,
  };
}

const ALL: FindingFilters = {
  severities: new Set(SEVERITY_ORDER),
  category: "all",
  query: "",
  newOnly: false,
  newIds: new Set(),
  sortAsc: false,
};

const FINDINGS = [
  finding("high", { confidence: HIGH }),
  finding("medium", { confidence: MEDIUM }),
  finding("low", { confidence: LOW }),
  finding("legacy"),
];

const ids = (list: Vulnerability[]) => list.map((f) => f.id);

describe("parseConfidenceFilter", () => {
  it("reads the two filters and treats anything else as no filter", () => {
    expect(parseConfidenceFilter("high")).toBe("high");
    expect(parseConfidenceFilter("medium")).toBe("medium");
    expect(parseConfidenceFilter("")).toBe("all");
    expect(parseConfidenceFilter("low")).toBe("all");
    expect(parseConfidenceFilter("HIGH")).toBe("all");
  });
});

describe("shownConfidence", () => {
  it("counts a finding stored before the engine wrote a score at the engine's default", () => {
    expect(shownConfidence(finding("legacy"))).toBe(LEGACY_CONFIDENCE);
    expect(matchesConfidenceFilter(finding("legacy"), "high")).toBe(true);
  });
});

describe("filtering by confidence", () => {
  it("keeps everything for all", () => {
    expect(
      filterFindings(FINDINGS, { ...ALL, confidence: "all" }),
    ).toHaveLength(4);
    expect(filterFindings(FINDINGS, ALL)).toHaveLength(4);
  });

  it("keeps high confidence only for high, with the legacy row counted high", () => {
    expect(
      ids(filterFindings(FINDINGS, { ...ALL, confidence: "high" })).sort(),
    ).toEqual(["high", "legacy"]);
  });

  it("drops only the low ones for medium and up", () => {
    expect(
      ids(filterFindings(FINDINGS, { ...ALL, confidence: "medium" })).sort(),
    ).toEqual(["high", "legacy", "medium"]);
  });

  it("puts the band edges on the right side of the engine's thresholds", () => {
    const edge = [
      finding("at-high", { confidence: HIGH }),
      finding("under-high", { confidence: HIGH - 1 }),
      finding("at-medium", { confidence: MEDIUM }),
      finding("under-medium", { confidence: MEDIUM - 1 }),
    ];
    expect(ids(filterFindings(edge, { ...ALL, confidence: "high" }))).toEqual([
      "at-high",
    ]);
    expect(
      ids(filterFindings(edge, { ...ALL, confidence: "medium" })).sort(),
    ).toEqual(["at-high", "at-medium", "under-high"]);
  });
});

describe("sorting by confidence", () => {
  it("puts the surest first, ties falling back to severity then title", () => {
    const list = [
      finding("b", { confidence: 70, severity: "low" }),
      finding("a", { confidence: 90, severity: "low" }),
      finding("c", { confidence: 70, severity: "high" }),
    ];
    expect(ids(filterFindings(list, { ...ALL, sortBy: "confidence" }))).toEqual(
      ["a", "c", "b"],
    );
  });

  it("keeps the severity order when no confidence sort is asked for", () => {
    const list = [
      finding("a", { confidence: 90, severity: "low" }),
      finding("c", { confidence: 70, severity: "high" }),
    ];
    expect(ids(filterFindings(list, { ...ALL, sortBy: "severity" }))).toEqual([
      "c",
      "a",
    ]);
  });

  it("still sorts a false-positive mark last", () => {
    const list = [
      finding("marked", { confidence: 99, suppressed: true }),
      finding("live", { confidence: 10 }),
    ];
    expect(ids(filterFindings(list, { ...ALL, sortBy: "confidence" }))).toEqual(
      ["live", "marked"],
    );
  });
});
