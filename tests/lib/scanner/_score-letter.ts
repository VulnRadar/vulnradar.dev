/**
 * The danger score as the letter it stood for until score version 3, when it
 * was also the site grade. The score's own tests still name its bands by these
 * letters, so a change of the curve shows up as a row that moved.
 */
import { getDangerScore } from "@/lib/scanner/safety-rating";
import type { SiteGrade } from "@/lib/scanner/site-grade";

const BANDS: [number, SiteGrade][] = [
  [0, "A+"],
  [2, "A"],
  [4, "B"],
  [6, "C"],
  [8, "D"],
  [10, "F"],
];

export function scoreLetter(
  findings: Parameters<typeof getDangerScore>[0],
): SiteGrade {
  const score = getDangerScore(findings);
  return BANDS.find(([max]) => score <= max)![1];
}
