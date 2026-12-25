import {
  CONFIG_SAFETY_UNSAFE_CRITICAL_EXPLOIT_WEIGHT,
  CONFIG_SAFETY_UNSAFE_HIGH_EXPLOIT_WEIGHT,
  CONFIG_SAFETY_CAUTION_MEDIUM_EXPLOIT_WEIGHT,
  CONFIG_SAFETY_CAUTION_HIGH_HARDENING_WEIGHT,
} from "@/lib/config/config-values";
import { SEVERITY_LEVELS } from "@/lib/config/client-constants";
import { extractCheckId } from "./check-id";
import { tierOf, type FindingTier } from "./finding-tier";
import {
  CONFIDENCE_GRADE_WEIGHT,
  confidenceLabel,
  gradeConfidence,
  type ConfidenceLabel,
} from "./confidence";
import type { ConfidenceFactor } from "./types";

// ════════════════════════════════════════════════════════════════════════════
// SMART SAFETY RATING ENGINE
//
// Philosophy: A site is "unsafe" only when there is EVIDENCE of actively
// exploitable vulnerabilities. Missing best-practice headers (CSP, HSTS, etc.)
// are hardening *recommendations*. They don't mean a site is dangerous to
// visit. Sites like Discord, Reddit, GitHub are safe even if they're missing
// a few headers.
//
// Three tiers of findings:
//   1. EXPLOITABLE  – Proves the site can be actively attacked right now
//   2. HARDENING     – Missing security headers or best practices (defensive)
//   3. INFORMATIONAL – Expected behavior, framework-specific, or trivial
// ════════════════════════════════════════════════════════════════════════════

export type SafetyRating = "safe" | "caution" | "unsafe";

// AI verdicts (aiVerdict, aiConfidence) are deliberately not read here. They
// used to discount a finding the verifier called a likely false positive, and
// the verifier reads text the scanned site wrote, so a page could talk it
// into "possible_fp" and launder its own "Safe to visit" badge, its public
// listing and its host report. Owner decision T2: whatever suppresses,
// discounts or scores reads a person's verdict only. The AI's verdict stays on
// the finding as a suggestion.
interface Finding {
  /** The finding id (`<checkId>--<hash>`): the tier is read from its check id, never from the title. */
  id: string;
  severity: string;
  confidence?: number;
  confidenceFactors?: ConfidenceFactor[];
}

// How sure the grade is of a finding (owner decision C3). A high-confidence
// finding counts in full, a medium one half and a low one a quarter, and the
// verdict below trusts only high: an exploitable finding the scanner is only
// fairly sure of counts there as hardening, and a low one not at all. So
// "unsafe" needs a critical the scanner proved or observed, and a regex that
// merely looks like an injection cannot make a site unsafe on its own. The
// AI verdict and a re-check never move gradeConfidence (owner decision T2).
function labelOf(finding: Finding): ConfidenceLabel {
  return confidenceLabel(gradeConfidence(finding));
}

/** The bucket a finding counts in for the verdict, or null when it does not count. */
function verdictTier(finding: Finding): FindingTier | null {
  const label = labelOf(finding);
  if (label === "low") return null;
  const tier = tierOf(finding);
  return label === "medium" && tier === "exploitable" ? "hardening" : tier;
}

/** The thresholds getSafetyRating compares against, for /docs/results to print. */
export const SAFETY_THRESHOLDS = {
  unsafeCriticalExploitWeight: CONFIG_SAFETY_UNSAFE_CRITICAL_EXPLOIT_WEIGHT,
  unsafeHighExploitWeight: CONFIG_SAFETY_UNSAFE_HIGH_EXPLOIT_WEIGHT,
  cautionMediumExploitWeight: CONFIG_SAFETY_CAUTION_MEDIUM_EXPLOIT_WEIGHT,
  cautionHighHardeningWeight: CONFIG_SAFETY_CAUTION_HIGH_HARDENING_WEIGHT,
} as const;

