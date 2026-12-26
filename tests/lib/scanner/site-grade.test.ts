/**
 * Tests for the whole-site A+ to F grade.
 *
 * The grade is deliberately a pure function of the danger score, so it can
 * never contradict the safety rating shown beside it: a "safe" site cannot
 * grade C, and an "unsafe" one cannot grade better than D. The golden rows
 * below are the curve itself (owner decision C1): each letter, what puts a
 * site in it, and the score it lands on. ref: AUDIT-014#comp-03
 */
import { describe, it, expect } from "vitest";
import {
  getSiteGrade,
  GRADE_THRESHOLDS,
  isSiteGrade,
  SITE_GRADE_SUMMARY,
  type SiteGrade,
} from "@/lib/scanner/site-grade";
import { getSafetyRating, getDangerScore } from "@/lib/scanner/safety-rating";

interface F {
  id: string;
  severity: string;
  confidence?: number;
}

let n = 0;
function finding(severity: string, checkId: string, confidence?: number): F {
  n += 1;
  return {
    id: `${checkId}--t${n}`,
    severity,
    ...(confidence === undefined ? {} : { confidence }),
  };
}
const many = (count: number, make: () => F) =>
  Array.from({ length: count }, make);

// Listed checks: two exploitable, a hardening one and an informational one.
// A check nobody listed is judged by severity (medium: unclassified).
const EXPLOIT_MEDIUM = () => finding("medium", "confirmed-open-redirect", 95);
const EXPLOIT_HIGH = () =>
  finding("high", "open-redirect-location-confirmed", 95);
const EXPLOIT_CRITICAL = () => finding("critical", "sql-injection-error-based");
const GAP = (severity: string) => () => finding(severity, "csp-missing");
const MAIN_HEADERS = [
  "csp-missing",
  "hsts-missing",
  "clickjack-missing",
  "xcto-missing",
];
const UNCLASSIFIED = (severity: string) => () =>
  finding(severity, "zz-unlisted-check");

