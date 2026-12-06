/**
 * Route-level tests for GET /api/v3/admin/engine-feedback/checks: the
 * per-check false-positive-rate aggregation over scan_finding_feedback
 * (Admin > Engine Feedback panel, Piece 2 of the engine feedback/learning
 * loop feature).
 *
 * Auth goes through the shared requireAdmin() (lib/auth/authorization.ts),
 * which itself calls getSession() and a pool.query role lookup -- both
 * mocked here, the same "mock at the getSession/db boundary" approach
 * tests/app/api/v3/admin/error-logs/route.test.ts uses. getSetting and
 * getCheckDef are mocked at their own module boundaries so this file
 * doesn't depend on the real settings table or the full check registry.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

const SETTING_DEFAULTS: Record<string, number> = {
  ENGINE_FEEDBACK_NOISE_THRESHOLD_PERCENT: 20,
  ENGINE_FEEDBACK_MIN_SAMPLE_SIZE: 5,
};
const mockGetSetting = vi.fn();
vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: (...args: unknown[]) => mockGetSetting(...args),
}));

const mockGetCheckDef = vi.fn();
vi.mock("@/lib/scanner/registry", () => ({
  getCheckDef: (...args: unknown[]) => mockGetCheckDef(...args),
}));

const { GET } = await import("@/app/api/v3/admin/engine-feedback/checks/route");

let nextReporter = 1;
let nextHost = 1;

/** `n` hosts of one check, each with one verdict from an account of its own. */
function hosts(checkId: string, verdict: string, n: number) {
  return Array.from({ length: n }, () => {
    const host = nextHost++;
    return {
      finding_id: `${checkId}--h${host}`,
      finding_url: `https://h${host}.example.test/`,
      verdict,
      source: "human",
      user_ids: [nextReporter++],
      row_count: 1,
    };
  });
}

function withAdmin(userId = 7, role = "admin") {
  mockGetSession.mockResolvedValue({ userId });
  mockQuery.mockResolvedValueOnce({ rows: [{ id: userId, role }] });
}

beforeEach(() => {
  mockQuery.mockReset();
  // The evidence query after the aggregate: no rows unless a test queues them.
  mockQuery.mockResolvedValue({ rows: [] });
  mockGetSession.mockReset();
  mockGetSetting.mockReset();
  mockGetSetting.mockImplementation(
    async (key: string) => SETTING_DEFAULTS[key],
  );
  mockGetCheckDef.mockReset();
  mockGetCheckDef.mockReturnValue(undefined);
});

