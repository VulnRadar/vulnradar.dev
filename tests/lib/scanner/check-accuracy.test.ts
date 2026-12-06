import { describe, it, expect, vi, beforeEach } from "vitest";
import type { CheckAccuracyCounts } from "@/lib/scanner/check-accuracy";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: async () => 90,
}));

const {
  extractCheckId,
  aggregateCheckAccuracy,
  assessCheckAccuracy,
  wilsonLowerBound,
  neverConfirmedFloor,
  fetchCheckFeedbackVerdicts,
} = await import("@/lib/scanner/check-accuracy");

const RULE = { thresholdPercent: 20, minSampleSize: 5 };

/** Counts as aggregateCheckAccuracy builds them, one person's verdict per host. */
function counts(
  confirmed: number,
  falsePositive: number,
  notApplicable = 0,
  humanUsers = confirmed + falsePositive,
): CheckAccuracyCounts {
  const total = confirmed + falsePositive;
  return {
    confirmed,
    falsePositive,
    notApplicable,
    total,
    users: humanUsers,
    humanUsers,
    humanRows: total + notApplicable,
    aiRows: 0,
    aiHosts: 0,
    aiFpHosts: 0,
    falsePositiveRate:
      total > 0 ? Math.round((falsePositive / total) * 1000) / 10 : 0,
    retired: false,
  };
}

interface Row {
  finding_id: string;
  finding_url: string | null;
  verdict: "confirmed" | "false_positive" | "not_applicable";
  source: "human" | "ai";
  user_ids: number[];
  row_count: number;
}

let nextReporter = 1;

/** One group of the aggregate query: a verdict on a page, from one source. */
function row(
  findingId: string,
  url: string | null,
  verdict: Row["verdict"],
  options: {
    source?: Row["source"];
    users?: number[];
    rows?: number;
  } = {},
): Row {
  const users = options.users ?? [nextReporter++];
  return {
    finding_id: findingId,
    finding_url: url,
    verdict,
    source: options.source ?? "human",
    user_ids: users,
    row_count: options.rows ?? users.length,
  };
}

/** `n` hosts of one check with the same verdict, each from an account of its own. */
function hostsOf(
  checkId: string,
  verdict: Row["verdict"],
  n: number,
  source: Row["source"] = "human",
  prefix = "h",
): Row[] {
  return Array.from({ length: n }, (_, i) =>
    row(
      `${checkId}--${prefix}${i}`,
      `https://${prefix}${i}.example.test/`,
      verdict,
      {
        source,
      },
    ),
  );
}

beforeEach(() => {
  mockQuery.mockReset();
});

describe("extractCheckId", () => {
  it("strips everything from the last '--' onward", () => {
    expect(extractCheckId("missing-hsts-header--a1b2c3")).toBe(
      "missing-hsts-header",
    );
  });

  it("uses the LAST occurrence when a check id itself contains '--'", () => {
    expect(extractCheckId("some--weird--id--hash")).toBe("some--weird--id");
  });

  it("returns the input unchanged when there is no '--' separator at all", () => {
    expect(extractCheckId("no-separator-here")).toBe("no-separator-here");
  });
});

