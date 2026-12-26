/**
 * Whole-site letter grade, A+ through F.
 *
 * VulnRadar had the scoring machinery but not the vocabulary. The whole-scan
 * verdict was a three-state safety rating ("safe" | "caution" | "unsafe") and
 * a 0-10 danger score, while every free peer a prospect compares this against
 * grades a whole site on one A+ to F scale: MDN HTTP Observatory,
 * SecurityHeaders.com (whose API Snyk shut down in April 2026),
 * Qualys SSL Labs, ImmuniWeb. lib/scanner/ssl-grade.ts already computes a real
 * SSL-Labs-style letter, but only for the TLS handshake.
 *
 * A README badge that says "caution" is a liability the owner removes; one
 * that says "A" is a trophy they keep, and it links back.
 * ref: AUDIT-014#comp-03
 *
 * DERIVATION. Deliberately a pure function of `getDangerScore`, not a second
 * scoring system: a grade that could disagree with the danger score and the
 * safety rating shown next to it would be worse than no grade. The danger
 * score is already anchored to the safety tier (see band() in
 * lib/scanner/safety-rating.ts), so the mapping below inherits that anchoring
 * exactly:
 *
 *   score  grade   what produces it (the golden rows in site-grade.test.ts)
 *   ─────  ─────   ────────────────────────────────────────────────────────
 *     0     A+     Nothing above informational.
 *    1-2    A      Low, informational or unclassified findings, or a few
 *                  hardening gaps.
 *    3-4    B      A high finding or one or two exploitable mediums the
 *                  scanner is sure of, or many hardening gaps, or none
 *                  of the four main security headers.
 *    5-6    C      Caution without a sure high or critical exploitable
 *                  finding: several exploitable mediums, or the
 *                  high-hardening count.
 *    7-8    D      One sure high exploitable finding (caution), or two or more
 *                  with no critical (unsafe).
 *    9-10   F      A critical exploitable finding the scanner is sure of.
 *
 * Because the danger score caps a "safe" site at 4 and floors an "unsafe" one
 * at 8, a safe site can only ever grade A+, A or B; a caution site C or D; an
 * unsafe site D or F. No separate rule enforces that, and none should: it
 * falls out of the one score both surfaces already use.
 *
 * The curve is versioned (SCORE_VERSION in lib/scanner/score-findings.ts): a
 * grade stored under an older curve is never compared with one from this
 * curve.
 */

import { getDangerScore } from "./safety-rating";
import type { Vulnerability } from "@/lib/scanner/types";

export type SiteGrade = "A+" | "A" | "B" | "C" | "D" | "F";

type GradeableFinding = Pick<
  Vulnerability,
  "aiVerdict" | "aiConfidence" | "confidenceFactors"
> & {
  id: string;
  severity: string;
  confidence?: number;
};

/** Highest danger score each grade covers, in order. */
export const GRADE_THRESHOLDS: { maxScore: number; grade: SiteGrade }[] = [
  { maxScore: 0, grade: "A+" },
  { maxScore: 2, grade: "A" },
  { maxScore: 4, grade: "B" },
  { maxScore: 6, grade: "C" },
  { maxScore: 8, grade: "D" },
  { maxScore: 10, grade: "F" },
];

export function getSiteGrade(findings: GradeableFinding[]): SiteGrade {
  const score = getDangerScore(findings);
  for (const { maxScore, grade } of GRADE_THRESHOLDS) {
    if (score <= maxScore) return grade;
  }
  return "F";
}

/**
 * One line explaining what a grade means, for a badge tooltip or the public
 * host report. Kept beside the table above so the two cannot drift.
 */
export const SITE_GRADE_SUMMARY: Record<SiteGrade, string> = {
  "A+": "No findings above informational.",
  A: "Low-severity findings or a few hardening gaps only.",
  B: "A high-severity finding the scanner is sure of, one or two exploitable medium-severity issues, or many hardening gaps.",
  C: "Several exploitable medium-severity issues, or many high hardening gaps.",
  D: "Exploitable high-severity issues found.",
  F: "A critical exploitable vulnerability the scanner is sure of.",
};

/**
 * Whether an unknown value (a `result_meta.siteGrade` read back out of the
 * database, in practice) is one of the six letters. Callers that read the
 * stored grade use this to decide between it and recomputing from findings,
 * so a hand-edited or corrupt row can never put an arbitrary string on a
 * public badge.
 */
export function isSiteGrade(value: unknown): value is SiteGrade {
  // hasOwnProperty, not `in`: `"toString" in SITE_GRADE_SUMMARY` is true
  // through the prototype chain, and this value comes from the database.
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(SITE_GRADE_SUMMARY, value)
  );
}
