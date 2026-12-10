import { describe, expect, it } from "vitest";
import {
  AI_CONFIDENCE_MAX,
  AI_CONFIRMED_MAX,
  AI_FP_MAX,
  CONFIDENCE_FLOOR,
  CONFIDENCE_GRADE_WEIGHT,
  CONFIDENCE_MAX,
  CONFIDENCE_MIN,
  CONFIDENCE_THRESHOLDS,
  HISTORY_TRUSTED_EFFECT,
  LEGACY_CONFIDENCE,
  MAX_FACTORS,
  MAX_REASON_LENGTH,
  RECHECK_EFFECT,
  aiFactor,
  combineConfidence,
  confidenceLabel,
  evidenceFactor,
  gradeConfidence,
  gradeWeight,
  historyFactor,
  methodForLegacyType,
  recheckFactor,
  youFactor,
} from "@/lib/scanner/confidence";
import type { CheckAccuracyCounts } from "@/lib/scanner/check-accuracy";
import { METHOD_CONFIDENCE } from "@/lib/scanner/check-types";

function counts(confirmed: number, falsePositive: number): CheckAccuracyCounts {
  const total = confirmed + falsePositive;
  return {
    confirmed,
    falsePositive,
    notApplicable: 0,
    total,
    users: total,
    humanUsers: total,
    humanRows: total,
    aiRows: 0,
    aiHosts: 0,
    aiFpHosts: 0,
    falsePositiveRate:
      total === 0 ? 0 : Math.round((falsePositive / total) * 1000) / 10,
    retired: false,
  };
}

const evidence = {
  confidence: 95,
  reason: "Read directly from a response header.",
};

describe("confidenceLabel", () => {
  it("is high from 80, medium from 60, low below", () => {
    expect(confidenceLabel(CONFIDENCE_THRESHOLDS.high)).toBe("high");
    expect(confidenceLabel(99)).toBe("high");
    expect(confidenceLabel(79)).toBe("medium");
    expect(confidenceLabel(CONFIDENCE_THRESHOLDS.medium)).toBe("medium");
    expect(confidenceLabel(59)).toBe("low");
    expect(confidenceLabel(1)).toBe("low");
  });

  it("weighs high fully, medium half and low a quarter toward the grade", () => {
    expect(CONFIDENCE_GRADE_WEIGHT).toEqual({
      high: 1,
      medium: 0.5,
      low: 0.25,
    });
    expect(gradeWeight({ confidence: 90 })).toBe(1);
    expect(gradeWeight({ confidence: 65 })).toBe(0.5);
    expect(gradeWeight({ confidence: 40 })).toBe(0.25);
  });
});

describe("methodForLegacyType", () => {
  it("maps every legacy type onto a detection method", () => {
    expect(methodForLegacyType("header-missing")).toBe("header-absence");
    expect(methodForLegacyType("header-present")).toBe("header-value");
    expect(methodForLegacyType("header")).toBe("header-value");
    expect(methodForLegacyType("combined")).toBe("dom-structure");
    expect(methodForLegacyType("url-check")).toBe("url-pattern");
    expect(methodForLegacyType("body-pattern")).toBe("body-pattern");
    expect(methodForLegacyType("network-probe")).toBe("network-probe");
  });

  it("passes a PageCheck method through, and treats anything unknown as a body pattern", () => {
    expect(methodForLegacyType("csp-analysis")).toBe("csp-analysis");
    expect(methodForLegacyType("something-new")).toBe("body-pattern");
  });
});