const golden: {
  row: string;
  findings: F[];
  rating: "safe" | "caution" | "unsafe";
  score: number;
  grade: SiteGrade;
}[] = [
  // A+: nothing above informational.
  { row: "no findings", findings: [], rating: "safe", score: 0, grade: "A+" },
  {
    row: "informational findings only",
    findings: many(30, () => finding("info", "server-header-disclosure")),
    rating: "safe",
    score: 0,
    grade: "A+",
  },
  // A: low, informational or unclassified only, or a few hardening gaps.
  {
    row: "one low finding (the floor of 1: never A+)",
    findings: [finding("low", "server-header-disclosure")],
    rating: "safe",
    score: 1,
    grade: "A",
  },
  {
    row: "unclassified mediums only",
    findings: many(9, UNCLASSIFIED("medium")),
    rating: "safe",
    score: 1,
    grade: "A",
  },
  {
    row: "forty low hardening gaps (lows never pass A)",
    findings: many(40, GAP("low")),
    rating: "safe",
    score: 2,
    grade: "A",
  },
  {
    row: "one high hardening gap the scanner is only fairly sure of",
    findings: [finding("high", "csp-missing", 70)],
    rating: "safe",
    score: 1,
    grade: "A",
  },
  {
    row: "four medium hardening gaps",
    findings: many(4, GAP("medium")),
    rating: "safe",
    score: 2,
    grade: "A",
  },
  {
    row: "three of the four main security headers missing",
    findings: MAIN_HEADERS.slice(1).map((id) => finding("medium", id)),
    rating: "safe",
    score: 1,
    grade: "A",
  },
  {
    row: "all four missing, one the scanner is only fairly sure of",
    findings: MAIN_HEADERS.map((id, i) =>
      finding("medium", id, i === 0 ? 70 : 97),
    ),
    rating: "safe",
    score: 2,
    grade: "A",
  },
  // B: a sure high finding, a sure exploitable medium (one or two), or hardening
  // weight 3 or 4.
  {
    row: "all four main security headers missing",
    findings: MAIN_HEADERS.map((id) => finding("medium", id)),
    rating: "safe",
    score: 3,
    grade: "B",
  },
  {
    row: "one high hardening gap (the floor of 3)",
    findings: [GAP("high")()],
    rating: "safe",
    score: 3,
    grade: "B",
  },
  {
    row: "a session cookie without its flags: one high, one medium, one low",
    findings: [
      finding("high", "cookie-secure-missing"),
      finding("medium", "cookie-httponly-missing"),
      finding("low", "cookie-samesite-missing"),
    ],
    rating: "safe",
    score: 3,
    grade: "B",
  },
  {
    row: "one unclassified high finding",
    findings: [UNCLASSIFIED("high")()],
    rating: "safe",
    score: 3,
    grade: "B",
  },
  {
    row: "one sure exploitable medium (the floor of 3)",
    findings: [EXPLOIT_MEDIUM()],
    rating: "safe",
    score: 3,
    grade: "B",
  },
  {
    row: "two sure exploitable mediums",
    findings: many(2, EXPLOIT_MEDIUM),
    rating: "safe",
    score: 3,
    grade: "B",
  },
  {
    row: "five medium hardening gaps",
    findings: many(5, GAP("medium")),
    rating: "safe",
    score: 3,
    grade: "B",
  },
  {
    row: "three high hardening gaps",
    findings: many(3, GAP("high")),
    rating: "safe",
    score: 4,
    grade: "B",
  },
  {
    row: "four high hardening gaps and a pile of mediums (the cap of 4)",
    findings: [...many(4, GAP("high")), ...many(10, GAP("medium"))],
    rating: "safe",
    score: 4,
    grade: "B",
  },
  // C: caution without a sure high or critical exploitable finding.
  {
    row: "three sure exploitable mediums",
    findings: many(3, EXPLOIT_MEDIUM),
    rating: "caution",
    score: 5,
    grade: "C",
  },
  {
    row: "five high hardening gaps",
    findings: many(5, GAP("high")),
    rating: "caution",
    score: 6,
    grade: "C",
  },
  {
    row: "nine high hardening gaps (the cap of 6)",
    findings: many(9, GAP("high")),
    rating: "caution",
    score: 6,
    grade: "C",
  },
  // D: one sure high exploitable finding, or two with no critical.
  {
    row: "one sure high exploitable finding",
    findings: [EXPLOIT_HIGH()],
    rating: "caution",
    score: 7,
    grade: "D",
  },
  {
    row: "one sure high exploitable finding and many gaps",
    findings: [EXPLOIT_HIGH(), ...many(4, GAP("high"))],
    rating: "caution",
    score: 7,
    grade: "D",
  },
  {
    row: "two sure high exploitable findings",
    findings: many(2, EXPLOIT_HIGH),
    rating: "unsafe",
    score: 8,
    grade: "D",
  },
  {
    row: "five sure high exploitable findings, still no critical",
    findings: many(5, EXPLOIT_HIGH),
    rating: "unsafe",
    score: 8,
    grade: "D",
  },
  // F: a critical exploitable finding the scanner is sure of.
  {
    row: "one sure critical exploitable finding",
    findings: [EXPLOIT_CRITICAL()],
    rating: "unsafe",
    score: 9,
    grade: "F",
  },
  {
    row: "two sure critical exploitable findings",
    findings: many(2, EXPLOIT_CRITICAL),
    rating: "unsafe",
    score: 10,
    grade: "F",
  },
];

