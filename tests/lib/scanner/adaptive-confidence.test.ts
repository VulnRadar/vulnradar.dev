import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Vulnerability } from "@/lib/scanner/types";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSetting = vi.fn();
vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: (...args: unknown[]) => mockGetSetting(...args),
}));

// The overrides pass has its own suite (check-overrides.test.ts); here it is
// an identity unless a test sets it, so the feedback queries counted below
// stay the only ones.
const mockApplyOverrides = vi.fn(async (findings: Vulnerability[]) => findings);
vi.mock("@/lib/scanner/check-overrides", () => ({
  applyCheckOverrides: (findings: Vulnerability[]) =>
    mockApplyOverrides(findings),
}));

const {
  applyAdaptiveConfidence,
  _resetCheckAccuracyCacheForTests,
  CONFIDENCE_FLOOR,
} = await import("@/lib/scanner/adaptive-confidence");

function finding(overrides: Partial<Vulnerability> = {}): Vulnerability {
  return {
    id: "missing-hsts--abc123",
    title: "Missing HSTS header",
    severity: "medium",
    category: "headers",
    description: "d",
    evidence: "e",
    riskImpact: "r",
    explanation: "x",
    fixSteps: [],
    codeExamples: [],
    confidence: 90,
    ...overrides,
  };
}

function settings(overrides: Record<string, unknown> = {}) {
  const defaults: Record<string, unknown> = {
    ADAPTIVE_CONFIDENCE_ENABLED: true,
    ENGINE_FEEDBACK_MIN_SAMPLE_SIZE: 5,
    ENGINE_FEEDBACK_NOISE_THRESHOLD_PERCENT: 20,
    ...overrides,
  };
  mockGetSetting.mockImplementation(async (key: string) => defaults[key]);
}

interface Row {
  finding_id: string;
  finding_url: string;
  verdict: string;
  source: "human" | "ai";
  user_ids: number[];
  row_count: number;
}

let nextReporter = 1;
let nextHost = 1;

/** `n` hosts of one check, each with one verdict from an account of its own. */
function hosts(
  checkId: string,
  verdict: string,
  n: number,
  source: "human" | "ai" = "human",
): Row[] {
  return Array.from({ length: n }, () => {
    const host = nextHost++;
    return {
      finding_id: `${checkId}--h${host}`,
      finding_url: `https://h${host}.example.test/`,
      verdict,
      source,
      user_ids: [nextReporter++],
      row_count: 1,
    };
  });
}

function feedbackRows(rows: Row[]) {
  mockQuery.mockResolvedValue({ rows });
}

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSetting.mockReset();
  mockApplyOverrides.mockReset();
  mockApplyOverrides.mockImplementation(async (findings) => findings);
  _resetCheckAccuracyCacheForTests();
  settings();
  feedbackRows([]);
});

