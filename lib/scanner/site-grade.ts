/**
 * Whole-site letter grade, A+ through F, for the badge, the report and every
 * list. Decided by rules (lib/scanner/rule-grade.ts), so anyone can see which
 * rule holds a grade back. Until score version 3 it was read off the danger
 * score, which is still shown beside it and measures something else: how much
 * is wrong, where the grade says which ground rules hold.
 *
 * Grades are stored with the version of the curve (SCORE_VERSION in
 * lib/scanner/score-findings.ts): a grade stored under an older curve is never
 * compared with one from this curve.
 */

import { gradeByRules } from "./rule-grade";
import type { Vulnerability } from "@/lib/scanner/types";

export type SiteGrade = "A+" | "A" | "B" | "C" | "D" | "F";

/**
 * The grade of findings that were stored without one. Null when `scan` says a
 * part some rule needs did not run.
 */
export function getSiteGrade(
  findings: Pick<
    Vulnerability,
    "id" | "evidence" | "confidence" | "confidenceFactors" | "alsoReportedBy"
  >[],
  scan?: { incomplete?: readonly string[]; scanners?: readonly string[] },
): SiteGrade | null {
  return gradeByRules(findings, scan).grade;
}

/** SQL for a scan that finished without a grade, which is not "no grade stored". */
export const NOT_GRADED_SQL = `COALESCE(jsonb_typeof(result_meta->'siteGrade') = 'null', FALSE)`;

/**
 * One line explaining what a grade means, for a badge tooltip or the public
 * host report. Kept beside the table above so the two cannot drift.
 */
export const SITE_GRADE_SUMMARY: Record<SiteGrade, string> = {
  "A+": "Every rule holds.",
  A: "All four main security headers are there, and the content policy really limits scripts.",
  B: "HTTPS everywhere, protected sign-in cookies, and at most one main security header missing.",
  C: "No open data, but the basics are not all there: HTTPS redirect, modern TLS, headers or cookies.",
  D: "No way in was proven, but data is open, the name can be taken over or visitors can be sent elsewhere.",
  F: "A private file, a secret or a proven way in is open to anyone, or HTTPS does not work.",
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
