import {
  CONFIDENCE_FLOOR,
  CONFIDENCE_MAX,
  CONFIDENCE_MIN,
  CONFIDENCE_GRADE_WEIGHT,
  CONFIDENCE_THRESHOLDS,
  HISTORY_TRUSTED_EFFECT,
  RECHECK_EFFECT,
  AI_CONFIRMED_MAX,
  AI_FP_MAX,
  type ConfidenceLabel,
} from "@/lib/scanner/confidence";
import { CLASS_BASE, type EvidenceClass } from "@/lib/scanner/evidence-class";
import { EXPLOITABLE_EXAMPLE, WORKED_EXAMPLE } from "./results-data";

/**
 * The numbers on the confidence part of /docs/results, read off the code that
 * applies them. The page file holds prose and layout;
 * tests/app/docs/results-claims.test.ts pins every figure here against the
 * scoring code, so a retuned threshold changes the page and nobody types it.
 */

export const EVIDENCE_ORDER: readonly EvidenceClass[] = [
  "proof",
  "observed",
  "inferred",
  "heuristic",
];

/** One example per class, each a real check, and the sentence that says why. */
export const EVIDENCE_EXAMPLE: Record<
  EvidenceClass,
  { what: string; example: string }
> = {
  proof: {
    what: "The scanner retrieved the problem itself.",
    example: "A Git ref served at /.git/HEAD.",
  },
  observed: {
    what: "A fact read straight from a response or a record.",
    example: "A Content-Security-Policy header that is not there.",
  },
  inferred: {
    what: "A pattern that usually means the problem but can match harmless code.",
    example: "A script that writes location.hash into the page.",
  },
  heuristic: {
    what: "A weak signal, reported so you can look.",
    example: "A link parameter named like a redirect target.",
  },
};

export function evidenceRows() {
  return EVIDENCE_ORDER.map((evidenceClass) => ({
    evidenceClass,
    start: CLASS_BASE[evidenceClass],
    ...EVIDENCE_EXAMPLE[evidenceClass],
  }));
}

export const LABEL_ORDER: readonly ConfidenceLabel[] = [
  "high",
  "medium",
  "low",
];

/** The score each label starts at, as the page prints it. */
export function labelRange(label: ConfidenceLabel): string {
  if (label === "high") return `${CONFIDENCE_THRESHOLDS.high} and up`;
  if (label === "medium") {
    return `${CONFIDENCE_THRESHOLDS.medium} to ${CONFIDENCE_THRESHOLDS.high - 1}`;
  }
  return `under ${CONFIDENCE_THRESHOLDS.medium}`;
}

export function labelWeight(label: ConfidenceLabel): string {
  return `${Math.round(CONFIDENCE_GRADE_WEIGHT[label] * 100)}%`;
}

/** The lowest and highest score a finding can show. */
export const SCORE_RANGE = {
  min: CONFIDENCE_MIN,
  max: CONFIDENCE_MAX,
} as const;

export const FACTOR_NUMBERS = {
  floor: CONFIDENCE_FLOOR,
  historyRaise: HISTORY_TRUSTED_EFFECT,
  recheck: RECHECK_EFFECT,
  aiUp: AI_CONFIRMED_MAX,
  aiDown: AI_FP_MAX,
} as const;

/**
 * The worked example again with the scanner only fairly sure of the redirect:
 * the same findings, the exploitable one at a medium score.
 */
export const UNSURE_CONFIDENCE = Math.round(
  (CONFIDENCE_THRESHOLDS.high + CONFIDENCE_THRESHOLDS.medium) / 2,
);

export const UNSURE_EXAMPLE = WORKED_EXAMPLE.map((finding) =>
  finding.title === EXPLOITABLE_EXAMPLE
    ? { ...finding, confidence: UNSURE_CONFIDENCE }
    : finding,
);
