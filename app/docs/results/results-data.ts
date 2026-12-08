import {
  CONFIG_SAFETY_CAUTION_HIGH_HARDENING_WEIGHT,
  CONFIG_SAFETY_CAUTION_MEDIUM_EXPLOIT_WEIGHT,
  CONFIG_SAFETY_UNSAFE_CRITICAL_EXPLOIT_WEIGHT,
  CONFIG_SAFETY_UNSAFE_HIGH_EXPLOIT_WEIGHT,
} from "@/lib/config/config-values";
import { SEVERITY_LABELS, SEVERITY_ORDER } from "@/lib/config/client-constants";
import {
  getDangerScore,
  getSafetyRating,
  type SafetyRating,
} from "@/lib/scanner/safety-rating";
import {
  GRADE_THRESHOLDS,
  SITE_GRADE_SUMMARY,
  getSiteGrade,
  type SiteGrade,
} from "@/lib/scanner/site-grade";

/**
 * The numbers on /docs/results, all read off the code that applies them. The
 * page file holds prose and layout; anything a reader could check against a
 * scan comes from here, and tests/app/docs/results-claims.test.ts pins it.
 */

export const VERDICT_ORDER: readonly SafetyRating[] = [
  "safe",
  "caution",
  "unsafe",
];

/**
 * What the badge, the public directory and the shared pages call each verdict.
 * The stored value stays safe, caution or unsafe; this is the word on screen.
 * A test checks it against SAFETY_RATING_LABEL, which a server page cannot
 * import because that module is a client module.
 */
export const VERDICT_WORD: Record<SafetyRating, string> = {
  safe: "Clean",
  caution: "Caution",
  unsafe: "Exploitable",
};

/** The colour token each verdict is painted with, in both themes. */
export const VERDICT_TONE: Record<SafetyRating, { name: string; dot: string }> =
  {
    safe: { name: "green", dot: "bg-[hsl(var(--success))]" },
    caution: { name: "amber", dot: "bg-[hsl(var(--severity-medium))]" },
    unsafe: { name: "red", dot: "bg-[hsl(var(--severity-critical))]" },
  };

/** The four weighted-count bars getSafetyRating compares against, as built. */
export const VERDICT_THRESHOLDS = {
  unsafeCritical: CONFIG_SAFETY_UNSAFE_CRITICAL_EXPLOIT_WEIGHT,
  unsafeHigh: CONFIG_SAFETY_UNSAFE_HIGH_EXPLOIT_WEIGHT,
  cautionMedium: CONFIG_SAFETY_CAUTION_MEDIUM_EXPLOIT_WEIGHT,
  cautionHighHardening: CONFIG_SAFETY_CAUTION_HIGH_HARDENING_WEIGHT,
} as const;

export const SEVERITY_ROWS = SEVERITY_ORDER.map((severity) => ({
  severity,
  label: SEVERITY_LABELS[severity],
}));

/**
 * The grade table: one row per grade with the score range it covers. The
 * lower end is the previous grade's ceiling plus one, so the range cannot
 * disagree with GRADE_THRESHOLDS.
 */
export function gradeRows(): {
  grade: SiteGrade;
  range: string;
  meaning: string;
}[] {
  return GRADE_THRESHOLDS.map(({ maxScore, grade }, i) => {
    const min = i === 0 ? 0 : GRADE_THRESHOLDS[i - 1].maxScore + 1;
    return {
      grade,
      range: min === maxScore ? String(maxScore) : `${min} to ${maxScore}`,
      meaning: SITE_GRADE_SUMMARY[grade],
    };
  });
}

interface SampleFinding {
  id: string;
  severity: string;
  title: string;
}

/** The check each example title belongs to: the rating reads the id, not the title. */
const EXAMPLE_CHECK_ID: Record<string, string> = {
  "Confirmed Open Redirect via Location Header":
    "open-redirect-location-confirmed",
  "Missing Content Security Policy (CSP)": "csp-missing",
};

function repeat(
  count: number,
  severity: string,
  title: string,
): SampleFinding[] {
  const id = `${EXAMPLE_CHECK_ID[title]}--sample`;
  return Array.from({ length: count }, () => ({ id, severity, title }));
}

/**
 * Scans the page scores for the reader, through the same three functions the
 * scanner uses, so every row is what a real scan of that shape produces. Titles
 * are real check titles and each one has its real check id: an exploitable one
 * is judged by its check, not its severity.
 */
export const EXPLOITABLE_EXAMPLE =
  "Confirmed Open Redirect via Location Header";
export const HARDENING_EXAMPLE = "Missing Content Security Policy (CSP)";

const HARDENING_GAPS = 4;
/** Enough low findings that only the verdict's ceiling can stop the score. */
const MANY_GAPS = 200;

export const WORKED_EXAMPLE: SampleFinding[] = [
  ...repeat(1, "high", EXPLOITABLE_EXAMPLE),
  ...repeat(HARDENING_GAPS, "medium", HARDENING_EXAMPLE),
];

/** The same scan once the exploitable finding is fixed. */
export const FIXED_EXAMPLE: SampleFinding[] = WORKED_EXAMPLE.filter(
  (f) => f.title !== EXPLOITABLE_EXAMPLE,
);

export const SCENARIOS: { label: string; findings: SampleFinding[] }[] = [
  {
    label: `${HARDENING_GAPS} medium hardening gaps, nothing else`,
    findings: repeat(HARDENING_GAPS, "medium", HARDENING_EXAMPLE),
  },
  {
    label: `${MANY_GAPS} low hardening gaps`,
    findings: repeat(MANY_GAPS, "low", HARDENING_EXAMPLE),
  },
  {
    label: `${VERDICT_THRESHOLDS.cautionHighHardening} high hardening gaps`,
    findings: repeat(
      VERDICT_THRESHOLDS.cautionHighHardening,
      "high",
      HARDENING_EXAMPLE,
    ),
  },
  {
    label: `1 high exploitable finding and ${HARDENING_GAPS} medium hardening gaps`,
    findings: WORKED_EXAMPLE,
  },
  {
    label: `${VERDICT_THRESHOLDS.unsafeHigh} high exploitable findings`,
    findings: repeat(
      VERDICT_THRESHOLDS.unsafeHigh,
      "high",
      EXPLOITABLE_EXAMPLE,
    ),
  },
];

export function scoreOf(findings: SampleFinding[]) {
  return {
    verdict: getSafetyRating(findings),
    score: getDangerScore(findings),
    grade: getSiteGrade(findings),
  };
}

export function scenarioRows() {
  return SCENARIOS.map(({ label, findings }) => ({
    label,
    count: findings.length,
    ...scoreOf(findings),
  }));
}
