/**
 * The result benchmark: never below 100 hosts, a sample size rounded down to
 * 50, a percentile only for a complete scan of the whole site, and one query
 * per six hours. Which rows the SQL picks is
 * tests/integration/benchmark-distribution.test.ts.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const {
  placeOnDistribution,
  benchmarkScore,
  benchmarkForScan,
  scoreDistribution,
  BENCHMARK_DISTRIBUTION_SQL,
  BENCHMARK_REFRESH_MS,
  __resetBenchmarkCacheForTests,
} = await import("@/lib/scanner/benchmark");

const { PUBLIC_HOST_SQL } = await import("@/lib/database/sql-fragments");

const range = (n: number) => Array.from({ length: n }, (_, i) => i / 10);

const complete = (dangerScore: number) => ({
  status: "completed",
  // Version 4 changed the letter only, so a version 3 score still counts.
  result_meta: { dangerScore, checksRun: 300, scoreVersion: 3 },
});

beforeEach(() => {
  mockQuery.mockReset();
  __resetBenchmarkCacheForTests();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("placeOnDistribution", () => {
  it("says nothing below 100 hosts", () => {
    expect(placeOnDistribution(0, range(99))).toEqual({ available: false });
    expect(placeOnDistribution(0, range(100)).available).toBe(true);
  });

  it("rounds the sample down to the nearest 50", () => {
    expect(placeOnDistribution(0, range(149))).toMatchObject({ sample: 100 });
    expect(placeOnDistribution(0, range(150))).toMatchObject({ sample: 150 });
    expect(placeOnDistribution(0, range(1234))).toMatchObject({
      sample: 1200,
    });
  });

  it("counts only strictly riskier sites, as a whole percent rounded down", () => {
    const sorted = [...Array(50).fill(2), ...Array(53).fill(7)];
    // 53 of 103 score higher than 2: 51.45%.
    expect(placeOnDistribution(2, sorted)).toEqual({
      available: true,
      betterThan: 51,
      sample: 100,
    });
    expect(placeOnDistribution(7, sorted)).toMatchObject({ betterThan: 0 });
    expect(placeOnDistribution(0, sorted)).toMatchObject({ betterThan: 100 });
  });
});

describe("benchmarkScore", () => {
  it("takes the score of a complete scan", () => {
    expect(benchmarkScore(complete(3.5))).toBe(3.5);
  });

  it.each([
    ["still running", { status: "running", result_meta: { dangerScore: 1 } }],
    [
      "incomplete",
      {
        status: "completed",
        result_meta: { dangerScore: 1, incomplete: ["tls"] },
      },
    ],
    [
      "a subset of scanners",
      {
        status: "completed",
        result_meta: { dangerScore: 1, scanners: ["headers"] },
      },
    ],
    [
      "a crawl roll-up",
      { status: "completed", result_meta: { dangerScore: 1, crawl: {} } },
    ],
    [
      "unreachable",
      {
        status: "completed",
        result_meta: { dangerScore: 1, pageUnreachable: {} },
      },
    ],
    ["unscored", { status: "completed", result_meta: { checksRun: 3 } }],
    [
      "graded by the curve before score versions",
      { status: "completed", result_meta: { dangerScore: 1 } },
    ],
    [
      "graded by another curve",
      { status: "completed", result_meta: { dangerScore: 1, scoreVersion: 1 } },
    ],
    ["a crawl page", { ...complete(1), crawl_parent_id: 4 }],
    ["a repo scan", { ...complete(1), scan_type: "github" }],
    ["a signed-in scan", { ...complete(1), authenticated: true }],
  ])("refuses a scan that is %s", (_label, scan) => {
    expect(benchmarkScore(scan)).toBeNull();
  });
});

describe("BENCHMARK_DISTRIBUTION_SQL", () => {
  it("groups by the host the public report uses, so www and the bare name are one site", () => {
    expect(BENCHMARK_DISTRIBUTION_SQL).toContain(PUBLIC_HOST_SQL);
  });

  it("leaves out signed-in scans, which grade the surface behind a login", () => {
    expect(BENCHMARK_DISTRIBUTION_SQL).toContain("authenticated IS NOT TRUE");
  });

  it("samples only scores from the current grade curve, so a percentile never mixes curves", () => {
    expect(BENCHMARK_DISTRIBUTION_SQL).toContain(
      "result_meta->'scoreVersion' >= '3'::jsonb",
    );
  });
});

describe("benchmarkForScan", () => {
  it("answers available: false for a partial scan without querying", async () => {
    const result = await benchmarkForScan({
      status: "completed",
      result_meta: { dangerScore: 1, incomplete: ["dns"] },
    });
    expect(result).toEqual({ available: false });
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("places a complete scan on the distribution", async () => {
    mockQuery.mockResolvedValue({
      rows: range(200)
        .reverse()
        .map((score) => ({ score })),
    });
    expect(await benchmarkForScan(complete(10))).toEqual({
      available: true,
      betterThan: 49,
      sample: 200,
    });
  });
});

describe("benchmarkForScan by the profile a scan was graded under", () => {
  const sample = (score: number, type: string | null, label = "high") => ({
    score,
    target_type: type,
    target_label: type ? label : null,
    target_source: type ? "detected" : null,
  });
  // 100 websites that all scored 9 and 100 sure APIs that all scored 1.
  const rows = [
    ...Array.from({ length: 100 }, () => sample(9, "website")),
    ...Array.from({ length: 100 }, () => sample(1, "rest-api")),
  ];
  const scan = (type: string, label: string, source = "detected") => ({
    ...complete(5),
    target_type: type,
    result_meta: {
      ...complete(5).result_meta,
      target: { type, label, source },
    },
  });

  it("ranks a sure API only against APIs", async () => {
    mockQuery.mockResolvedValue({ rows });
    expect(await benchmarkForScan(scan("rest-api", "high"))).toEqual({
      available: true,
      betterThan: 0,
      sample: 100,
    });
  });

  it("ranks an API a person chose with the APIs", async () => {
    mockQuery.mockResolvedValue({ rows });
    expect(
      await benchmarkForScan(scan("rest-api", "high", "user")),
    ).toMatchObject({ betterThan: 0, sample: 100 });
  });

  // A medium API ran the full website profile, so its score is a website's.
  it("ranks a medium-confidence API, graded as a site, against sites", async () => {
    mockQuery.mockResolvedValue({ rows });
    expect(await benchmarkForScan(scan("rest-api", "medium"))).toEqual({
      available: true,
      betterThan: 100,
      sample: 100,
    });
  });

  it("ranks a website, reading the type from result_meta when the column is not there", async () => {
    mockQuery.mockResolvedValue({ rows });
    expect(
      await benchmarkForScan({
        status: "completed",
        result_meta: {
          ...complete(5).result_meta,
          target: { type: "website", label: "high", source: "detected" },
        },
      }),
    ).toEqual({ available: true, betterThan: 100, sample: 100 });
  });

  // All of these are graded with the full profile, so they are one group
  // and do not each wait for their own hundred hosts.
  it("pools every kind graded as a website: single-page apps, static sites, unknown, medium APIs and unclassified rows", async () => {
    mockQuery.mockResolvedValue({
      rows: [
        ...Array.from({ length: 20 }, () => sample(9, "spa")),
        ...Array.from({ length: 20 }, () => sample(9, "static-site")),
        ...Array.from({ length: 20 }, () => sample(9, "unknown")),
        ...Array.from({ length: 20 }, () => sample(9, "rest-api", "medium")),
        ...Array.from({ length: 20 }, () => sample(9, null)),
      ],
    });
    expect(await benchmarkForScan(complete(5))).toEqual({
      available: true,
      betterThan: 100,
      sample: 100,
    });
  });

  it("selects the type, its label and its source with each sample", () => {
    expect(BENCHMARK_DISTRIBUTION_SQL).toMatch(
      /host, score, target_type, target_label, target_source FROM/,
    );
  });
});

describe("scoreDistribution", () => {
  it("queries at most once every six hours, and shares a query in flight", async () => {
    vi.useFakeTimers();
    mockQuery.mockResolvedValue({ rows: [{ score: 2 }, { score: 1 }] });

    const [a, b] = await Promise.all([
      scoreDistribution(),
      scoreDistribution(),
    ]);
    expect(a).toEqual([1, 2]);
    expect(b).toBe(a);
    expect(mockQuery).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(BENCHMARK_REFRESH_MS - 1);
    await scoreDistribution();
    expect(mockQuery).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    await scoreDistribution();
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it("does not cache a failed query", async () => {
    mockQuery.mockRejectedValueOnce(new Error("db down"));
    await expect(scoreDistribution()).rejects.toThrow("db down");
    mockQuery.mockResolvedValue({ rows: [{ score: 1 }] });
    expect(await scoreDistribution()).toEqual([1]);
  });
});
