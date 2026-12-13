/**
 * Tests for lib/scanner/regression-alert.ts -- the diff that decides
 * whether execute-scan.ts / execute-crawl-scan.ts should send the
 * critical/high findings email.
 *
 * Before this module existed, that email fired on every single run where
 * summary.critical > 0 || summary.high > 0, with no comparison against the
 * previous scan -- a persistent finding on an hourly schedule would
 * re-alert every hour forever. This suite proves: a genuinely new
 * critical/high finding triggers the alert; a repeat of one already seen
 * does not; a finding marked false_positive is excluded from both "new"
 * and "still outstanding"; and the first scan ever for a URL (no previous
 * row) treats every current critical/high finding as new.
 *
 * Mocked at the database boundary (pool.query); the diff logic itself
 * (lib/scanner/finding-diff.ts) runs for real.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { Vulnerability } from "@/lib/scanner/types";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const { checkForNewCriticalOrHighFindings } =
  await import("@/lib/scanner/regression-alert");
const { HUMAN_FEEDBACK_SQL } = await import("@/lib/scanner/feedback-source");
const { generateId, hitDistinguisher, legacyFindingId } =
  await import("@/lib/scanner/_helpers");

function finding(overrides: Partial<Vulnerability> = {}): Vulnerability {
  return {
    id: "check--urlhash",
    title: "Some finding",
    severity: "high",
    category: "headers",
    description: "d",
    evidence: "e",
    riskImpact: "r",
    explanation: "x",
    fixSteps: [],
    codeExamples: [],
    ...overrides,
  };
}

/**
 * Route calls by SQL shape: the previous-scan lookup, the false-positive
 * feedback lookup, and the remediation lookup that decides whether the user
 * has already accepted the risk.
 */
function installQueryMock({
  previousFindings = null as Vulnerability[] | null,
  previousUrl = undefined as string | undefined,
  suppressedFindingIds = [] as string[],
  triagedFindingIds = [] as string[],
  triageQueryThrows = false,
  previousResultMeta = undefined as unknown,
} = {}) {
  mockQuery.mockImplementation(async (sql: string) => {
    if (sql.includes("FROM scan_history")) {
      return {
        rows:
          previousFindings === null
            ? []
            : [
                {
                  id: 1,
                  ...(previousUrl === undefined ? {} : { url: previousUrl }),
                  findings: JSON.stringify(previousFindings),
                  ...(previousResultMeta === undefined
                    ? {}
                    : { result_meta: previousResultMeta }),
                },
              ],
      };
    }
    if (sql.includes("FROM scan_finding_feedback")) {
      return {
        rows: suppressedFindingIds.map((finding_id) => ({ finding_id })),
      };
    }
    if (sql.includes("FROM finding_remediation")) {
      if (triageQueryThrows) {
        throw new Error('relation "finding_remediation" does not exist');
      }
      return { rows: triagedFindingIds.map((finding_id) => ({ finding_id })) };
    }
    return { rows: [] };
  });
}

beforeEach(() => {
  mockQuery.mockReset();
});

