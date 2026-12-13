/**
 * One confidence score per finding, with its reasons.
 *
 * A finding's confidence starts from its evidence (lib/scanner/evidence-class.ts)
 * and is moved by what is known about it since: how people have judged its
 * check across sites (history), whether a re-check saw it again (recheck), and
 * the AI verifier's verdict (ai). Each step is a factor with a plain-word
 * reason, so the number on a finding can always say why it is that number.
 *
 * The grade does not read the shown number. Owner decision T2: whatever scores
 * reads a person's verdict only, and the scanned site writes the page the
 * verifier reads and answers the re-check, so either could launder its own
 * grade. History is left out for the same reason: a few accounts marking a
 * check as noise would lift every site's grade, theirs included.
 * gradeConfidence recomputes from the evidence factor alone.
 *
 * Client-safe: the UI, the reports and the AI prompt read the labels and their
 * thresholds from here, so nobody types 80 or 60 again.
 */

import type { DetectionMethod } from "./check-types";
import type { CheckAccuracyCounts } from "./check-accuracy";
import type { ConfidenceFactor, Vulnerability } from "./types";
import { pluralize } from "@/lib/ui/plural";
import { formatDate } from "@/lib/ui/format-date";

/**
 * The lowest the history discount takes a finding's evidence score. At a 98%
 * false-positive rate the plain product was 2, next to a finding the scanner
 * still reported at full severity. A finding that started lower stays there.
 */
export const CONFIDENCE_FLOOR = 30;

/**
 * The detection method a legacy registry `type` stands for, so a body-pattern
 * match means the same number whichever kind of check found it. "combined"
 * checks read the parsed response, headers and markup together.
 */
const LEGACY_TYPE_METHOD: Readonly<Record<string, DetectionMethod>> = {
  "header-missing": "header-absence",
  "header-present": "header-value",
  header: "header-value",
  "header-value": "header-value",
  "network-probe": "network-probe",
  combined: "dom-structure",
  "url-check": "url-pattern",
  "body-pattern": "body-pattern",
};

const METHODS = new Set<string>([
  "header-absence",
  "header-value",
  "cookie-attribute",
  "csp-analysis",
  "dom-structure",
  "script-analysis",
  "url-pattern",
  "body-pattern",
  "network-probe",
  "dns-record",
  "tls-handshake",
]);

/** A registry type, or a PageCheck method carried as one, as a detection method. */
export function methodForLegacyType(type: string): DetectionMethod {
  if (METHODS.has(type)) return type as DetectionMethod;
  return LEGACY_TYPE_METHOD[type] ?? "body-pattern";
}

/** Nothing a scanner reports is certain, and nothing it reports is nothing. */
export const CONFIDENCE_MIN = 1;
export const CONFIDENCE_MAX = 99;

export const MAX_FACTORS = 6;
export const MAX_REASON_LENGTH = 160;

/** Confirmed hosts a check needs before people's agreement raises it. */
export const HISTORY_TRUSTED_MIN_CONFIRMED_HOSTS = 10;
/** The share of judged hosts that must be confirmed for that raise, in percent. */
export const HISTORY_TRUSTED_MIN_CONFIRMED_PERCENT = 90;
export const HISTORY_TRUSTED_EFFECT = 3;

/** What a re-check that saw the finding again adds. */
export const RECHECK_EFFECT = 3;

/** AI confirmed: adds (aiConfidence - 60) / 4, at most 8. */
export const AI_CONFIRMED_FROM = 60;
export const AI_CONFIRMED_DIVISOR = 4;
export const AI_CONFIRMED_MAX = 8;
/** The most sure the verifier is allowed to say it is (lib/ai/verify-findings.ts). */
export const AI_CONFIDENCE_MAX = 97;
/**
 * AI possible false positive: subtracts (aiConfidence - 50) / 2. The verifier
 * caps its own confidence at AI_CONFIDENCE_MAX, so 23 is the most it can take
 * off, and the clamp in aiFactor is that same number.
 */
export const AI_FP_FROM = 50;
export const AI_FP_DIVISOR = 2;
export const AI_FP_MAX = Math.floor(
  (AI_CONFIDENCE_MAX - AI_FP_FROM) / AI_FP_DIVISOR,
);