describe("historyFactor", () => {
  it("discounts a flagged check in proportion to its false-positive rate, with the rate and sites in the reason", () => {
    const f = historyFactor(90, { counts: counts(18, 12), flagged: true });
    // 90 * 0.6 = 54
    expect(f).toEqual({
      source: "history",
      effect: -36,
      reason:
        "People marked 40% of this check's findings as false positives across 30 sites.",
    });
  });

  it("never discounts below the floor", () => {
    const f = historyFactor(90, { counts: counts(0, 10), flagged: true });
    expect(90 + f!.effect).toBe(CONFIDENCE_FLOOR);
  });

  it("does not raise a base already under the floor", () => {
    const f = historyFactor(20, { counts: counts(0, 10), flagged: true });
    expect(f!.effect).toBe(0);
  });

  it("raises a check people confirmed on at least 10 sites, 90% or more of those judged", () => {
    const f = historyFactor(65, { counts: counts(10, 1), flagged: false });
    expect(f?.effect).toBe(HISTORY_TRUSTED_EFFECT);
    expect(f?.reason).toBe(
      "People confirmed this check's findings on 10 of 11 sites they judged.",
    );
  });

  it("does not raise one confirmed on 9 sites, or on 10 of 12", () => {
    expect(
      historyFactor(65, { counts: counts(9, 0), flagged: false }),
    ).toBeNull();
    expect(
      historyFactor(65, { counts: counts(10, 2), flagged: false }),
    ).toBeNull();
  });
});

describe("aiFactor", () => {
  it("adds (aiConfidence - 60) / 4 for a confirmed verdict, at most 8", () => {
    expect(aiFactor({ aiVerdict: "confirmed", aiConfidence: 80 })?.effect).toBe(
      5,
    );
    expect(aiFactor({ aiVerdict: "confirmed", aiConfidence: 97 })?.effect).toBe(
      AI_CONFIRMED_MAX,
    );
    expect(aiFactor({ aiVerdict: "confirmed", aiConfidence: 60 })?.effect).toBe(
      0,
    );
  });

  it("caps the most an AI verdict takes off at what the verifier's own cap can reach", () => {
    // The docs print AI_FP_MAX as "up to", so it has to be a number a verdict
    // can actually produce, not one only a hand-written 120 reaches.
    expect(
      aiFactor({ aiVerdict: "possible_fp", aiConfidence: AI_CONFIDENCE_MAX })
        ?.effect,
    ).toBe(-AI_FP_MAX);
    expect(AI_FP_MAX).toBe(23);
  });

  it("subtracts (aiConfidence - 50) / 2 for a possible false positive, at most the verifier can reach", () => {
    expect(
      aiFactor({ aiVerdict: "possible_fp", aiConfidence: 97 })?.effect,
    ).toBe(-23);
    expect(
      aiFactor({ aiVerdict: "possible_fp", aiConfidence: 70 })?.effect,
    ).toBe(-10);
    expect(
      aiFactor({ aiVerdict: "possible_fp", aiConfidence: 120 })?.effect,
    ).toBe(-AI_FP_MAX);
  });

  it("changes nothing when uncertain, and says nothing with no verdict", () => {
    expect(aiFactor({ aiVerdict: "uncertain", aiConfidence: 90 })?.effect).toBe(
      0,
    );
    expect(aiFactor({})).toBeNull();
  });
});

describe("recheckFactor and youFactor", () => {
  it("a re-check adds 3 and names the day", () => {
    const f = recheckFactor(new Date("2026-12-09T12:00:00Z"));
    expect(f.effect).toBe(RECHECK_EFFECT);
    expect(f.reason).toBe("A re-check on Dec 9, 2026 found it again.");
  });

  it("the person's own mark is a reason with no effect", () => {
    expect(youFactor({ suppressed: true })?.effect).toBe(0);
    expect(youFactor({})).toBeNull();
  });
});