describe("checkForNewCriticalOrHighFindings", () => {
  it("diffs against a previous scan that is not one of a crawl's page rows", async () => {
    // A crawl's start-page row has the crawl's url and timestamp, so reading
    // it as "the previous scan" made every crawl diff against itself and
    // alert on every host-level high finding. Which rows that query returns
    // is proven in tests/integration/crawl-regression.test.ts.
    installQueryMock({ previousFindings: [] });
    await checkForNewCriticalOrHighFindings({
      userId: 1,
      url: "https://example.com/",
      scanId: 99,
      currentFindings: [],
    });
    const lookup = mockQuery.mock.calls.find(([sql]) =>
      (sql as string).includes("FROM scan_history"),
    );
    expect(lookup?.[0]).toContain("crawl_parent_id IS NULL");
  });

  it("flags a critical/high finding not present in the previous scan as new", async () => {
    const previous = [finding({ id: "old--x", severity: "high" })];
    installQueryMock({ previousFindings: previous });

    const current = [
      finding({ id: "old--x", severity: "high" }), // unchanged
      finding({ id: "new--x", title: "New issue", severity: "critical" }),
    ];

    const result = await checkForNewCriticalOrHighFindings({
      userId: 1,
      url: "https://example.com",
      scanId: 99,
      currentFindings: current,
    });

    expect(result.hasNewCriticalOrHigh).toBe(true);
    expect(result.newFindings.map((f) => f.id)).toEqual(["new--x"]);
    expect(result.outstandingFindings.map((f) => f.id)).toEqual(["old--x"]);
  });

  it("does not re-alert for a finding that persisted unchanged from the previous scan", async () => {
    const persistent = finding({ id: "persistent--x", severity: "high" });
    installQueryMock({ previousFindings: [persistent] });

    const result = await checkForNewCriticalOrHighFindings({
      userId: 1,
      url: "https://example.com",
      scanId: 99,
      currentFindings: [persistent],
    });

    // This is the core regression this module fixes: a persistent finding
    // must not re-trigger the alert on every subsequent scan.
    expect(result.hasNewCriticalOrHigh).toBe(false);
    expect(result.newFindings).toEqual([]);
    expect(result.outstandingFindings.map((f) => f.id)).toEqual([
      "persistent--x",
    ]);
  });

  it("ignores medium/low/info findings even when new", async () => {
    installQueryMock({ previousFindings: [] });

    const result = await checkForNewCriticalOrHighFindings({
      userId: 1,
      url: "https://example.com",
      scanId: 99,
      currentFindings: [
        finding({ id: "med--x", severity: "medium" }),
        finding({ id: "low--x", severity: "low" }),
        finding({ id: "info--x", severity: "info" }),
      ],
    });

    expect(result.hasNewCriticalOrHigh).toBe(false);
    expect(result.newFindings).toEqual([]);
  });

  it("treats every current critical/high finding as new on the first scan ever (no previous row)", async () => {
    installQueryMock({ previousFindings: null });

    const result = await checkForNewCriticalOrHighFindings({
      userId: 1,
      url: "https://example.com",
      scanId: 1,
      currentFindings: [finding({ id: "first--x", severity: "critical" })],
    });

    expect(result.hasNewCriticalOrHigh).toBe(true);
    expect(result.newFindings.map((f) => f.id)).toEqual(["first--x"]);
  });

  it("excludes a finding marked false_positive from 'new', even though it never appeared before", async () => {
    installQueryMock({
      previousFindings: [],
      suppressedFindingIds: ["suppressed--x"],
    });

    const result = await checkForNewCriticalOrHighFindings({
      userId: 1,
      url: "https://example.com",
      scanId: 1,
      currentFindings: [
        finding({ id: "suppressed--x", severity: "critical" }),
        finding({ id: "real--x", severity: "critical" }),
      ],
    });

    expect(result.hasNewCriticalOrHigh).toBe(true);
    expect(result.newFindings.map((f) => f.id)).toEqual(["real--x"]);
  });

  it("excludes a finding marked false_positive from 'still outstanding' too", async () => {
    const suppressed = finding({ id: "suppressed--x", severity: "high" });
    installQueryMock({
      previousFindings: [suppressed],
      suppressedFindingIds: ["suppressed--x"],
    });

    const result = await checkForNewCriticalOrHighFindings({
      userId: 1,
      url: "https://example.com",
      scanId: 1,
      currentFindings: [suppressed],
    });

    expect(result.hasNewCriticalOrHigh).toBe(false);
    expect(result.outstandingFindings).toEqual([]);
  });

  // ── Severity escalation (AUDIT-009#regression-01) ───────────────────────
  //
  // The finding id is <checkId>--<urlHash> with no severity component, and
  // several checks pick their severity per run. An id-only diff therefore
  // filed a finding that climbed from medium to high under "unchanged" and
  // never alerted, which is exactly the event the feature exists to report.

  it("treats a finding that escalated into high since the last scan as new", async () => {
    const before = finding({ id: "cookie--x", severity: "medium" });
    const after = finding({ id: "cookie--x", severity: "high" });
    installQueryMock({ previousFindings: [before] });

    const result = await checkForNewCriticalOrHighFindings({
      userId: 1,
      url: "https://example.com",
      scanId: 2,
      currentFindings: [after],
    });

    expect(result.hasNewCriticalOrHigh).toBe(true);
    expect(result.newFindings.map((f) => f.id)).toEqual(["cookie--x"]);
    // Reported once, as new -- not also as "still outstanding".
    expect(result.outstandingFindings).toEqual([]);
  });

  it("does not re-alert a finding that was already high last scan", async () => {
    const same = finding({ id: "cookie--x", severity: "high" });
    installQueryMock({ previousFindings: [same] });

    const result = await checkForNewCriticalOrHighFindings({
      userId: 1,
      url: "https://example.com",
      scanId: 2,
      currentFindings: [same],
    });

    expect(result.hasNewCriticalOrHigh).toBe(false);
    expect(result.outstandingFindings.map((f) => f.id)).toEqual(["cookie--x"]);
  });

  it("does not alert on a finding that dropped out of critical/high", async () => {
    installQueryMock({
      previousFindings: [finding({ id: "cookie--x", severity: "high" })],
    });

    const result = await checkForNewCriticalOrHighFindings({
      userId: 1,
      url: "https://example.com",
      scanId: 2,
      currentFindings: [finding({ id: "cookie--x", severity: "medium" })],
    });

    expect(result.hasNewCriticalOrHigh).toBe(false);
    expect(result.newFindings).toEqual([]);
  });

  it("only lets a verdict a person gave suppress the alert", async () => {
    installQueryMock();

    await checkForNewCriticalOrHighFindings({
      userId: 1,
      url: "https://example.com",
      scanId: 99,
      currentFindings: [],
    });

    const sql = mockQuery.mock.calls
      .map(([query]) => String(query))
      .find((query) => query.includes("FROM scan_finding_feedback"));
    expect(sql).toContain(HUMAN_FEEDBACK_SQL);
  });

  it("keeps an escalated finding suppressed when the user marked it a false positive", async () => {
    installQueryMock({
      previousFindings: [finding({ id: "cookie--x", severity: "medium" })],
      suppressedFindingIds: ["cookie--x"],
    });

    const result = await checkForNewCriticalOrHighFindings({
      userId: 1,
      url: "https://example.com",
      scanId: 2,
      currentFindings: [finding({ id: "cookie--x", severity: "high" })],
    });

    expect(result.hasNewCriticalOrHigh).toBe(false);
    expect(result.newFindings).toEqual([]);
    expect(result.outstandingFindings).toEqual([]);
  });

  // ── Remediation triage ──────────────────────────────────────────────────
  //
  // finding_remediation carried "accepted risk" and "won't fix" and this diff
  // never read it, so a critical the user had explicitly accepted re-emailed
  // them on every scheduled run: the exact repeat-notification problem this
  // module was written to end, one level up.

  it("does not alert on a new critical the user has accepted the risk of", async () => {
    installQueryMock({
      previousFindings: [],
      triagedFindingIds: ["accepted--x"],
    });

    const result = await checkForNewCriticalOrHighFindings({
      userId: 1,
      url: "https://example.com",
      scanId: 1,
      currentFindings: [
        finding({ id: "accepted--x", severity: "critical" }),
        finding({ id: "real--x", severity: "critical" }),
      ],
    });

    expect(result.newFindings.map((f) => f.id)).toEqual(["real--x"]);
  });

  it("drops a won't-fix finding from 'still outstanding' too", async () => {
    const wontFix = finding({ id: "wontfix--x", severity: "high" });
    installQueryMock({
      previousFindings: [wontFix],
      triagedFindingIds: ["wontfix--x"],
    });

    const result = await checkForNewCriticalOrHighFindings({
      userId: 1,
      url: "https://example.com",
      scanId: 2,
      currentFindings: [wontFix],
    });

    expect(result.hasNewCriticalOrHigh).toBe(false);
    expect(result.outstandingFindings).toEqual([]);
  });

  it("still alerts on a finding the user marked FIXED but that is still detected", async () => {
    // The one case where the scanner and the user disagree. Silencing it
    // would hide a regression, so 'fixed' is deliberately not a suppressor.
    installQueryMock({ previousFindings: [], triagedFindingIds: [] });

    const result = await checkForNewCriticalOrHighFindings({
      userId: 1,
      url: "https://example.com",
      scanId: 1,
      currentFindings: [finding({ id: "fixed--x", severity: "critical" })],
    });

    expect(result.hasNewCriticalOrHigh).toBe(true);
  });

  it("only asks the remediation table for the statuses that mean 'decided'", async () => {
    installQueryMock({ previousFindings: [] });

    await checkForNewCriticalOrHighFindings({
      userId: 7,
      url: "https://example.com/",
      scanId: 42,
      currentFindings: [],
    });

    const call = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("FROM finding_remediation"),
    );
    expect(call).toBeDefined();
    const [sql, params] = call!;
    expect(sql).toContain("'accepted_risk'");
    expect(sql).toContain("'wont_fix'");
    expect(sql).not.toContain("'fixed'");
    // Both stored spellings of the root: rows from before canonical URLs hold
    // it without the slash.
    expect(params).toEqual([
      7,
      ["https://example.com/", "https://example.com"],
    ]);
  });

  it("keeps alerting when the remediation table is missing", async () => {
    // The table postdates this module. A deployment that has not migrated
    // must keep the alerts it had, not lose them to a failed lookup.
    installQueryMock({ previousFindings: [], triageQueryThrows: true });

    const result = await checkForNewCriticalOrHighFindings({
      userId: 1,
      url: "https://example.com",
      scanId: 1,
      currentFindings: [finding({ id: "real--x", severity: "critical" })],
    });

    expect(result.hasNewCriticalOrHigh).toBe(true);
  });

  it("scopes the previous-scan lookup to the same user, URL, and status='completed', excluding the current scan id", async () => {
    installQueryMock({ previousFindings: [] });

    await checkForNewCriticalOrHighFindings({
      userId: 7,
      url: "https://example.com/",
      scanId: 42,
      currentFindings: [],
    });

    const call = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("FROM scan_history"),
    );
    expect(call).toBeDefined();
    const [sql, params] = call!;
    expect(sql).toContain("status = 'completed'");
    expect(sql).toContain("id != $3");
    expect(params).toEqual([
      7,
      ["https://example.com/", "https://example.com"],
      42,
    ]);
  });
  // A scan stored before canonical URLs is the previous scan of the same site
  // (it is found by every stored spelling), but its findings carry ids hashed
  // from the old spelling. Diffing those by id against today's called every
  // finding new, so the first rescan of a site typed as a bare host mailed
  // all of its critical and high findings again.
  describe("a previous scan stored before canonical URLs", () => {
    const OLD_URL = "https://example.com";
    const NEW_URL = "https://example.com/";

    it("is the same set of findings as an identical rescan, not a new one", async () => {
      const before = finding({
        id: legacyFindingId("hsts-missing", OLD_URL),
        severity: "high",
      });
      installQueryMock({ previousFindings: [before], previousUrl: OLD_URL });

      const result = await checkForNewCriticalOrHighFindings({
        userId: 1,
        url: NEW_URL,
        scanId: 99,
        currentFindings: [
          { ...before, id: generateId("hsts-missing", NEW_URL) },
        ],
      });

      expect(result.hasNewCriticalOrHigh).toBe(false);
      expect(result.newFindings).toEqual([]);
      expect(result.outstandingFindings.map((f) => f.id)).toEqual([
        generateId("hsts-missing", NEW_URL),
      ]);
    });

    it("matches a multi-hit finding by the hit its old id never folded in", async () => {
      const check = "page-outdated-vulnerable-library";
      const excerpts = [{ label: "script", value: "/js/jquery-1.8.3.js" }];
      const before = finding({
        id: legacyFindingId(check, OLD_URL),
        severity: "high",
        evidence: "jQuery 1.8.3",
        evidenceExcerpts: excerpts,
      });
      installQueryMock({ previousFindings: [before], previousUrl: OLD_URL });

      const result = await checkForNewCriticalOrHighFindings({
        userId: 1,
        url: NEW_URL,
        scanId: 99,
        currentFindings: [
          {
            ...before,
            id: generateId(
              check,
              NEW_URL,
              hitDistinguisher({ excerpts, evidence: before.evidence }),
            ),
          },
        ],
      });

      expect(result.newFindings).toEqual([]);
      expect(result.outstandingFindings).toHaveLength(1);
    });

    it("still reports a finding the old scan did not have", async () => {
      installQueryMock({
        previousFindings: [
          finding({ id: legacyFindingId("hsts-missing", OLD_URL) }),
        ],
        previousUrl: OLD_URL,
      });

      const result = await checkForNewCriticalOrHighFindings({
        userId: 1,
        url: NEW_URL,
        scanId: 99,
        currentFindings: [
          finding({ id: generateId("hsts-missing", NEW_URL) }),
          finding({
            id: generateId("csp-missing", NEW_URL),
            severity: "critical",
          }),
        ],
      });

      expect(result.newFindings.map((f) => f.id)).toEqual([
        generateId("csp-missing", NEW_URL),
      ]);
    });
  });
});

