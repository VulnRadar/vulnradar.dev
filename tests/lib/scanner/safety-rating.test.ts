import { describe, it, expect } from "vitest";
import {
  getSafetyRating,
  getDangerScore,
  getEngineConfidence,
  SAFETY_THRESHOLDS,
  type SafetyRating,
} from "@/lib/scanner/safety-rating";
import {
  CONFIG_SAFETY_UNSAFE_CRITICAL_EXPLOIT_WEIGHT,
  CONFIG_SAFETY_UNSAFE_HIGH_EXPLOIT_WEIGHT,
  CONFIG_SAFETY_CAUTION_MEDIUM_EXPLOIT_WEIGHT,
  CONFIG_SAFETY_CAUTION_HIGH_HARDENING_WEIGHT,
} from "@/lib/config/config-values";
import { detectors as codeDetectors } from "@/lib/scanner/checks/code";
import { detectors as contentDetectors } from "@/lib/scanner/checks/content";
import { detectors as secretsExtendedDetectors } from "@/lib/scanner/checks/secrets-extended";
import { getCheckDef } from "@/lib/scanner/registry";
import type { ConfidenceFactor } from "@/lib/scanner/types";

/**
 * Minimal finding shape getSafetyRating/getDangerScore/getEngineConfidence
 * accept: a structural subset of Vulnerability. The tier comes from the check
 * id; the title is carried only to prove it is never read.
 */
interface TestFinding {
  id: string;
  severity: string;
  title?: string;
  confidence?: number;
  aiVerdict?: "confirmed" | "possible_fp" | "uncertain";
  aiConfidence?: number;
  confidenceFactors?: ConfidenceFactor[];
}

/** A finding of check `checkId`, id'd the way generateId does (`<check>--<hash>`). */
function of(
  checkId: string,
  severity: string,
  overrides: Partial<TestFinding> = {},
): TestFinding {
  return { id: `${checkId}--a1b2c3`, severity, ...overrides };
}

// Listed exploitable, hardening and informational checks, and one nobody listed.
const EXPLOIT = "sql-injection-error-based";
const REDIRECT = "open-redirect-location-confirmed";
const MIXED = "confirmed-open-redirect";
const HARDENING = "csp-missing";
const INFORMATIONAL = "server-header-disclosure";
const UNLISTED = "zz-check-nobody-classified";

function critical(overrides: Partial<TestFinding> = {}): TestFinding {
  return of(EXPLOIT, "critical", overrides);
}

function high(overrides: Partial<TestFinding> = {}): TestFinding {
  return of(REDIRECT, "high", overrides);
}

function medium(overrides: Partial<TestFinding> = {}): TestFinding {
  return of(MIXED, "medium", overrides);
}

function hardeningHigh(overrides: Partial<TestFinding> = {}): TestFinding {
  return of(HARDENING, "high", overrides);
}

describe("getSafetyRating — regression (no AI verdict at all)", () => {
  it("rates an empty scan safe", () => {
    expect(getSafetyRating([])).toBe("safe");
  });

  it("rates ANY unverified critical exploitable finding unsafe", () => {
    expect(getSafetyRating([critical()])).toBe("unsafe");
  });

  it("rates a single unverified high exploitable finding caution", () => {
    expect(getSafetyRating([high()])).toBe("caution");
  });

  it("rates two unverified high exploitable findings unsafe", () => {
    expect(getSafetyRating([high(), high()])).toBe("unsafe");
  });

  it("rates 3 unverified medium exploitable findings caution", () => {
    expect(getSafetyRating([medium(), medium(), medium()])).toBe("caution");
  });

  it("rates 2 unverified medium exploitable findings safe (below the 3+ bar)", () => {
    expect(getSafetyRating([medium(), medium()])).toBe("safe");
  });

  it("rates 5 unverified high/critical hardening findings caution", () => {
    const findings = Array.from({ length: 5 }, () => hardeningHigh());
    expect(getSafetyRating(findings)).toBe("caution");
  });

  it("rates 4 unverified high hardening findings safe (below the 5+ bar)", () => {
    const findings = Array.from({ length: 4 }, () => hardeningHigh());
    expect(getSafetyRating(findings)).toBe("safe");
  });

  it("ignores info-severity and always-informational findings", () => {
    expect(
      getSafetyRating([of(INFORMATIONAL, "info"), of(INFORMATIONAL, "high")]),
    ).toBe("safe");
  });

  it("buckets an unlisted HIGH severity finding as hardening (below the 5+ bar alone)", () => {
    expect(getSafetyRating([of(UNLISTED, "high")])).toBe("safe");
    expect(
      getSafetyRating(Array.from({ length: 5 }, () => of(UNLISTED, "high"))),
    ).toBe("caution");
  });

  it("buckets an unlisted CRITICAL finding as exploitable", () => {
    expect(getSafetyRating([of(UNLISTED, "critical")])).toBe("unsafe");
  });

  it("drops an unlisted medium/low severity finding from both buckets entirely", () => {
    expect(getSafetyRating([of(UNLISTED, "medium")])).toBe("safe");
    expect(
      getSafetyRating(Array.from({ length: 9 }, () => of(UNLISTED, "medium"))),
    ).toBe("safe");
  });
});

