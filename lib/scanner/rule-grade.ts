/**
 * The letter grade by rules: start at F and climb one step for each grade whose
 * rules all hold (lib/scanner/grade-rules.ts). Pure, so a stored scan can be
 * graded again from its findings.
 */

import { confidenceLabel, gradeConfidence } from "./confidence";
import { CORE_HEADERS, GRADE_RULES, type ScanPart } from "./grade-rules";
import type { SiteGrade } from "./site-grade";
import type { Vulnerability } from "./types";

export interface RuleGrade {
  /** Null when a part that did not run could have changed the letter. */
  grade: SiteGrade | null;
  /** The rules that do not hold, in the order of the climb. */
  broken: string[];
  /** The rules that could not be checked. */
  unchecked: string[];
}

type GradedFinding = Pick<
  Vulnerability,
  "id" | "evidence" | "confidence" | "confidenceFactors" | "alsoReportedBy"
>;

/** What an entry of `incomplete` leaves untested, when it is not a part's own name. */
const PARTS_LOST: Readonly<Record<string, readonly ScanPart[]>> = {
  "page-checks": ["page"],
  "page-unreachable": ["page", "live-fetch"],
  "bot-challenge": ["page", "live-fetch"],
};

const STEPS = ["D", "C", "B", "A", "A+"] as const;

/** Checks that report more than their rule asks, and the evidence that counts. */
const COUNTS_ONLY: ReadonlyMap<string, RegExp> = new Map([
  // A bad preload token costs no grade.
  ["hsts-no-preload", /is under one year/],
  // A file that changes at one address cannot be pinned.
  ["page-script-missing-sri", /\bpinned library script/],
  ["page-stylesheet-missing-sri", /\bpinned library stylesheet/],
]);

function countsFor(checkId: string, finding: GradedFinding): boolean {
  return COUNTS_ONLY.get(checkId)?.test(finding.evidence ?? "") ?? true;
}

export function gradeByRules(
  findings: readonly GradedFinding[],
  scan: { incomplete?: readonly string[]; scanners?: readonly string[] } = {},
): RuleGrade {
  const found = new Set<string>();
  for (const f of findings) {
    if (confidenceLabel(gradeConfidence(f)) !== "high") continue;
    // A finding stored long ago may carry no id.
    const id = f.id ?? "";
    const sep = id.lastIndexOf("--");
    const own = sep === -1 ? id : id.slice(0, sep);
    // A merged finding speaks for every check that agreed with it.
    for (const check of [own, ...(f.alsoReportedBy ?? [])])
      if (countsFor(check, f)) found.add(check);
  }
  const missingHeaders = Object.values(CORE_HEADERS).filter((ids) =>
    ids.some((id) => found.has(id)),
  ).length;

  const broken = GRADE_RULES.filter((rule) =>
    rule.id === "B3"
      ? missingHeaders > 1
      : rule.id === "A1"
        ? missingHeaders > 0
        : rule.checks.some((id) => found.has(id)),
  );
  const lost = new Set<string>(
    (scan.incomplete ?? []).flatMap((entry) => PARTS_LOST[entry] ?? [entry]),
  );
  const unchecked = GRADE_RULES.filter(
    (rule) => scan.scanners?.length || rule.needs.some((p) => lost.has(p)),
  );

  let grade: SiteGrade | null = scan.scanners?.length ? null : "F";
  for (const step of STEPS) {
    // A broken rule ends the climb, whatever was not tested at or above it.
    if (!grade || broken.some((rule) => rule.opens === step)) break;
    grade = unchecked.some((rule) => rule.opens === step) ? null : step;
  }
  return {
    grade,
    broken: broken.map((rule) => rule.id),
    unchecked: unchecked.map((rule) => rule.id),
  };
}
