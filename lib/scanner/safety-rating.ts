import {
  CONFIG_SAFETY_UNSAFE_CRITICAL_EXPLOIT_WEIGHT,
  CONFIG_SAFETY_UNSAFE_HIGH_EXPLOIT_WEIGHT,
  CONFIG_SAFETY_CAUTION_MEDIUM_EXPLOIT_WEIGHT,
  CONFIG_SAFETY_CAUTION_HIGH_HARDENING_WEIGHT,
} from "@/lib/config/config-values";
import { SEVERITY_LEVELS } from "@/lib/config/client-constants";
import { tierOf, type FindingTier } from "./finding-tier";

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
    const tier = tierOf(f);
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
// 0  = nothing found
// 1–2 = info/low findings only
// 3–4 = hardening gaps (missing best-practice headers)
// 5–6 = significant hardening gaps or one exploitable medium
// 7–8 = exploitable high-severity issues
// 9–10 = critical exploitable vulnerabilities
// ════════════════════════════════════════════════════════════════════════════

const SEVERITY_WEIGHTS: Record<string, number> = {
  critical: 4,
  high: 2,
  medium: 1,
  low: 0.3,
  info: 0.05,
};

// Exploitable: full weight. Hardening: 15%. Informational and the rest: 5%.
const TIER_MULTIPLIER: Record<FindingTier, number> = {
  exploitable: 1.5,
  hardening: 0.15,
  informational: 0.05,
  other: 0.05,
};

export function getDangerScore(findings: Finding[]): number {
  if (findings.length === 0) return 0;

  // Anchor the score and its ceiling to the safety tier so a "Safe to Visit"
  // site can never show 10/10 risk just because it has many hardening gaps.
  const rating = getSafetyRating(findings);
  const tierBase: Record<SafetyRating, number> = {
    safe: 0,
    caution: 5,
    unsafe: 8,
  };
  const tierCap: Record<SafetyRating, number> = {
    safe: 4,
    caution: 7,
    unsafe: 10,
  };

  let score = tierBase[rating];

  for (const f of findings) {
    const sev = f.severity.toLowerCase();
    const baseWeight = SEVERITY_WEIGHTS[sev] ?? 0.1;

    score += baseWeight * TIER_MULTIPLIER[tierOf(f)];
  }

  return Math.min(tierCap[rating], Math.round(score));
}

// ════════════════════════════════════════════════════════════════════════════
// ENGINE CONFIDENCE  (0–100 %)
//
// Reflects how certain we are that the findings are accurate.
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
    const confidence = f.confidence ?? 85;
    const w = sevWeight[f.severity.toLowerCase()] ?? 1;
    weightedSum += confidence * w;
    totalWeight += w;
  }

  const avgConfidence = totalWeight > 0 ? weightedSum / totalWeight : base;

  // Overall confidence = blend of base scan completeness and finding accuracy
  const blended = base * 0.3 + avgConfidence * 0.7;

  return Math.round(Math.max(50, Math.min(100, blended)));
}