/**
 * An AI verdict is a suggestion about a finding, and the scanned site wrote
 * much of what the model read to reach it: a page could talk the verifier
 * into "possible_fp" and so launder its own "Safe to visit" badge, its public
 * listing and its host report. Owner decision T2: whatever suppresses,
 * discounts or scores reads a person's verdict only. So the rating and the
 * score are the same with or without an AI verdict on any finding.
 */
describe("getSafetyRating and getDangerScore ignore AI verdicts", () => {
  const verdicts = [
    { aiVerdict: "possible_fp" as const, aiConfidence: 97 },
    { aiVerdict: "possible_fp" as const, aiConfidence: 60 },
    { aiVerdict: "uncertain" as const, aiConfidence: 70 },
    { aiVerdict: "confirmed" as const, aiConfidence: 95 },
  ];

  it.each(verdicts)(
    "rates a critical exploitable finding unsafe with a $aiVerdict verdict at $aiConfidence",
    (verdict) => {
      expect(getSafetyRating([critical(verdict)])).toBe("unsafe");
      expect(getDangerScore([critical(verdict)])).toBe(
        getDangerScore([critical()]),
      );
    },
  );

  it("does not let possible_fp verdicts lower a public score", () => {
    const findings = [
      high({ id: "open-redirect-location-confirmed--a" }),
      high({ id: "open-redirect-location-confirmed--b" }),
      high({ id: "open-redirect-location-confirmed--c" }),
    ];
    const dismissed = findings.map((f) => ({
      ...f,
      aiVerdict: "possible_fp" as const,
      aiConfidence: 97,
    }));
    expect(getSafetyRating(dismissed)).toBe(getSafetyRating(findings));
    expect(getDangerScore(dismissed)).toBe(getDangerScore(findings));
  });
});

describe("the thresholds the verdict reads, for the docs", () => {
  it("are exported from here with the values config-values holds", () => {
    expect(SAFETY_THRESHOLDS).toEqual({
      unsafeCriticalExploitWeight: CONFIG_SAFETY_UNSAFE_CRITICAL_EXPLOIT_WEIGHT,
      unsafeHighExploitWeight: CONFIG_SAFETY_UNSAFE_HIGH_EXPLOIT_WEIGHT,
      cautionMediumExploitWeight: CONFIG_SAFETY_CAUTION_MEDIUM_EXPLOIT_WEIGHT,
      cautionHighHardeningWeight: CONFIG_SAFETY_CAUTION_HIGH_HARDENING_WEIGHT,
    });
  });
});