describe("GET /api/v3/admin/engine-feedback/checks", () => {
  it("requires a session", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await GET();
    expect(res.status).toBe(403);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a caller below admin (e.g. support)", async () => {
    mockGetSession.mockResolvedValue({ userId: 3 });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 3, role: "support" }] });
    const res = await GET();
    expect(res.status).toBe(403);
  });

  it("groups feedback by finding_id's checkId (everything before the last --) and sums verdicts", async () => {
    withAdmin();
    mockQuery.mockResolvedValueOnce({
      rows: [
        ...hosts("cors-wildcard", "false_positive", 3),
        ...hosts("cors-wildcard", "confirmed", 2),
        ...hosts("cors-wildcard", "not_applicable", 1),
        ...hosts("hsts-missing", "confirmed", 4),
      ],
    });
    mockGetCheckDef.mockImplementation((id: string) =>
      id === "cors-wildcard"
        ? { title: "CORS Wildcard", category: "headers", severity: "medium" }
        : { title: "HSTS Missing", category: "headers", severity: "high" },
    );

    const res = await GET();
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.checks).toHaveLength(2);

    const cors = json.checks.find(
      (c: { checkId: string }) => c.checkId === "cors-wildcard",
    );
    expect(cors).toMatchObject({
      title: "CORS Wildcard",
      category: "headers",
      severity: "medium",
      confirmed: 2,
      falsePositive: 3,
      notApplicable: 1,
      total: 5,
    });
    // not_applicable is outside the denominator: 3 of 5 hosts = 60%
    expect(cors.falsePositiveRate).toBe(60);

    const hsts = json.checks.find(
      (c: { checkId: string }) => c.checkId === "hsts-missing",
    );
    expect(hsts.total).toBe(4);
    expect(hsts.falsePositiveRate).toBe(0);
  });

  it("flags a check only when it clears BOTH the threshold and the minimum sample size", async () => {
    withAdmin();
    mockGetSetting.mockImplementation(async (key: string) =>
      key === "ENGINE_FEEDBACK_NOISE_THRESHOLD_PERCENT" ? 20 : 5,
    );
    mockQuery.mockResolvedValueOnce({
      rows: [
        // 1 sample, 100% false positive -- below the minimum sample size,
        // must NOT be flagged despite a high rate.
        ...hosts("low-sample", "false_positive", 1),
        // 5 samples, 40% false positive -- clears both, must be flagged.
        ...hosts("noisy-check", "false_positive", 2),
        ...hosts("noisy-check", "confirmed", 3),
      ],
    });

    const res = await GET();
    const json = await res.json();
    const lowSample = json.checks.find(
      (c: { checkId: string }) => c.checkId === "low-sample",
    );
    const noisy = json.checks.find(
      (c: { checkId: string }) => c.checkId === "noisy-check",
    );
    expect(lowSample.flagged).toBe(false);
    expect(noisy.flagged).toBe(true);
    expect(json.thresholdPercent).toBe(20);
    expect(json.minSampleSize).toBe(5);
  });

  it("resolves an async-* check id through the async catalog, not the JSON registry", async () => {
    // The regression: async findings get ids derived from their title
    // (`async-<slug>`), which are in no checks-data JSON, so getCheckDef
    // returned undefined and ~25 rows rendered "Category: Unknown,
    // Severity: Unknown". getAsyncCheckDef is deliberately NOT mocked in
    // this file, so this asserts against the real catalog.
    withAdmin();
    mockQuery.mockResolvedValueOnce({
      rows: [
        ...hosts("async-missing-spf-record", "false_positive", 1),
        ...hosts("async-missing-spf-record", "confirmed", 2),
      ],
    });
    mockGetCheckDef.mockReturnValue(undefined);

    const res = await GET();
    const json = await res.json();
    expect(json.checks[0]).toMatchObject({
      checkId: "async-missing-spf-record",
      title: "Missing SPF Record",
      category: "configuration",
      severity: "medium",
    });
  });

  it("falls back to the raw checkId as the title when the registry has no matching check", async () => {
    withAdmin();
    mockQuery.mockResolvedValueOnce({
      rows: [...hosts("retired-check", "confirmed", 1)],
    });
    mockGetCheckDef.mockReturnValue(undefined);

    const res = await GET();
    const json = await res.json();
    expect(json.checks[0]).toMatchObject({
      checkId: "retired-check",
      title: "retired-check",
      category: null,
      severity: null,
    });
  });

  it("sorts checks by how much evidence backs the complaint, not by raw rate", async () => {
    withAdmin();
    mockQuery.mockResolvedValueOnce({
      rows: [
        ...hosts("a", "confirmed", 10),
        ...hosts("a", "false_positive", 1),
        ...hosts("b", "false_positive", 9),
        ...hosts("b", "confirmed", 1),
      ],
    });

    const res = await GET();
    const json = await res.json();
    expect(json.checks.map((c: { checkId: string }) => c.checkId)).toEqual([
      "b",
      "a",
    ]);
  });

  it("puts a never-confirmed critical above a low check sitting at the old threshold", async () => {
    // The inversion the owner hit: vary-header-missing (low, 4 confirmed
    // / 1 false, 5 hosts) was the flagged row, while credit-card-pattern
    // (critical, 0 confirmed / 1 false) was not shown at all because n=1
    // is under the sample floor.
    withAdmin();
    mockQuery.mockResolvedValueOnce({
      rows: [
        ...hosts("vary-header-missing", "confirmed", 4),
        ...hosts("vary-header-missing", "false_positive", 1),
        ...hosts("vary-header-missing", "not_applicable", 1),
        ...hosts("credit-card-pattern", "false_positive", 1),
      ],
    });
    mockGetCheckDef.mockImplementation((id: string) =>
      id === "credit-card-pattern"
        ? {
            title: "Credit card pattern",
            category: "secrets-extended",
            severity: "critical",
          }
        : {
            title: "Vary header missing",
            category: "headers",
            severity: "low",
          },
    );

    const res = await GET();
    const json = await res.json();
    expect(json.checks.map((c: { checkId: string }) => c.checkId)).toEqual([
      "credit-card-pattern",
      "vary-header-missing",
    ]);

    const card = json.checks[0];
    const vary = json.checks[1];
    // The configured threshold rule is untouched: it still flags the low
    // check and still cannot see the critical one.
    expect(vary.flagged).toBe(true);
    expect(card.flagged).toBe(false);
    // The new rule is what makes the critical visible.
    expect(card.neverConfirmed).toBe(true);
    expect(vary.neverConfirmed).toBe(false);
  });

  it("counts human and AI rows, hosts and false-positive hosts, and marks retired ids", async () => {
    withAdmin();
    // Human verdicts by account: the existing aggregate.
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          finding_id: "frame-busting-header-only--a",
          verdict: "false_positive",
          user_ids: reporters(2),
        },
        {
          finding_id: "cors-wildcard--a",
          verdict: "false_positive",
          user_ids: reporters(1),
        },
      ],
    });
    // Evidence by (finding, author, verdict, host).
    const row = (
      finding_id: string,
      source: string,
      verdict: string,
      host: string,
      n: number,
    ) => ({ finding_id, source, verdict, host, n });
    mockQuery.mockResolvedValueOnce({
      rows: [
        row("cors-wildcard--a", "human", "false_positive", "a.example", 5),
        row("cors-wildcard--b", "human", "false_positive", "b.example", 1),
        row("cors-wildcard--c", "human", "confirmed", "b.example", 1),
        row("cors-wildcard--d", "human", "not_applicable", "c.example", 2),
        row("cors-wildcard--e", "ai", "false_positive", "d.example", 7),
        row(
          "frame-busting-header-only--a",
          "human",
          "false_positive",
          "a.example",
          2,
        ),
      ],
    });

    const res = await GET();
    const json = await res.json();
    const byId = Object.fromEntries(
      json.checks.map((c: { checkId: string }) => [c.checkId, c]),
    );
    // a.example votes FP; b.example is a tie (1 vs 1) so it does not; c.example
    // only said not applicable. The AI host is not counted.
    expect(byId["cors-wildcard"]).toMatchObject({
      humanRows: 9,
      aiRows: 7,
      distinctHosts: 3,
      fpHosts: 1,
      retired: false,
    });
    expect(byId["frame-busting-header-only"]).toMatchObject({
      retired: true,
      distinctHosts: 1,
      fpHosts: 1,
    });
  });

  it("lists a check only the AI verifier has weighed in on, with no human counts", async () => {
    withAdmin();
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          finding_id: "ai-only-check--a",
          source: "ai",
          verdict: "false_positive",
          host: "x.example",
          n: 4,
        },
      ],
    });

    const res = await GET();
    const json = await res.json();
    expect(json.checks).toHaveLength(1);
    expect(json.checks[0]).toMatchObject({
      checkId: "ai-only-check",
      total: 0,
      falsePositiveRate: 0,
      flagged: false,
      neverConfirmed: false,
      humanRows: 0,
      aiRows: 4,
      distinctHosts: 0,
      fpHosts: 0,
    });
  });

  it("returns a graceful 500 when the query fails", async () => {
    withAdmin();
    mockQuery.mockRejectedValueOnce(new Error("db exploded"));
    const res = await GET();
    expect(res.status).toBe(500);
  });

  it("answers 500 rather than throwing when the settings read fails before the query", async () => {
    // The two getSetting reads sit outside the route's own try/catch. Wrapping
    // the handler in withErrorHandling is what turns that into a response.
    withAdmin();
    // By key: the first getSetting call belongs to the auth check, not the route.
    mockGetSetting.mockImplementation(async (key: string) => {
      if (key === "ENGINE_FEEDBACK_NOISE_THRESHOLD_PERCENT")
        throw new Error("settings table missing");
      return SETTING_DEFAULTS[key];
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await GET();
      expect(res.status).toBe(500);
    } finally {
      errorSpy.mockRestore();
    }
  });
});
