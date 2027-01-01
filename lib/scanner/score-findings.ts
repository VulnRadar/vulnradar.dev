/**
 * Everything a scan reports about its findings as a whole: the severity
 * breakdown, the count, the danger score, the letter grade, the safety rating
 * and the engine confidence, computed from the findings the owner has not
 * ruled out.
 *
 * Each of these used to be computed in two places that disagreed. The scan
 * executor counted every finding, so a critical the owner had marked a false
 * positive on Monday was back in the headline, the grade and the scheduled
 * email after Tuesday's rescan, and triage looked like it had done nothing.
 * The recompute after a verdict excluded it, but only rewrote the summary and
 * the danger score, so the grade on the card and the badge stayed at F while
 * the score next to it improved. One function now produces the whole set, and
 * both paths call it with the same suppressed ids.
 *
 * What is excluded: findings whose id the owner marked false positive
 * (a person's verdict only, see lib/scanner/feedback-source.ts). What is not:
 * remediation statuses, including accepted_risk and wont_fix. Those say "this
 * is real and I have decided to live with it", and the grade is a description
 * of the site that a share link and an embedded badge show to other people,
 * so a risk the owner accepted still counts against it. The regression alert
 * leaves them out of its email for a different reason: it is about not mailing
 * someone hourly about a decision they already made, which is a question of
 * notification, not of what the site looks like.
 *
 * The findings themselves are never removed from the scan row. A suppressed
 * finding keeps its place in the list with its "False positive" mark; only
 * what it counts towards changes.
 */
import {
  getDangerScore,
  getEngineConfidence,
  getSafetyRating,
  type SafetyRating,
} from "./safety-rating";
import { GRADE_RULES_VERSION } from "./grade-rules";
import { gradeByRules, type RuleGrade } from "./rule-grade";
import type { SiteGrade } from "./site-grade";
import { summarizeFindings, type FindingsSummary } from "./severity-summary";
import type { Vulnerability } from "./types";

export interface FindingsScore {
  /** The findings that count: everything not in the suppressed set. */
  activeFindings: Vulnerability[];
  summary: FindingsSummary;
  /** The value of scan_history.findings_count, which the list views read. */
  findingsCount: number;
  dangerScore: number;
  /** Null when a part of the scan that a grade rule needs did not run. */
  siteGrade: SiteGrade | null;
  /** The rules behind the grade: which are broken and which were not checked. */
  gradeRules: Pick<RuleGrade, "broken" | "unchecked">;
  safetyRating: SafetyRating;
  engineConfidence: number;
}

export interface ScoreFindingsOptions {
  /**
   * The parts of the scan that did not finish (result_meta.incomplete). Any
   * entry lowers the engine confidence, and one a grade rule needs leaves the
   * scan without a grade.
   */
  incomplete?: readonly string[];
  /** The chosen categories, when the scan did not run all (result_meta.scanners). */
  scanners?: readonly string[];
}

export function scoreFindings(
  findings: Vulnerability[],
  suppressedIds: ReadonlySet<string>,
  options: ScoreFindingsOptions = {},
): FindingsScore {
  const activeFindings =
    suppressedIds.size === 0
      ? findings
      : findings.filter((f) => !suppressedIds.has(f.id));
  const { grade, broken, unchecked } = gradeByRules(activeFindings, options);
  return {
    activeFindings,
    summary: summarizeFindings(activeFindings),
    findingsCount: activeFindings.length,
    dangerScore: getDangerScore(activeFindings),
    siteGrade: grade,
    gradeRules: { broken, unchecked },
    safetyRating: getSafetyRating(activeFindings),
    engineConfidence: getEngineConfidence(
      activeFindings,
      (options.incomplete?.length ?? 0) > 0,
    ),
  };
}

/**
 * Which grade curve produced a stored danger score and grade. Version 2 is the
 * curve that uses the whole A+ to F range (lib/scanner/safety-rating.ts), and
 * version 3 is that curve with no grade above B while a sure high finding is open.
 * Version 4 decides the letter by rules (lib/scanner/grade-rules.ts) and keeps
 * the danger score of version 3 (DANGER_SCORE_SINCE). A scan with no version was
 * graded by the one before them. A percentile compares only danger scores of the
 * same curve, so a change of curve never reads as a change of site. Old rows are not rewritten: a scan
 * moves to the current curve on its next scan or its next recompute.
 */
export const SCORE_VERSION = 4;

/** The first version whose danger score is on the current scale. */
export const DANGER_SCORE_SINCE = 3;

/**
 * The result_meta keys a score owns. Spread into a scan's result_meta at
 * finalise, and merged over it by the recompute, so the two write the same
 * keys under the same names.
 */
export function scoreMeta(score: FindingsScore): {
  dangerScore: number;
  siteGrade: SiteGrade | null;
  gradeRules: { version: string; broken: string[]; unchecked: string[] };
  safetyRating: SafetyRating;
  engineConfidence: number;
  scoreVersion: typeof SCORE_VERSION;
} {
  return {
    dangerScore: score.dangerScore,
    siteGrade: score.siteGrade,
    gradeRules: { version: GRADE_RULES_VERSION, ...score.gradeRules },
    safetyRating: score.safetyRating,
    engineConfidence: score.engineConfidence,
    scoreVersion: SCORE_VERSION,
  };
}

/**
 * scoreMeta for a row being recomputed. A crawl's page row has no risk score
 * and no site grade, because the host's checks are on the crawl's own result
 * (lib/scanner/execute-crawl-scan.ts), and a verdict or a type change must not
 * give it one.
 */
export function rescoreMeta(
  score: FindingsScore,
  storedMeta: unknown,
): Partial<ReturnType<typeof scoreMeta>> {
  const meta = scoreMeta(score);
  return (storedMeta as { crawlPage?: unknown } | null)?.crawlPage
    ? { engineConfidence: meta.engineConfidence }
    : meta;
}

/**
 * Whether a stored result_meta says the scan did not finish everything, for a
 * recompute that has only the row to go on. execute-scan lists every planned
 * branch in `incomplete` when the async phase times out, so the list alone is
 * the same signal it used.
 */
export function resultMetaIsIncomplete(meta: unknown): boolean {
  return scoreOptionsOf(meta).incomplete.length > 0;
}

/** What scoreFindings needs to know about a scan, read from its stored row. */
export function scoreOptionsOf(meta: unknown): {
  incomplete: string[];
  scanners: string[];
} {
  const { incomplete, scanners } = (meta ?? {}) as Record<string, unknown>;
  const names = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  return { incomplete: names(incomplete), scanners: names(scanners) };
}