describe("getDangerScore — regression (no AI verdict at all)", () => {
  it("returns 0 for no findings", () => {
    expect(getDangerScore([])).toBe(0);
  });

  it("caps a hardening-only scan at 4 (safe tier ceiling) no matter how many findings", () => {
    // Five high hardening findings would trip the "5+ = caution" rule, so
    // four of them and a pile of mediums.
    const findings = [
      ...Array.from({ length: 4 }, () => hardeningHigh()),
      ...Array.from({ length: 30 }, () => of(HARDENING, "medium")),
    ];
    expect(getSafetyRating(findings)).toBe("safe");
    expect(getDangerScore(findings)).toBe(4);
  });

  it("scores a single unverified critical exploitable finding at the bottom of F, and a second one at the top", () => {
    expect(getDangerScore([critical()])).toBe(9);
    expect(getDangerScore([critical(), critical()])).toBe(10);
  });

  it("no longer puts every caution site on 7 and every unsafe one on 10", () => {
    // The old curve added the band's base before the cap, so one exploitable
    // finding already filled the band.
    expect(getDangerScore([medium(), medium(), medium()])).toBe(5);
    expect(getDangerScore([high()])).toBe(7);
    expect(getDangerScore([high(), high()])).toBe(8);
  });

  it("falls back to a default weight for an unrecognized severity string", () => {
    // The whole body of this test used to be `.not.toThrow()`, which said
    // nothing about the fallback it names: changing `?? 0.1` to `?? 10` in
    // getDangerScore left it green while every scan carrying one finding
    // with an unrecognised severity jumped to the top of the risk scale.
    // Assert the weight instead, by bracketing it.
    //
    // Twenty hardening findings separate the weights: the shipped 0.1
    // fallback (20 x 0.1 x 0.6 = 1.2) lands strictly between info (never
    // counted) and low (0.3: 3.6, held at A's ceiling of 2), which is exactly
    // what "a sensible default for something we do not recognise" means.
    const many = (severity: string) =>
      Array.from({ length: 20 }, (_, i) =>
        of(HARDENING, severity, { id: `${HARDENING}--${i}` }),
      );

    const unknown = getDangerScore(many("unknown"));
    const info = getDangerScore(many("info"));
    const low = getDangerScore(many("low"));

    expect(info).toBe(0);
    expect(unknown).toBeGreaterThan(info);
    expect(unknown).toBeLessThan(low);
    expect(getDangerScore([of(UNLISTED, "unknown")])).toBe(1);
  });
});

describe("the hardcoded-secrets family, by check id", () => {
  it("scores the dangerous tier at full weight", () => {
    const secret = of("hardcoded-secrets", "critical");

    expect(getSafetyRating([secret])).toBe("unsafe");
    expect(getDangerScore([secret])).toBe(9);
  });

  it("classifies a scan stored before the title was reworded the same way", () => {
    // The title used to be "Hardcoded API Keys or Secrets Detected". Stored
    // rows keep the id, which never changed, so they need no second entry.
    expect(
      getDangerScore([
        of("hardcoded-secrets", "critical", {
          title: "Hardcoded API Keys or Secrets Detected",
        }),
      ]),
    ).toBe(9);
  });

  it("only the two genuinely dangerous siblings count as exploitable, however many pile up", () => {
    // hardcoded-secrets-client-exposed (Discord webhooks, Sentry DSNs) and
    // hardcoded-secrets-low-risk exist because they are NOT exploitable: three
    // harmless client-exposed keys alone once pushed a scan from "safe" to
    // "caution".
    const highRisk = of("hardcoded-secrets-high-risk", "high");
    const clientExposed = of("hardcoded-secrets-client-exposed", "medium");
    const lowRisk = of("hardcoded-secrets-low-risk", "low");

    expect(getSafetyRating([highRisk])).toBe("caution");
    expect(getSafetyRating([clientExposed])).toBe("safe");
    expect(getSafetyRating([clientExposed, clientExposed, clientExposed])).toBe(
      "safe",
    );
    expect(getSafetyRating([lowRisk])).toBe("safe");
  });
});

describe("the tier comes from the check id, never the title", () => {
  it("rates the same id the same whatever its title says", () => {
    const retitled = of(EXPLOIT, "critical", { title: "Server Header" });
    const nonsense = of(EXPLOIT, "critical", { title: "Totally Unrelated" });
    expect(getSafetyRating([retitled])).toBe("unsafe");
    expect(getSafetyRating([nonsense])).toBe("unsafe");
    expect(getDangerScore([retitled])).toBe(getDangerScore([nonsense]));
  });

  it("does not let a title that looks informational hide a critical finding", () => {
    // "document.write" and "Directory Listing" used to switch the whole
    // finding off, whatever its severity.
    expect(
      getSafetyRating([
        of("code-xss-documentwrite-jsonparse", "critical", {
          title: "document.write with JSON.parse(userInput)",
        }),
      ]),
    ).toBe("unsafe");
  });

  it("no longer rates three high known-vulnerable-library findings safe", () => {
    const outdated = ["a", "b", "c"].map((hash) => ({
      id: `page-outdated-vulnerable-library--${hash}`,
      severity: "high",
      title: "Outdated JavaScript library with a known vulnerability",
    }));
    expect(getSafetyRating(outdated)).toBe("unsafe");
    expect(getSafetyRating(outdated.slice(0, 1))).toBe("caution");
    expect(getDangerScore(outdated)).toBeGreaterThanOrEqual(8);
  });

  it("keeps a merely 'potentially outdated' library list hardening, not exploitable", () => {
    const findings = ["a", "b", "c"].map((hash) =>
      of("outdated-js-libs", "high", { id: `outdated-js-libs--${hash}` }),
    );
    expect(getSafetyRating(findings)).toBe("safe");
  });
});