describe("aggregateCheckAccuracy", () => {
  it("counts only verdicts inside the feedback retention window", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    await aggregateCheckAccuracy();
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("created_at >= NOW() - ($1 * INTERVAL '1 day')");
    expect(params).toEqual([90]);
  });

  it("reads both sources and groups by page and source, not by person", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    await aggregateCheckAccuracy();
    const [sql] = mockQuery.mock.calls[0];
    expect(sql).toContain("user_id IS NOT NULL");
    expect(sql).toContain("GROUP BY finding_id, finding_url, verdict, source");
    expect(sql).not.toContain("source = 'human'");
  });

  it("counts hosts per verdict, keeps not_applicable out of the denominator, and rounds the rate", async () => {
    mockQuery.mockResolvedValue({
      rows: [
        ...hostsOf("missing-hsts", "confirmed", 7, "human", "c"),
        ...hostsOf("missing-hsts", "false_positive", 3, "human", "f"),
        ...hostsOf("missing-hsts", "not_applicable", 2, "human", "n"),
      ],
    });

    const entry = (await aggregateCheckAccuracy()).get("missing-hsts");
    expect(entry).toEqual({
      confirmed: 7,
      falsePositive: 3,
      notApplicable: 2,
      total: 10,
      users: 12,
      humanUsers: 12,
      humanRows: 12,
      aiRows: 0,
      aiHosts: 0,
      aiFpHosts: 0,
      falsePositiveRate: 30, // 3 of the 10 hosts the check applied to
      retired: false,
    });
  });

  it("folds many pages, rescans and accounts on one host into one host", async () => {
    // cookie-no-csrf-token in the production export: 53 of 57 rows were one
    // page of one site.
    mockQuery.mockResolvedValue({
      rows: [
        ...Array.from({ length: 53 }, (_, i) =>
          row(
            `page-form-missing-csrf-token--p${i}`,
            `https://moodle.example.test/page/${i}`,
            "false_positive",
            { source: "ai", users: [900 + (i % 4)] },
          ),
        ),
        row(
          "page-form-missing-csrf-token--a",
          "https://www.moodle.example.test/",
          "false_positive",
          {
            source: "ai",
            users: [1, 2, 3],
            rows: 3,
          },
        ),
      ],
    });

    const entry = (await aggregateCheckAccuracy()).get(
      "page-form-missing-csrf-token",
    );

    expect(entry).toMatchObject({
      aiHosts: 1,
      aiFpHosts: 1,
      total: 0,
      aiRows: 56,
      humanRows: 0,
    });
  });

  it("flags a check that three hosts call a false positive, however many rows each has", async () => {
    mockQuery.mockResolvedValue({
      rows: [
        ...["a", "b", "c"].flatMap((host, h) =>
          [0, 1, 2, 3].map((page) =>
            row(
              `page-form-missing-csrf-token--${host}${page}`,
              `https://${host}.example.test/p${page}`,
              "false_positive",
              { users: [10 + h] },
            ),
          ),
        ),
        ...hostsOf(
          "page-form-missing-csrf-token",
          "confirmed",
          2,
          "human",
          "ok",
        ),
      ],
    });

    const entry = (await aggregateCheckAccuracy()).get(
      "page-form-missing-csrf-token",
    )!;

    expect(entry).toMatchObject({
      falsePositive: 3,
      confirmed: 2,
      total: 5,
      humanRows: 14,
      falsePositiveRate: 60,
    });
    expect(assessCheckAccuracy(entry, "medium", RULE).flagged).toBe(true);
  });

  it("lets a person's verdict on a host override the AI's on the same host", async () => {
    mockQuery.mockResolvedValue({
      rows: [
        row("c--a", "https://site.example.test/", "false_positive", {
          source: "ai",
        }),
        row("c--b", "https://site.example.test/x", "confirmed"),
      ],
    });

    const entry = (await aggregateCheckAccuracy()).get("c");

    expect(entry).toMatchObject({
      confirmed: 1,
      falsePositive: 0,
      total: 1,
      aiHosts: 0,
      aiRows: 1,
      humanRows: 1,
      falsePositiveRate: 0,
    });
  });

  it("counts a host only the AI has an opinion on as the AI's, never in the rate", async () => {
    mockQuery.mockResolvedValue({
      rows: [
        ...hostsOf("c", "confirmed", 2, "human", "h"),
        ...hostsOf("c", "false_positive", 4, "ai", "a"),
      ],
    });

    const entry = (await aggregateCheckAccuracy()).get("c");

    expect(entry).toMatchObject({
      confirmed: 2,
      falsePositive: 0,
      total: 2,
      aiHosts: 4,
      aiFpHosts: 4,
      falsePositiveRate: 0,
    });
  });

  it("does not let AI-only hosts push a check people mostly confirm over the line", async () => {
    // Three people confirm on three hosts and one marks a fourth false
    // positive: four hosts, under the sample size of five. Four AI-only false
    // positive hosts must not make it five at 40 percent.
    mockQuery.mockResolvedValue({
      rows: [
        ...hostsOf("c", "confirmed", 3, "human", "ok"),
        ...hostsOf("c", "false_positive", 1, "human", "fp"),
        ...hostsOf("c", "false_positive", 4, "ai", "ai"),
      ],
    });

    const entry = (await aggregateCheckAccuracy()).get("c")!;

    expect(entry).toMatchObject({
      total: 4,
      falsePositive: 1,
      humanUsers: 4,
      aiFpHosts: 4,
      falsePositiveRate: 25,
    });
    expect(assessCheckAccuracy(entry, "medium", RULE).flagged).toBe(false);
  });

  it("never flags a check on the AI's verdicts alone, however many hosts", async () => {
    mockQuery.mockResolvedValue({
      rows: hostsOf("c", "false_positive", 200, "ai"),
    });

    const entry = (await aggregateCheckAccuracy()).get("c")!;

    expect(entry).toMatchObject({ total: 0, aiFpHosts: 200 });
    expect(entry.falsePositiveRate).toBe(0);
    expect(assessCheckAccuracy(entry, "critical", RULE)).toMatchObject({
      flagged: false,
      neverConfirmed: false,
    });
  });

  it("does not flag a check when one person marked every host, whatever the AI says", async () => {
    mockQuery.mockResolvedValue({
      rows: [
        ...Array.from({ length: 26 }, (_, i) =>
          row(`c--${i}`, `https://p${i}.example.test/`, "false_positive", {
            users: [501],
          }),
        ),
        ...hostsOf("c", "false_positive", 6, "ai", "ai"),
      ],
    });

    const entry = (await aggregateCheckAccuracy()).get("c")!;

    expect(entry).toMatchObject({
      humanUsers: 1,
      falsePositive: 26,
      aiFpHosts: 6,
    });
    expect(assessCheckAccuracy(entry, "critical", RULE).flagged).toBe(false);
  });

  it("sends a tied host to confirmed and decides a split by which side has more accounts", async () => {
    mockQuery.mockResolvedValue({
      rows: [
        row("tie--a", "https://one.example.test/", "false_positive"),
        row("tie--b", "https://one.example.test/", "confirmed"),
        row("tie--c", "https://two.example.test/", "false_positive"),
        row("tie--d", "https://two.example.test/", "false_positive"),
        row("tie--e", "https://two.example.test/", "confirmed"),
      ],
    });

    const entry = (await aggregateCheckAccuracy()).get("tie");

    expect(entry).toMatchObject({ confirmed: 1, falsePositive: 1 });
  });

  it("marks a check this release no longer emits as retired and never flags it", async () => {
    mockQuery.mockResolvedValue({
      rows: [
        ...hostsOf("frame-busting-header-only", "false_positive", 10),
        ...hostsOf("missing-hsts", "false_positive", 10),
      ],
    });

    const result = await aggregateCheckAccuracy();
    const retired = result.get("frame-busting-header-only")!;

    expect(retired.retired).toBe(true);
    expect(result.get("missing-hsts")?.retired).toBe(false);
    expect(assessCheckAccuracy(retired, "medium", RULE)).toMatchObject({
      flagged: false,
      neverConfirmed: false,
    });
  });

  it("does not flag a check until enough distinct accounts agree, whatever the sample size is set to", () => {
    const lowered = { thresholdPercent: 20, minSampleSize: 1 };
    expect(assessCheckAccuracy(counts(0, 2), "low", lowered).flagged).toBe(
      false,
    );
    expect(assessCheckAccuracy(counts(0, 3), "low", lowered).flagged).toBe(
      true,
    );
  });

  it("keeps different checks in separate buckets", async () => {
    mockQuery.mockResolvedValue({
      rows: [
        ...hostsOf("check-a", "confirmed", 1),
        ...hostsOf("check-b", "false_positive", 1),
      ],
    });

    const result = await aggregateCheckAccuracy();
    expect(result.get("check-a")?.falsePositiveRate).toBe(0);
    expect(result.get("check-b")?.falsePositiveRate).toBe(100);
  });

  it("returns an empty map when there is no feedback at all", async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    const result = await aggregateCheckAccuracy();
    expect(result.size).toBe(0);
  });

  it("groups a url that does not parse under its own text rather than dropping the verdict", async () => {
    mockQuery.mockResolvedValue({
      rows: [
        row("odd--a", "not a url", "confirmed"),
        row("odd--b", null, "confirmed"),
      ],
    });
    expect((await aggregateCheckAccuracy()).get("odd")?.confirmed).toBe(2);
  });

  it("rounds the false-positive rate to one decimal place", async () => {
    mockQuery.mockResolvedValue({
      rows: [
        ...hostsOf("flaky", "confirmed", 2, "human", "c"),
        ...hostsOf("flaky", "false_positive", 1, "human", "f"),
      ],
    });
    const result = await aggregateCheckAccuracy();
    // 1/3 = 33.333...% -> rounded to one decimal.
    expect(result.get("flaky")?.falsePositiveRate).toBe(33.3);
  });
});