describe("checkForNewCriticalOrHighFindings: admin check overrides", () => {
  const params = {
    userId: 1,
    url: "https://example.com/",
    scanId: 99,
  };

  it("does not report a finding as new when an override that hid it has ended", async () => {
    installQueryMock({
      previousFindings: [],
      previousResultMeta: { checkOverrides: { "missing-hsts": "suppress" } },
    });
    const back = finding({ id: "missing-hsts--abc", severity: "critical" });
    const real = finding({ id: "cors-wildcard--def", severity: "high" });

    const result = await checkForNewCriticalOrHighFindings({
      ...params,
      currentFindings: [back, real],
    });

    expect(result.newFindings).toEqual([real]);
    expect(result.outstandingFindings).toEqual([back]);
  });

  it("does not report a finding as escalated when an override that demoted it has ended", async () => {
    installQueryMock({
      previousFindings: [
        finding({ id: "missing-hsts--abc", severity: "info" }),
      ],
      previousResultMeta: { checkOverrides: { "missing-hsts": "info" } },
    });

    const result = await checkForNewCriticalOrHighFindings({
      ...params,
      currentFindings: [
        finding({ id: "missing-hsts--abc", severity: "critical" }),
      ],
    });

    expect(result.hasNewCriticalOrHigh).toBe(false);
    expect(result.newFindings).toEqual([]);
    expect(result.outstandingFindings).toHaveLength(1);
  });

  it("does not report a finding as escalated when an override on this scan changed it", async () => {
    installQueryMock({
      previousFindings: [finding({ id: "x-check--1", severity: "low" })],
    });

    const result = await checkForNewCriticalOrHighFindings({
      ...params,
      currentFindings: [finding({ id: "x-check--1", severity: "high" })],
      checkOverrides: { "x-check": "info" },
    });

    expect(result.hasNewCriticalOrHigh).toBe(false);
  });

  it("still reports a new finding of a check nobody overrode", async () => {
    installQueryMock({
      previousFindings: [],
      previousResultMeta: { checkOverrides: { "missing-hsts": "suppress" } },
    });

    const result = await checkForNewCriticalOrHighFindings({
      ...params,
      currentFindings: [finding({ id: "cors-wildcard--def" })],
    });

    expect(result.hasNewCriticalOrHigh).toBe(true);
  });

  it("does not report a finding the previous scan's target type set aside as new", async () => {
    const csp = finding({ id: "csp-missing--abc", severity: "high" });
    installQueryMock({
      previousFindings: [],
      previousResultMeta: {
        notApplicable: [{ finding: csp, reason: "This response is JSON" }],
      },
    });

    const result = await checkForNewCriticalOrHighFindings({
      ...params,
      currentFindings: [csp],
    });

    expect(result.hasNewCriticalOrHigh).toBe(false);
    expect(result.outstandingFindings).toEqual([csp]);
  });

  it("reports the same finding as new without the recorded override", async () => {
    installQueryMock({ previousFindings: [] });

    const result = await checkForNewCriticalOrHighFindings({
      ...params,
      currentFindings: [finding({ id: "missing-hsts--abc" })],
    });

    expect(result.hasNewCriticalOrHigh).toBe(true);
  });
});