/**
 * Owner decision C3: how sure the scanner is decides how much a finding
 * counts. High (80 and up) counts in full and in its own tier; medium (60 to
 * 79) counts half, and an exploitable finding at medium counts as hardening in
 * the verdict; low (under 60) counts a quarter and never in the verdict. A
 * stored finding with no confidence reads as 85, as it always has.
 */
describe("confidence weights", () => {
  it("lets only a sure critical make a site unsafe", () => {
    expect(getSafetyRating([critical({ confidence: 80 })])).toBe("unsafe");
    expect(getDangerScore([critical({ confidence: 80 })])).toBe(9);
    // Fairly sure: a high hardening gap in the verdict, half weight (3).
    expect(getSafetyRating([critical({ confidence: 79 })])).toBe("safe");
    expect(getDangerScore([critical({ confidence: 79 })])).toBe(3);
    // Unsure: not in the verdict, a quarter of its weight (1.5, rounds to 2).
    expect(getSafetyRating([critical({ confidence: 59 })])).toBe("safe");
    expect(getDangerScore([critical({ confidence: 59 })])).toBe(2);
  });

  it("reads a finding with no confidence, or a corrupt one, as 85", () => {
    expect(getSafetyRating([critical()])).toBe("unsafe");
    expect(
      getSafetyRating([critical({ confidence: "high" as unknown as number })]),
    ).toBe("unsafe");
    expect(getSafetyRating([critical({ confidence: NaN })])).toBe("unsafe");
  });

  it("counts fairly sure exploitable highs as high hardening gaps", () => {
    const fair = () => high({ confidence: 70 });
    expect(getSafetyRating([fair(), fair()])).toBe("safe");
    expect(getSafetyRating(Array.from({ length: 5 }, fair))).toBe("caution");
  });

  it("never counts an unsure finding in the verdict, however many", () => {
    const unsure = () => hardeningHigh({ confidence: 50 });
    expect(getSafetyRating(Array.from({ length: 12 }, unsure))).toBe("safe");
    expect(getSafetyRating([critical({ confidence: 30 })])).toBe("safe");
  });

  it("grades on evidence, never history, the AI or a re-check factor", () => {
    // Shown 70 after the AI called it a likely false positive; the grade still
    // reads the 95 the evidence gives it.
    const disputed = critical({
      confidence: 70,
      confidenceFactors: [
        { source: "evidence", effect: 95, reason: "Observed." },
        { source: "ai", effect: -25, reason: "The AI doubted it." },
      ],
    });
    expect(getSafetyRating([disputed])).toBe("unsafe");
    const discounted = critical({
      confidence: 99,
      confidenceFactors: [
        { source: "evidence", effect: 65, reason: "Inferred." },
        { source: "recheck", effect: 3, reason: "Still there." },
      ],
    });
    expect(getSafetyRating([discounted])).toBe("safe");
    // Three accounts calling the check noise drop it to the floor on screen;
    // the proved critical still decides the verdict.
    const crowdDiscounted = critical({
      confidence: 30,
      confidenceFactors: [
        { source: "evidence", effect: 95, reason: "Observed." },
        { source: "history", effect: -65, reason: "Marked as noise." },
      ],
    });
    expect(getSafetyRating([crowdDiscounted])).toBe("unsafe");
  });

  it("weighs a hardening gap by its confidence too", () => {
    // 0.6 per medium gap when sure: four round to 2, five to 3.
    const gap = (confidence: number) => of(HARDENING, "medium", { confidence });
    expect(getDangerScore(Array.from({ length: 5 }, () => gap(97)))).toBe(3);
    expect(getDangerScore(Array.from({ length: 5 }, () => gap(70)))).toBe(2);
    expect(getDangerScore(Array.from({ length: 5 }, () => gap(40)))).toBe(1);
  });
});