describe("wilsonLowerBound", () => {
  it("ranks a single 100% report below a well-evidenced 60%", () => {
    // The whole point: raw rate says 100% > 60%, which put every n=1
    // report at the top of the admin panel.
    expect(wilsonLowerBound(1, 1)).toBeLessThan(wilsonLowerBound(6, 10));
  });

  it("rises with more of the same evidence", () => {
    expect(wilsonLowerBound(1, 1)).toBeLessThan(wilsonLowerBound(5, 5));
    expect(wilsonLowerBound(5, 5)).toBeLessThan(wilsonLowerBound(50, 50));
  });

  it("is zero with no samples and with no false positives", () => {
    expect(wilsonLowerBound(0, 0)).toBe(0);
    expect(wilsonLowerBound(0, 10)).toBe(0);
  });
});

describe("neverConfirmedFloor", () => {
  it("needs one report for critical and high, two otherwise", () => {
    expect(neverConfirmedFloor("critical")).toBe(1);
    expect(neverConfirmedFloor("high")).toBe(1);
    expect(neverConfirmedFloor("medium")).toBe(2);
    expect(neverConfirmedFloor("low")).toBe(2);
    expect(neverConfirmedFloor("info")).toBe(2);
    // Unknown severity gets the cautious floor, not the loud one.
    expect(neverConfirmedFloor(null)).toBe(2);
    expect(neverConfirmedFloor("bogus")).toBe(2);
  });
});