/** The confidence a stored finding with neither factors nor a number counts at. */
export const LEGACY_CONFIDENCE = 85;

export type ConfidenceLabel = "high" | "medium" | "low";

/** The lowest confidence each label starts at. */
export const CONFIDENCE_THRESHOLDS = { high: 80, medium: 60 } as const;

/**
 * How much a finding of each label counts toward the grade. A low one counts a
 * quarter and never decides the verdict on its own.
 */
export const CONFIDENCE_GRADE_WEIGHT: Readonly<
  Record<ConfidenceLabel, number>
> = { high: 1, medium: 0.5, low: 0.25 };

export function confidenceLabel(confidence: number): ConfidenceLabel {
  if (confidence >= CONFIDENCE_THRESHOLDS.high) return "high";
  if (confidence >= CONFIDENCE_THRESHOLDS.medium) return "medium";
  return "low";
}

const clamp = (n: number): number =>
  Math.min(CONFIDENCE_MAX, Math.max(CONFIDENCE_MIN, Math.round(n)));

const clip = (text: string): string =>
  text.length <= MAX_REASON_LENGTH
    ? text
    : `${text.slice(0, MAX_REASON_LENGTH - 3).trimEnd()}...`;

const factor = (
  source: ConfidenceFactor["source"],
  effect: number,
  reason: string,
): ConfidenceFactor => ({ source, effect, reason: clip(reason) });

export function evidenceFactor(
  confidence: number,
  reason: string,
): ConfidenceFactor {
  return factor("evidence", clamp(confidence), reason);
}

/** What people's verdicts on a check, counted in hosts, say about it. */
export interface HistoryInput {
  counts: CheckAccuracyCounts;
  /** isFlaggedNoisy for these counts under the current settings. */
  flagged: boolean;
}

/**
 * The noisy-check discount (same rule and floor as before this file), or a
 * small raise for a check people keep confirming. Null when history says
 * nothing about this check.
 */
export function historyFactor(
  base: number,
  { counts, flagged }: HistoryInput,
): ConfidenceFactor | null {
  if (flagged) {
    const discounted = Math.max(
      Math.min(base, CONFIDENCE_FLOOR),
      Math.round(base * (1 - counts.falsePositiveRate / 100)),
    );
    return factor(
      "history",
      discounted - base,
      `People marked ${Math.round(counts.falsePositiveRate)}% of this check's findings as false positives across ${pluralize(counts.total, "site")}.`,
    );
  }
  if (
    counts.confirmed >= HISTORY_TRUSTED_MIN_CONFIRMED_HOSTS &&
    counts.total > 0 &&
    (counts.confirmed / counts.total) * 100 >=
      HISTORY_TRUSTED_MIN_CONFIRMED_PERCENT
  ) {
    return factor(
      "history",
      HISTORY_TRUSTED_EFFECT,
      `People confirmed this check's findings on ${counts.confirmed} of ${pluralize(counts.total, "site")} they judged.`,
    );
  }
  return null;
}

export function recheckFactor(checkedAt: Date): ConfidenceFactor {
  return factor(
    "recheck",
    RECHECK_EFFECT,
    `A re-check on ${formatDate(checkedAt)} found it again.`,
  );
}

/** The AI verifier's verdict as a factor, or null when it has not given one. */
export function aiFactor(
  finding: Pick<Vulnerability, "aiVerdict" | "aiConfidence">,
): ConfidenceFactor | null {
  const { aiVerdict, aiConfidence } = finding;
  if (!aiVerdict) return null;
  const sure = aiConfidence === undefined ? "" : ` (${aiConfidence}% sure)`;
  if (aiVerdict === "confirmed") {
    const effect =
      aiConfidence === undefined
        ? 0
        : Math.max(
            0,
            Math.min(
              AI_CONFIRMED_MAX,
              Math.floor(
                (aiConfidence - AI_CONFIRMED_FROM) / AI_CONFIRMED_DIVISOR,
              ),
            ),
          );
    return factor("ai", effect, `The AI verifier confirmed it${sure}.`);
  }
  if (aiVerdict === "possible_fp") {
    const effect =
      aiConfidence === undefined
        ? 0
        : Math.max(
            0,
            Math.min(
              AI_FP_MAX,
              Math.floor((aiConfidence - AI_FP_FROM) / AI_FP_DIVISOR),
            ),
          );
    return factor(
      "ai",
      -effect,
      `The AI verifier thinks it may be a false positive${sure}.`,
    );
  }
  return factor("ai", 0, "The AI verifier could not decide either way.");
}