export function getSafetyRating(findings: Finding[]): SafetyRating {
  const exploitable: Finding[] = [];
  const hardening: Finding[] = [];

  for (const f of findings) {
    if (f.severity === SEVERITY_LEVELS.INFO) continue;
    const tier = verdictTier(f);
    if (tier === "exploitable") exploitable.push(f);
    else if (tier === "hardening") hardening.push(f);
  }

  const count = (arr: Finding[], severity: string): number =>
    arr.filter((f) => f.severity === severity).length;

  // ANY critical exploitable = UNSAFE.
  //
  // The four comparison thresholds below are the operator-facing bar of the
  // whole engine and used to be bare literals here (AUDIT-014#magic-07). They
  // now live in lib/config/config-values.ts, which is the documented
  // self-hoster edit point; see the NEVER_CONFIGURABLE entries in
  // lib/config/registry.ts for why they are build-tier rather than
  // admin-editable.
  const criticalExploits = count(exploitable, SEVERITY_LEVELS.CRITICAL);
  if (criticalExploits >= CONFIG_SAFETY_UNSAFE_CRITICAL_EXPLOIT_WEIGHT)
    return "unsafe";

  // Multiple HIGH exploitable (2+) = UNSAFE
  const highExploits = count(exploitable, SEVERITY_LEVELS.HIGH);
  if (highExploits >= CONFIG_SAFETY_UNSAFE_HIGH_EXPLOIT_WEIGHT) return "unsafe";

  // A critical exploitable finding under a raised "unsafe" bar still never
  // drops straight to safe.
  if (criticalExploits > 0) return "caution";

  // Single HIGH exploitable = CAUTION
  if (highExploits >= 1) return "caution";

  // Medium exploitable (3+) = CAUTION
  const mediumExploits = count(exploitable, SEVERITY_LEVELS.MEDIUM);
  if (mediumExploits >= CONFIG_SAFETY_CAUTION_MEDIUM_EXPLOIT_WEIGHT)
    return "caution";

  // Many high hardening issues = CAUTION at most. This is the threshold to
  // raise on a fleet where a few missing headers are normal.
  const highHardening =
    count(hardening, SEVERITY_LEVELS.HIGH) +
    count(hardening, SEVERITY_LEVELS.CRITICAL);
  if (highHardening >= CONFIG_SAFETY_CAUTION_HIGH_HARDENING_WEIGHT)
    return "caution";

  return "safe";
}

// ════════════════════════════════════════════════════════════════════════════
// DANGER SCORE  (0–10)
//
// The verdict above picks the band; the findings pick the place inside it.
// lib/scanner/site-grade.ts reads the letter straight off this number, so each
// band below is a grade's golden row:
//
//   0      A+  nothing above informational
//   1-2    A   low, informational or unclassified findings, or a few hardening
//              gaps (their weight rounds to 1 or 2)
//   3-4    B   one or two exploitable mediums the scanner is sure of, or any
//              sure high finding (a floor of 3 each), or more hardening
//              gaps (weight 3 or 4), or all four main security headers missing
//   5-6    C   caution without a sure high or critical exploitable finding:
//              three or more exploitable mediums, or the high-hardening count
//   7      D   caution with one
//   8      D   unsafe without a sure critical exploitable finding (two highs)
//   9-10   F   unsafe with one
//
// The old curve added the band's base to the summed weights and then capped,
// so every caution site scored 7 and every unsafe one 10, C needed exactly
// five high hardening gaps, and A+ meant "rounds to 0" rather than "nothing
// found": a low finding graded A+ under "No issues found."
// ════════════════════════════════════════════════════════════════════════════

const SEVERITY_WEIGHTS: Record<string, number> = {
  critical: 4,
  high: 2,
  medium: 1,
  low: 0.3,
};

// Exploitable: one and a half times its severity. Hardening: 0.6, so four
// medium gaps still round to 2 (A) and a fifth makes it B. Informational and the rest: 5%, never past A.
const TIER_MULTIPLIER: Record<FindingTier, number> = {
  exploitable: 1.5,
  hardening: 0.6,
  informational: 0.05,
  other: 0.05,
};

/**
 * The four headers every site is expected to send. Missing one or two is a
 * gap; missing all of them is a B (owner decision, 2026-12-24).
 */
const MAIN_HEADERS_MISSING = [
  "csp-missing",
  "hsts-missing",
  "clickjack-missing",
  "xcto-missing",
];