describe("combineConfidence", () => {
  it("starts from the evidence", () => {
    const r = combineConfidence({}, { evidence });
    expect(r.confidence).toBe(95);
    expect(r.confidenceFactors).toEqual([
      { source: "evidence", effect: 95, reason: evidence.reason },
    ]);
  });

  it("combines every factor, evidence first", () => {
    const r = combineConfidence(
      { aiVerdict: "confirmed", aiConfidence: 80, suppressed: true },
      {
        evidence: { confidence: 65, reason: "A pattern." },
        history: { counts: counts(12, 0), flagged: false },
        recheckedAt: new Date("2026-12-09T12:00:00Z"),
      },
    );
    expect(r.confidenceFactors.map((f) => [f.source, f.effect])).toEqual([
      ["evidence", 65],
      ["history", 3],
      ["recheck", 3],
      ["ai", 5],
      ["you", 0],
    ]);
    expect(r.confidence).toBe(76);
    expect(r.confidenceFactors.length).toBeLessThanOrEqual(MAX_FACTORS);
  });

  it("clamps to 1..99: nothing a scanner reports is certain", () => {
    const high = combineConfidence(
      { aiVerdict: "confirmed", aiConfidence: 97 },
      {
        evidence: { confidence: 99, reason: "x" },
        recheckedAt: new Date(),
      },
    );
    expect(high.confidence).toBe(CONFIDENCE_MAX);
    const low = combineConfidence(
      { aiVerdict: "possible_fp", aiConfidence: 97 },
      { evidence: { confidence: 10, reason: "x" } },
    );
    expect(low.confidence).toBe(CONFIDENCE_MIN);
  });

  it("an AI possible_fp at 97 lowers the shown confidence by 23 and leaves the grade's unchanged", () => {
    const before = combineConfidence({}, { evidence });
    const after = combineConfidence({
      ...before,
      aiVerdict: "possible_fp",
      aiConfidence: 97,
    });
    expect(after.confidence).toBe(before.confidence - 23);
    expect(gradeConfidence(after)).toBe(gradeConfidence(before));
  });

  it("a re-check raises the shown confidence and leaves the grade's unchanged", () => {
    const before = combineConfidence(
      {},
      { evidence: { confidence: 65, reason: "x" } },
    );
    const after = combineConfidence(before, { recheckedAt: new Date() });
    expect(after.confidence).toBe(68);
    expect(gradeConfidence(after)).toBe(65);
  });

  it("keeps stored factors the inputs do not replace", () => {
    const first = combineConfidence(
      {},
      { evidence, history: { counts: counts(6, 4), flagged: true } },
    );
    const again = combineConfidence(first, { recheckedAt: new Date() });
    expect(again.confidenceFactors.map((f) => f.source)).toEqual([
      "evidence",
      "history",
      "recheck",
    ]);
    expect(again.confidence).toBe(first.confidence + RECHECK_EFFECT);
  });

  it("drops the history factor when history is switched off", () => {
    const r = combineConfidence({}, { evidence, history: null });
    expect(r.confidenceFactors.map((f) => f.source)).toEqual(["evidence"]);
  });

  it("scores a legacy finding with no factors from its stored number", () => {
    const r = combineConfidence(
      { confidence: 70 },
      { recheckedAt: new Date() },
    );
    expect(r.confidenceFactors[0]).toMatchObject({
      source: "evidence",
      effect: 70,
    });
    expect(r.confidence).toBe(73);
  });

  it("clips a long reason to 160 characters", () => {
    expect(evidenceFactor(90, "x".repeat(400)).reason).toHaveLength(
      MAX_REASON_LENGTH,
    );
  });
});

describe("gradeConfidence", () => {
  it("reads the evidence only, so feedback from other accounts never moves it", () => {
    expect(
      gradeConfidence({
        confidence: 50,
        confidenceFactors: [
          { source: "evidence", effect: 95, reason: "x" },
          { source: "history", effect: -38, reason: "x" },
          { source: "recheck", effect: 3, reason: "x" },
          { source: "ai", effect: -23, reason: "x" },
        ],
      }),
    ).toBe(95);
  });

  it("uses a legacy row's stored confidence, or 85 when it has none", () => {
    expect(gradeConfidence({ confidence: 72 })).toBe(72);
    expect(gradeConfidence({})).toBe(LEGACY_CONFIDENCE);
  });
});

describe("one table", () => {
  it("has a body-pattern default inside the inferred range", () => {
    expect(METHOD_CONFIDENCE["body-pattern"]).toBeGreaterThanOrEqual(50);
    expect(METHOD_CONFIDENCE["body-pattern"]).toBeLessThanOrEqual(79);
  });
});