describe("applyAdaptiveConfidence", () => {
  it("returns findings unchanged (same array) when there are none", async () => {
    const result = await applyAdaptiveConfidence([]);
    expect(result).toEqual([]);
    expect(mockGetSetting).not.toHaveBeenCalled();
  });

  it("leaves findings untouched when ADAPTIVE_CONFIDENCE_ENABLED is off", async () => {
    settings({ ADAPTIVE_CONFIDENCE_ENABLED: false });
    const input = [finding()];
    const result = await applyAdaptiveConfidence(input);
    expect(result).toBe(input);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("leaves a finding's confidence untouched when its check has no feedback at all", async () => {
    feedbackRows([]);
    const result = await applyAdaptiveConfidence([finding({ confidence: 90 })]);
    expect(result[0].confidence).toBe(90);
  });

  it("leaves confidence untouched when feedback exists but sample size is below the threshold", async () => {
    feedbackRows(hosts("missing-hsts", "false_positive", 4)); // 4 hosts, minimum is 5
    const result = await applyAdaptiveConfidence([finding({ confidence: 90 })]);
    expect(result[0].confidence).toBe(90);
  });

  it("leaves confidence untouched when the false-positive rate is below the noise threshold", async () => {
    feedbackRows([
      ...hosts("missing-hsts", "confirmed", 9),
      ...hosts("missing-hsts", "false_positive", 1),
    ]); // 10 hosts, 10% false positive, below the 20% threshold
    const result = await applyAdaptiveConfidence([finding({ confidence: 90 })]);
    expect(result[0].confidence).toBe(90);
  });

  it("discounts confidence proportionally to the false-positive rate once a check is flagged", async () => {
    feedbackRows([
      ...hosts("missing-hsts", "confirmed", 6),
      ...hosts("missing-hsts", "false_positive", 4),
    ]); // 10 hosts (>= 5), 40% false positive (>= 20%) -> flagged
    const result = await applyAdaptiveConfidence([finding({ confidence: 90 })]);
    // 90 * (1 - 0.4) = 54
    expect(result[0].confidence).toBe(54);
  });

  // One site rescanned, or one account marking every page, used to lower a
  // check's confidence on every customer's scans: each row was a report.
  it("does not discount a check one account marked false positive on 26 pages of one host", async () => {
    feedbackRows(
      Array.from({ length: 26 }, (_, i) => ({
        finding_id: `missing-hsts--page${i}`,
        finding_url: `https://www.shop.example.test/page/${i}`,
        verdict: "false_positive",
        source: "human" as const,
        user_ids: [777],
        row_count: 1,
      })),
    );
    const result = await applyAdaptiveConfidence([finding({ confidence: 90 })]);
    expect(result[0].confidence).toBe(90);
  });

  it("does not discount a check below the distinct-account floor even when an admin lowers the sample size", async () => {
    settings({ ENGINE_FEEDBACK_MIN_SAMPLE_SIZE: 1 });
    feedbackRows(hosts("missing-hsts", "false_positive", 2));
    const result = await applyAdaptiveConfidence([finding({ confidence: 90 })]);
    expect(result[0].confidence).toBe(90);
  });

  it("does not discount a check only the AI verifier calls a false positive", async () => {
    feedbackRows(hosts("missing-hsts", "false_positive", 40, "ai"));
    const result = await applyAdaptiveConfidence([finding({ confidence: 90 })]);
    expect(result[0].confidence).toBe(90);
  });

  it("ignores the AI's hosts when people have reported the check too", async () => {
    // Three people: one false positive, two confirmed, three hosts in all and
    // under the sample size. Eight AI false-positive hosts do not count toward
    // it or the rate (owner decision T2), so nothing is discounted.
    feedbackRows([
      ...hosts("missing-hsts", "false_positive", 1),
      ...hosts("missing-hsts", "confirmed", 2),
      ...hosts("missing-hsts", "false_positive", 8, "ai"),
    ]);
    const result = await applyAdaptiveConfidence([
      finding({ confidence: 100 }),
    ]);
    expect(result[0].confidence).toBe(100);
  });

  it("never takes confidence below the floor", async () => {
    feedbackRows(hosts("missing-hsts", "false_positive", 10)); // 100% false positive
    const result = await applyAdaptiveConfidence([finding({ confidence: 90 })]);
    expect(result[0].confidence).toBe(CONFIDENCE_FLOOR);
  });

  it("does not raise a confidence that was already under the floor", async () => {
    feedbackRows(hosts("missing-hsts", "false_positive", 10));
    const result = await applyAdaptiveConfidence([finding({ confidence: 5 })]);
    expect(result[0].confidence).toBe(5);
  });

  it("leaves a finding with no confidence set at all completely alone", async () => {
    feedbackRows(hosts("missing-hsts", "false_positive", 10));
    const input = [finding({ confidence: undefined })];
    const result = await applyAdaptiveConfidence(input);
    expect(result[0]).toBe(input[0]);
    expect(result[0].confidence).toBeUndefined();
  });

  it("only adjusts findings for the flagged check, leaving other checks' findings alone", async () => {
    feedbackRows(hosts("missing-hsts", "false_positive", 10));
    const result = await applyAdaptiveConfidence([
      finding({ id: "missing-hsts--abc", confidence: 90 }),
      finding({
        id: "reflected-input-xss--def",
        confidence: 95,
        title: "Reflected XSS",
      }),
    ]);
    expect(result[0].confidence).toBe(CONFIDENCE_FLOOR); // flagged, 100% FP rate
    expect(result[1].confidence).toBe(95); // untouched, no feedback for this check
  });

  it("queries scan_finding_feedback only once across multiple applyAdaptiveConfidence calls within the cache TTL", async () => {
    feedbackRows(hosts("missing-hsts", "confirmed", 5));
    await applyAdaptiveConfidence([finding()]);
    await applyAdaptiveConfidence([finding()]);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("fails open (returns findings unmodified) when the settings lookup throws", async () => {
    mockGetSetting.mockRejectedValue(new Error("settings resolver down"));
    const input = [finding({ confidence: 90 })];
    const result = await applyAdaptiveConfidence(input);
    expect(result).toBe(input);
  });

  it("fails open when the feedback query itself throws, without crashing the whole pass", async () => {
    mockQuery.mockRejectedValue(new Error("db down"));
    const input = [finding({ confidence: 90 })];
    const result = await applyAdaptiveConfidence(input);
    expect(result[0].confidence).toBe(90);
  });

  describe("with an admin check override", () => {
    it("applies the override first, and discounts what is left", async () => {
      mockApplyOverrides.mockImplementation(async (findings) =>
        findings.filter((f) => !f.id.startsWith("cors-wildcard")),
      );
      feedbackRows([
        ...hosts("missing-hsts", "confirmed", 6),
        ...hosts("missing-hsts", "false_positive", 4),
      ]);
      const result = await applyAdaptiveConfidence([
        finding({ confidence: 90 }),
        finding({ id: "cors-wildcard--x", confidence: 90 }),
      ]);
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe("missing-hsts--abc123");
      expect(result[0].confidence).toBe(54);
    });

    it("applies it even when adaptive confidence is switched off", async () => {
      settings({ ADAPTIVE_CONFIDENCE_ENABLED: false });
      mockApplyOverrides.mockImplementation(async (findings) =>
        findings.map((f) => ({ ...f, severity: "info" as const })),
      );
      const result = await applyAdaptiveConfidence([finding()]);
      expect(result[0].severity).toBe("info");
      expect(mockQuery).not.toHaveBeenCalled();
    });
  });
});