/** The floor and ceiling of each band, and what moves a site between them. */
function band(
  rating: SafetyRating,
  sure: { medium: boolean; high: boolean; critical: boolean },
  mediumOrWorse: boolean,
  keepsOffA: boolean,
): [floor: number, cap: number] {
  if (rating === "unsafe") return sure.critical ? [9, 10] : [8, 8];
  if (rating === "caution") return sure.high || sure.critical ? [7, 7] : [5, 6];
  // A high finding of any kind that the scanner is sure of keeps the grade off
  // A (owner decision, 2026-12-24): "A" above a list that opens with a High read
  // as a mistake. One it is not sure of cannot move a grade by itself (C3).
  // Missing all of MAIN_HEADERS_MISSING does the same.
  return [sure.medium || keepsOffA ? 3 : 1, mediumOrWorse || keepsOffA ? 4 : 2];
}

export function getDangerScore(findings: Finding[]): number {
  const counted = findings.filter((f) => f.severity !== SEVERITY_LEVELS.INFO);
  if (counted.length === 0) return 0;

  // A sure exploitable finding of each severity, and whether anything of
  // medium severity or worse is an exploitable or hardening finding at all.
  const sure = { medium: false, high: false, critical: false };
  let mediumOrWorse = false;
  let sureHigh = false;
  const sureGaps = new Set<string>();
  let weight = 0;
  for (const f of counted) {
    const severity = f.severity.toLowerCase();
    const tier = tierOf(f);
    const label = labelOf(f);
    weight +=
      (SEVERITY_WEIGHTS[severity] ?? 0.1) *
      TIER_MULTIPLIER[tier] *
      CONFIDENCE_GRADE_WEIGHT[label];
    const high =
      severity === SEVERITY_LEVELS.HIGH ||
      severity === SEVERITY_LEVELS.CRITICAL;
    const serious = high || severity === SEVERITY_LEVELS.MEDIUM;
    if (high && label === "high") sureHigh = true;
    if (serious && label === "high")
      sureGaps.add(extractCheckId(String(f.id ?? "")));
    if (serious && (tier === "exploitable" || tier === "hardening")) {
      mediumOrWorse = true;
    }
    if (serious && tier === "exploitable" && label === "high") {
      sure[severity as keyof typeof sure] = true;
    }
  }

  const [floor, cap] = band(
    getSafetyRating(findings),
    sure,
    mediumOrWorse,
    sureHigh || MAIN_HEADERS_MISSING.every((id) => sureGaps.has(id)),
  );
  return Math.min(cap, Math.max(floor, Math.round(weight)));
}

// ════════════════════════════════════════════════════════════════════════════
// ENGINE CONFIDENCE  (0–100 %)
//
// Reflects how certain we are that the findings are accurate: the average of
// the confidence the grade reads, not of the score a finding shows.
//
//  - Header-missing/present checks: 97% (binary presence).
//  - Header value / combined checks: 85-93%.
//  - Body-pattern checks: 60-70% (regex on HTML body; higher FP rate).
//  - DNS async checks: 90% (network is usually stable, record absence is definitive).
//  - TLS cert checks: 94% (cert data is authoritative).
//  - If async checks timed out some findings may be missing: -3%.
//
// When there are no findings, confidence is high (97%) — we are confident
// the site is clean based on all checks we ran.
// ════════════════════════════════════════════════════════════════════════════

export function getEngineConfidence(
  findings: Finding[],
  asyncTimedOut = false,
): number {
  const base = asyncTimedOut ? 94 : 97;

  if (findings.length === 0) return base;

  // Severity weights for averaging (more weight on serious findings)
  const sevWeight: Record<string, number> = {
    critical: 4,
    high: 3,
    medium: 2,
    low: 1,
    info: 0.5,
  };

  let totalWeight = 0;
  let weightedSum = 0;
  for (const f of findings) {
    const confidence = gradeConfidence(f);
    const w = sevWeight[f.severity.toLowerCase()] ?? 1;
    weightedSum += confidence * w;
    totalWeight += w;
  }

  const avgConfidence = totalWeight > 0 ? weightedSum / totalWeight : base;

  // Overall confidence = blend of base scan completeness and finding accuracy
  const blended = base * 0.3 + avgConfidence * 0.7;

  return Math.round(Math.max(50, Math.min(100, blended)));
}