describe("the grade curve's golden rows", () => {
  it.each(golden)(
    "$row: $rating, score $score, grade $grade",
    ({ findings, rating, score, grade }) => {
      expect(getSafetyRating(findings)).toBe(rating);
      expect(getDangerScore(findings)).toBe(score);
      expect(getSiteGrade(findings)).toBe(grade);
    },
  );

  it("reaches every letter", () => {
    expect(new Set(golden.map((g) => g.grade))).toEqual(
      new Set(GRADE_THRESHOLDS.map((t) => t.grade)),
    );
  });
});

describe("the curve's boundaries", () => {
  // Two exploitable mediums the scanner is only fairly sure of weigh 0.75
  // each: exactly 1.5, which rounds up.
  it("rounds .5 up", () => {
    const fair = () => finding("medium", "confirmed-open-redirect", 70);
    expect(getDangerScore([fair()])).toBe(1);
    expect(getDangerScore([fair(), fair()])).toBe(2);
  });

  it("puts A+ and A apart on whether anything is above informational", () => {
    const info = finding("info", "server-header-disclosure");
    expect(getSiteGrade([info])).toBe("A+");
    expect(getSiteGrade([info, finding("low", "zz-unlisted-check")])).toBe("A");
  });

  it("puts a site on the B floor for one sure exploitable medium, however light", () => {
    // 1.5 on its own rounds to 2: the floor is what makes it B.
    expect(getDangerScore([EXPLOIT_MEDIUM()])).toBe(3);
    expect(
      getDangerScore([finding("medium", "confirmed-open-redirect", 70)]),
    ).toBe(1);
  });

  it("never grades a safe site worse than B, a caution site outside C and D, or an unsafe one better than D", () => {
    const allowed = {
      safe: ["A+", "A", "B"],
      caution: ["C", "D"],
      unsafe: ["D", "F"],
    };
    for (const { findings } of golden) {
      expect(allowed[getSafetyRating(findings)]).toContain(
        getSiteGrade(findings),
      );
    }
  });

  it("agrees with the danger score for every score the scorer can produce", () => {
    const expected: Record<number, SiteGrade> = {
      0: "A+",
      1: "A",
      2: "A",
      3: "B",
      4: "B",
      5: "C",
      6: "C",
      7: "D",
      8: "D",
      9: "F",
      10: "F",
    };
    for (const { findings } of golden) {
      expect(getSiteGrade(findings)).toBe(expected[getDangerScore(findings)]);
    }
  });
});

describe("SITE_GRADE_SUMMARY", () => {
  it("has a summary line for every grade it can return", () => {
    for (const { grade } of GRADE_THRESHOLDS) {
      expect(SITE_GRADE_SUMMARY[grade]).toBeTruthy();
    }
  });

  it("no longer tells an A+ with a low finding that nothing was found", () => {
    expect(SITE_GRADE_SUMMARY["A+"]).not.toMatch(/no issues/i);
    expect(SITE_GRADE_SUMMARY.C).toBe(
      "Several exploitable medium-severity issues, or many high hardening gaps.",
    );
  });
});

/**
 * The guard the badge and any other reader of a stored result_meta.siteGrade
 * uses to decide between the stored letter and recomputing. It stands between
 * an arbitrary database value and a public SVG, so it has to reject anything
 * that is not one of the six letters.
 */
describe("isSiteGrade", () => {
  it("accepts every grade getSiteGrade can return", () => {
    for (const grade of ["A+", "A", "B", "C", "D", "F"] as const) {
      expect(isSiteGrade(grade)).toBe(true);
    }
  });

  it.each([
    ["a letter outside the scale", "Z"],
    ["the lowercase form", "a+"],
    ["an empty string", ""],
    ["a number", 3],
    ["null", null],
    ["undefined", undefined],
    ["an object", { grade: "A" }],
    // `"toString" in SITE_GRADE_SUMMARY` is true via the prototype chain, so a
    // bare `in` check without the typeof guard would let this through.
    ["an inherited Object.prototype key", "toString"],
  ])("rejects %s", (_label, value) => {
    expect(isSiteGrade(value)).toBe(false);
  });
});