describe("assessCheckAccuracy", () => {
  it("leaves the configured threshold + sample-size rule exactly as it was", () => {
    // 20% of 5 hosts: the existing rule, still flagged.
    expect(assessCheckAccuracy(counts(4, 1), "low", RULE).flagged).toBe(true);
    // not_applicable is not a sample: six hosts answered, four of them applied.
    expect(assessCheckAccuracy(counts(3, 1, 2), "low", RULE).flagged).toBe(
      false,
    );
    // Same rate, one sample short.
    expect(assessCheckAccuracy(counts(3, 1), "low", RULE).flagged).toBe(false);
    // Enough samples, under the rate.
    expect(assessCheckAccuracy(counts(9, 1), "low", RULE).flagged).toBe(false);
  });

  it("surfaces a critical that has never been confirmed at a single report", () => {
    // The real case from production: credit-card-pattern, 0 confirmed,
    // 1 false positive. Invisible to the sample-size rule.
    const critical = assessCheckAccuracy(counts(0, 1), "critical", RULE);
    expect(critical.flagged).toBe(false);
    expect(critical.neverConfirmed).toBe(true);

    const high = assessCheckAccuracy(counts(0, 1), "high", RULE);
    expect(high.neverConfirmed).toBe(true);
  });

  it("does not surface a single unconfirmed report on a low check", () => {
    // This is the n=1 noise the floor exists to keep off the page.
    expect(assessCheckAccuracy(counts(0, 1), "low", RULE).neverConfirmed).toBe(
      false,
    );
    // Two reports and still never confirmed does surface, whatever the
    // severity: csp-incompatible-directives, 0 confirmed / 2 false.
    expect(assessCheckAccuracy(counts(0, 2), "low", RULE).neverConfirmed).toBe(
      true,
    );
  });

  it("never calls a check unconfirmed once someone has confirmed it", () => {
    expect(
      assessCheckAccuracy(counts(1, 9), "critical", RULE).neverConfirmed,
    ).toBe(false);
  });

  it("ranks a never-confirmed critical above a low check sitting at the old threshold", () => {
    // The exact inversion the flat rule produced: vary-header-missing
    // (low, 3 confirmed / 1 false / 5 total) was flagged, while
    // credit-card-pattern (critical, 0 confirmed / 1 false) was not even
    // visible.
    const criticalNeverConfirmed = assessCheckAccuracy(
      counts(0, 1),
      "critical",
      RULE,
    );
    const lowAtThreshold = assessCheckAccuracy(counts(4, 1), "low", RULE);
    expect(criticalNeverConfirmed.priority).toBeGreaterThan(
      lowAtThreshold.priority,
    );
  });

  it("ranks ten reports at 60% above one report at 100% at the same severity", () => {
    const evidenced = assessCheckAccuracy(counts(4, 6), "medium", RULE);
    const anecdote = assessCheckAccuracy(counts(0, 1), "medium", RULE);
    expect(evidenced.priority).toBeGreaterThan(anecdote.priority);
    // ...and the anecdote is still visible rather than sorted to zero.
    expect(anecdote.priority).toBeGreaterThan(0);
  });

  it("gives a clean check no priority at all", () => {
    expect(assessCheckAccuracy(counts(10, 0), "critical", RULE).priority).toBe(
      0,
    );
  });
});