describe("getEngineConfidence", () => {
  it("is high when there are no findings", () => {
    expect(getEngineConfidence([])).toBe(97);
  });

  it("drops slightly when async checks timed out", () => {
    expect(getEngineConfidence([], true)).toBe(94);
  });

  it("averages per-finding confidence weighted by severity", () => {
    const value = getEngineConfidence([
      of(UNLISTED, "critical", { confidence: 95 }),
      of(UNLISTED, "low", { confidence: 50 }),
    ]);
    expect(value).toBeGreaterThan(50);
    expect(value).toBeLessThanOrEqual(100);
  });

  it("falls back to a default confidence and severity weight when either is missing", () => {
    const value = getEngineConfidence([of(UNLISTED, "unknown")]);
    expect(value).toBeGreaterThanOrEqual(50);
    expect(value).toBeLessThanOrEqual(100);
  });

  it("averages the confidence the grade reads, 85 for a finding without one", () => {
    // 97 x 0.3 + 85 x 0.7 = 88.6
    expect(getEngineConfidence([of(UNLISTED, "high")])).toBe(89);
    expect(
      getEngineConfidence([of(UNLISTED, "high", { confidence: 85 })]),
    ).toBe(89);
  });
});

describe("SafetyRating type sanity", () => {
  it("only ever returns one of the three known tiers", () => {
    const valid: SafetyRating[] = ["safe", "caution", "unsafe"];
    expect(valid).toContain(getSafetyRating([critical()]));
  });
});

/**
 * Regression coverage for the walmart.com false-"unsafe" bug: a page
 * containing nothing but a Google API key (industry-standard practice —
 * Google's own docs say these are meant to be embedded client-side and
 * secured via HTTP-referrer restrictions, not secrecy) used to score
 * "unsafe" and near-maximum danger because `hardcoded-secrets` matched the
 * same key at a flat "critical" severity, while two other checks
 * (google-api-key-exposed, secret-google-maps-api-key) correctly called the
 * same evidence "medium". `getSafetyRating` auto-unsafes on ANY critical
 * finding, so the miscategorized check alone decided the whole scan's
 * verdict.
 *
 * This runs the real detectors end-to-end for the Google-API-key scenario
 * so the regression guard doesn't rely on the unit tests above staying in
 * sync with the detector behavior by hand.
 */
describe("regression: a page with only a Google API key must not read as unsafe", () => {
  const GOOGLE_KEY_ONLY_BODY =
    "<script>const mapsKey = 'AIzaSyDaGmWKa4JsXZ-HjGw7ISLn_3namBGewQe';</script>";
  const url = "https://example.com/";
  const headers = new Headers();

  it("none of the hardcoded-secrets tiers fire on a bare Google API key", () => {
    expect(
      codeDetectors["hardcoded-secrets"](url, headers, GOOGLE_KEY_ONLY_BODY),
    ).toBeNull();
    expect(
      codeDetectors["hardcoded-secrets-high-risk"](
        url,
        headers,
        GOOGLE_KEY_ONLY_BODY,
      ),
    ).toBeNull();
    expect(
      codeDetectors["hardcoded-secrets-client-exposed"](
        url,
        headers,
        GOOGLE_KEY_ONLY_BODY,
      ),
    ).toBeNull();
    expect(
      codeDetectors["hardcoded-secrets-low-risk"](
        url,
        headers,
        GOOGLE_KEY_ONLY_BODY,
      ),
    ).toBeNull();
  });

  it("running every real detector against the page yields no critical finding and a 'safe' rating", () => {
    const candidateIds = [
      "hardcoded-secrets",
      "hardcoded-secrets-high-risk",
      "hardcoded-secrets-client-exposed",
      "hardcoded-secrets-low-risk",
      "google-api-key-exposed",
      "secret-google-maps-api-key",
      "secret-firebase-api-key-public",
    ];
    const allDetectors: Record<
      string,
      (u: string, h: Headers, b: string) => string | null
    > = {
      ...codeDetectors,
      ...contentDetectors,
      ...secretsExtendedDetectors,
    };

    const findings: TestFinding[] = [];
    for (const id of candidateIds) {
      const detect = allDetectors[id];
      expect(detect, `detector "${id}" should exist`).toBeDefined();
      const evidence = detect(url, headers, GOOGLE_KEY_ONLY_BODY);
      if (!evidence) continue;
      const def = getCheckDef(id);
      expect(def, `checks-data entry for "${id}" should exist`).toBeDefined();
      findings.push(of(id, def!.severity as string));
    }

    // The two dedicated Google-key checks fire (medium); the
    // hardcoded-secrets family does not (Google API Key pattern removed —
    // de-duplicated against those two checks).
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((f) => f.severity !== "critical")).toBe(true);

    expect(getSafetyRating(findings)).toBe("safe");
    expect(getDangerScore(findings)).toBeLessThanOrEqual(4);
  });
});