/** The person's own false-positive mark: a reason, with no effect on the number. */
export function youFactor(
  finding: Pick<Vulnerability, "suppressed">,
): ConfidenceFactor | null {
  return finding.suppressed
    ? factor(
        "you",
        0,
        "You marked this a false positive, so it no longer counts toward the score.",
      )
    : null;
}

export interface ConfidenceInputs {
  /** The evidence base. Absent: the finding's stored evidence factor, or its stored number. */
  evidence?: { confidence: number; reason: string };
  /**
   * People's history for the check. Absent: keep the stored history factor.
   * Null: no history factor (adaptive confidence off, or nothing known).
   */
  history?: HistoryInput | null;
  /** When a re-check saw the finding again. Absent: keep the stored recheck factor. */
  recheckedAt?: Date;
}

const stored = (
  finding: Pick<Vulnerability, "confidenceFactors">,
  source: ConfidenceFactor["source"],
): ConfidenceFactor | undefined =>
  finding.confidenceFactors?.find((f) => f.source === source);

/**
 * The finding's confidence and its reasons. Safe to call again on a finding
 * that already has factors: what the inputs do not replace is kept, and the
 * AI and the person's own mark are always read fresh from the finding.
 */
export function combineConfidence(
  finding: Pick<
    Vulnerability,
    | "confidence"
    | "confidenceFactors"
    | "aiVerdict"
    | "aiConfidence"
    | "suppressed"
  >,
  inputs: ConfidenceInputs = {},
): { confidence: number; confidenceFactors: ConfidenceFactor[] } {
  const evidence = inputs.evidence
    ? evidenceFactor(inputs.evidence.confidence, inputs.evidence.reason)
    : (stored(finding, "evidence") ??
      evidenceFactor(
        finding.confidence ?? LEGACY_CONFIDENCE,
        "Scored before findings carried their reasons.",
      ));

  const history =
    inputs.history === undefined
      ? stored(finding, "history")
      : inputs.history
        ? historyFactor(evidence.effect, inputs.history)
        : null;

  const recheck = inputs.recheckedAt
    ? recheckFactor(inputs.recheckedAt)
    : stored(finding, "recheck");

  const factors = [
    evidence,
    history,
    recheck,
    aiFactor(finding),
    youFactor(finding),
  ].filter((f): f is ConfidenceFactor => !!f);

  return {
    confidence: clamp(factors.reduce((sum, f) => sum + f.effect, 0)),
    confidenceFactors: factors.slice(0, MAX_FACTORS),
  };
}

/**
 * The confidence the grade weighs a finding at: the evidence alone, never
 * history, the AI or a re-check, since other accounts or the scanned site
 * write those. A stored finding from before factors uses its
 * stored number, or LEGACY_CONFIDENCE when it has none.
 */
export function gradeConfidence(
  finding: Pick<Vulnerability, "confidence" | "confidenceFactors">,
): number {
  const evidence = finding.confidenceFactors?.find(
    (f) => f.source === "evidence",
  );
  if (!evidence) {
    // A JSONB row can hold null or a string where the number should be.
    return typeof finding.confidence === "number" &&
      Number.isFinite(finding.confidence)
      ? finding.confidence
      : LEGACY_CONFIDENCE;
  }
  return clamp(evidence.effect);
}

/** How much a finding counts toward the grade, from its grade confidence. */
export function gradeWeight(
  finding: Pick<Vulnerability, "confidence" | "confidenceFactors">,
): number {
  return CONFIDENCE_GRADE_WEIGHT[confidenceLabel(gradeConfidence(finding))];
}