describe("fetchCheckFeedbackVerdicts", () => {
  it("groups rows under the check id and truncates nothing that fits", async () => {
    mockQuery.mockResolvedValue({
      rows: [
        {
          id: 2,
          finding_id: "credit-card-pattern--aa",
          finding_url: "https://shop.example.com/orders/12345",
          verdict: "false_positive",
          notes: "  that is an order number, not a card  ",
          created_at: "2026-09-01T10:00:00Z",
        },
        {
          id: 1,
          finding_id: "other-check--bb",
          finding_url: "https://example.com/",
          verdict: "confirmed",
          notes: null,
          created_at: "2026-08-31T10:00:00Z",
        },
      ],
    });

    const result = await fetchCheckFeedbackVerdicts(
      ["credit-card-pattern", "other-check"],
      25,
    );
    expect(result.get("credit-card-pattern")).toEqual([
      {
        id: 2,
        checkId: "credit-card-pattern",
        findingUrl: "https://shop.example.com/orders/12345",
        verdict: "false_positive",
        notes: "that is an order number, not a card",
        createdAt: "2026-09-01T10:00:00.000Z",
      },
    ]);
    expect(result.get("other-check")?.[0].notes).toBe("");
  });

  it("caps each check independently so one noisy check cannot crowd out another", async () => {
    mockQuery.mockResolvedValue({
      rows: [
        ...Array.from({ length: 5 }, (_, i) => ({
          id: i + 10,
          finding_id: `noisy--${i}`,
          finding_url: "https://example.com/",
          verdict: "false_positive",
          notes: "",
          created_at: "2026-09-01T10:00:00Z",
        })),
        {
          id: 1,
          finding_id: "quiet--a",
          finding_url: "https://example.com/",
          verdict: "confirmed",
          notes: "",
          created_at: "2026-08-01T10:00:00Z",
        },
      ],
    });

    const result = await fetchCheckFeedbackVerdicts(["noisy", "quiet"], 2);
    expect(result.get("noisy")).toHaveLength(2);
    expect(result.get("quiet")).toHaveLength(1);
  });

  it("escapes LIKE metacharacters in a check id and keeps requested ids as keys", async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    await fetchCheckFeedbackVerdicts(["odd_check%name"], 10);
    const [, params] = mockQuery.mock.calls[0] as [string, unknown[]];
    expect(params[1]).toEqual([String.raw`odd\_check\%name--%`]);
  });

  it("does not touch the database when there is nothing to ask for", async () => {
    const result = await fetchCheckFeedbackVerdicts([], 25);
    expect(result.size).toBe(0);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("ignores rows whose real check id was not requested", async () => {
    // `a--b--c` extracts to `a--b`, which a naive `a--%` LIKE would also
    // match; the JS regroup is what keeps a neighbouring check's rows out.
    mockQuery.mockResolvedValue({
      rows: [
        {
          id: 1,
          finding_id: "a--b--c",
          finding_url: "https://example.com/",
          verdict: "confirmed",
          notes: "",
          created_at: "2026-09-01T10:00:00Z",
        },
      ],
    });
    const result = await fetchCheckFeedbackVerdicts(["a"], 25);
    expect(result.get("a")).toEqual([]);
  });
});
