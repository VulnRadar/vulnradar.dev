/**
 * result_meta.previousGrade (lib/scanner/execute-scan.ts): every full scan
 * stores the grade of the previous complete scan of the same site, so the
 * result can say "Grade C to B since 12 Nov" without a second request. It is
 * graded again from that scan's findings with the current curve and today's
 * false-positive marks, never read from the letter an older curve stored, so
 * the line describes the site and not a change of curve. The network, the
 * engines and the notification tail are faked the way execute-scan.test.ts
 * fakes them; only what decides the grade is real.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const mockQuery = vi.fn<(sql: string, params?: unknown[]) => Promise<unknown>>(
  async () => ({
    rows: [],
  }),
);
vi.mock("@/lib/database/db", () => ({
  default: {
    query: (sql: string, params?: unknown[]) => mockQuery(sql, params),
    connect: () =>
      Promise.resolve({
        query: (sql: string, params?: unknown[]) => mockQuery(sql, params),
        release: () => {},
      }),
  },
}));

const mockSafeFetch = vi.fn();
vi.mock("@/lib/scanner/safe-fetch", () => ({
  safeFetch: (...args: unknown[]) => mockSafeFetch(...args),
  validateScanTarget: async () => ({ safe: true }),
}));

const mockRunAsync = vi.fn();
vi.mock("@/lib/scanner/engine", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/scanner/engine")>()),
  runSyncChecksYielding: async () => ({
    findings: [],
    checksRun: 1,
    checksSkipped: 0,
    checksErrored: 0,
    erroredChecks: [],
    deduped: 0,
  }),
}));
vi.mock("@/lib/scanner/async-checks", () => ({
  runAsyncChecksDetailed: (...args: unknown[]) => mockRunAsync(...args),
  getPlannedAsyncBranches: () => ["dns"],
}));
vi.mock("@/lib/scanner/protocols", () => ({
  getProtocolFromUrl: () => "https",
  getProtocolFindings: () => [],
}));
vi.mock("@/lib/webhooks/scan-notifications", () => ({
  notifyScanComplete: async () => {},
}));
vi.mock("@/lib/scanner/subdomain-auto", () => ({
  autoDiscoverSubdomains: async () => {},
  readSubdomains: () => undefined,
}));
vi.mock("@/lib/scanner/cve-enrichment", () => ({
  enrichFindingsWithExploitIntel: async (findings: unknown) => findings,
}));
vi.mock("@/lib/scanner/software-inventory", () => ({
  analyzeSoftwareInventory: async () => null,
  fingerprintSoftware: () => [],
}));

const { executeScan } = await import("@/lib/scanner/execute-scan");
const { scoreFindings } = await import("@/lib/scanner/score-findings");
const { buildVulnerabilityFromEvidence, getCheckDef } =
  await import("@/lib/scanner/registry");
const { invalidateCheckOverridesCache } =
  await import("@/lib/scanner/check-overrides");

const PREVIOUS_LOOKUP =
  "SELECT id, url, findings, scanned_at, result_meta FROM scan_history";
const GRADE_LOOKUP = "SELECT result_meta, categories_total FROM scan_history";

interface PreviousRow {
  result_meta: Record<string, unknown>;
  categories_total: number;
  findings?: unknown[];
}

const finding = (checkId: string, severity: string, confidence = 95) => ({
  id: `${checkId}--prev${severity}${confidence}`,
  title: checkId,
  severity,
  confidence,
});

// Three exploitable mediums: the old curve stored D (caution always scored
// 7), the current one grades C.
const THREE_MEDIUMS = [1, 2, 3].map((i) => ({
  ...finding("confirmed-open-redirect", "medium"),
  id: `confirmed-open-redirect--prev${i}`,
}));

function install(previous: PreviousRow | null, falsePositives: string[] = []) {
  mockQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
    if (sql.includes(PREVIOUS_LOOKUP)) {
      return previous
        ? {
            rows: [
              {
                id: 77,
                url: "https://example.com/",
                findings: previous.findings ?? [],
                scanned_at: "2026-11-12T10:00:00.000Z",
                result_meta: previous.result_meta,
              },
            ],
          }
        : { rows: [] };
    }
    if (sql.includes(GRADE_LOOKUP)) {
      expect(params).toEqual([77]);
      return { rows: previous ? [previous] : [] };
    }
    if (sql.includes("FROM check_overrides")) return { rows: [] };
    if (sql.includes("SELECT finding_id FROM scan_finding_feedback")) {
      return { rows: falsePositives.map((finding_id) => ({ finding_id })) };
    }
    if (sql.includes("FROM scan_finding_feedback")) return { rows: [] };
    const last = Array.isArray(params) ? params[params.length - 1] : 1;
    return { rows: [{ id: last }], rowCount: 1 };
  });
  invalidateCheckOverridesCache();
}

function storedMeta(): Record<string, unknown> {
  const call = mockQuery.mock.calls.find(([sql]) =>
    (sql as string).includes("SET status = 'completed'"),
  );
  expect(call).toBeDefined();
  return JSON.parse((call![1] as unknown[])[6] as string);
}

function run(overrides: Partial<Parameters<typeof executeScan>[0]> = {}) {
  return executeScan({
    scanId: 42,
    url: "example.com",
    normalizedUrl: "https://example.com/",
    protocolType: "http",
    isRawIpTarget: false,
    selectedScanners: null,
    authedUserId: 7,
    categoriesTotal: 12,
    ...overrides,
  });
}

beforeEach(() => {
  mockQuery.mockReset();
  mockSafeFetch.mockReset();
  mockSafeFetch.mockImplementation(
    async () =>
      new Response("<html><body>ok</body></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      }),
  );
  mockRunAsync.mockReset();
  mockRunAsync.mockResolvedValue({ findings: [], incomplete: [] });
});

describe("result_meta.previousGrade", () => {
  it("is the grade of the previous complete scan of the site", async () => {
    install({
      result_meta: { siteGrade: "C", scoreVersion: 3 },
      categories_total: 12,
      findings: THREE_MEDIUMS,
    });
    await run();
    const meta = storedMeta();
    expect(meta.previousGrade).toBe("C");
    expect(meta.diffAgainst).toMatchObject({
      previousScanId: 77,
      previousScannedAt: "2026-11-12T10:00:00.000Z",
    });
  });

  it("grades the previous scan again with the current curve, not the letter an older one stored", async () => {
    install({
      result_meta: { siteGrade: "D" },
      categories_total: 12,
      findings: THREE_MEDIUMS,
    });
    await run();
    expect(storedMeta().previousGrade).toBe("C");
  });

  it("does not carry an F an older curve gave an inferred critical", async () => {
    // A critical the scanner is only fairly sure of, stored on the registry's
    // old per-type number: unsafe under the old curve, a B under this one when
    // the number is the one a 4.0 scan keeps in its evidence factor.
    install({
      result_meta: { siteGrade: "F" },
      categories_total: 12,
      findings: [
        {
          ...finding("sql-injection-patterns", "critical", 70),
          confidenceFactors: [
            { source: "evidence", effect: 70, reason: "Matched a pattern." },
          ],
        },
      ],
    });
    await run();
    expect(storedMeta().previousGrade).toBe("B");
  });

  it("reads a finding stored before reasons at today's evidence number, not the old per-type table's", async () => {
    // The registry used to give a body-pattern match 70 (or whatever the
    // check stored); the new scan of the same page reads today's number. If
    // the previous scan kept its stored 99, the first scan after the upgrade
    // would report a grade change the site never made.
    install({
      result_meta: { siteGrade: "F" },
      categories_total: 12,
      findings: [finding("sql-injection-patterns", "critical", 99)],
    });
    await run();
    const stored = storedMeta().previousGrade;
    const fresh = scoreFindings(
      [
        buildVulnerabilityFromEvidence(
          getCheckDef("sql-injection-patterns")!,
          "https://example.com/",
          "x",
        ),
      ],
      new Set(),
    ).siteGrade;
    expect(stored).toBe(fresh);
    expect(stored).not.toBe("F");
  });

  it("leaves out a finding the owner has since marked a false positive", async () => {
    const critical = finding("sql-injection-error-based", "critical");
    install(
      {
        result_meta: { siteGrade: "F", scoreVersion: 3 },
        categories_total: 12,
        findings: [critical],
      },
      [critical.id],
    );
    await run();
    expect(storedMeta().previousGrade).toBe("A+");
  });

  it("is A+ for a previous scan that stored no grade and found nothing", async () => {
    install({ result_meta: {}, categories_total: 12 });
    await run();
    expect(storedMeta().previousGrade).toBe("A+");
  });

  it("stamps the scan with the grade curve that scored it", async () => {
    install(null);
    await run();
    expect(storedMeta().scoreVersion).toBe(3);
  });

  it("is absent on the first scan of a site", async () => {
    install(null);
    await run();
    expect(storedMeta()).not.toHaveProperty("previousGrade");
    expect(
      mockQuery.mock.calls.some(([sql]) =>
        (sql as string).includes(GRADE_LOOKUP),
      ),
    ).toBe(false);
  });

  it("is absent when the previous scan did not finish", async () => {
    install({
      result_meta: { siteGrade: "A", incomplete: ["dns"] },
      categories_total: 12,
    });
    await run();
    expect(storedMeta()).not.toHaveProperty("previousGrade");
  });

  it("is absent when the previous scan ran only some categories", async () => {
    install({ result_meta: { siteGrade: "A" }, categories_total: 3 });
    await run();
    expect(storedMeta()).not.toHaveProperty("previousGrade");
  });

  it("is absent when the previous scan was a crawl", async () => {
    install({
      result_meta: { siteGrade: "B", crawl: { pages: 12 } },
      categories_total: 12,
    });
    await run();
    expect(storedMeta()).not.toHaveProperty("previousGrade");
  });

  it("is absent on a scan of chosen categories", async () => {
    install({ result_meta: { siteGrade: "C" }, categories_total: 12 });
    await run({ selectedScanners: ["headers"] });
    expect(storedMeta()).not.toHaveProperty("previousGrade");
  });

  it("records the chosen categories so the benchmark can leave the scan out", async () => {
    install(null);
    await run({ selectedScanners: ["headers"] });
    expect(storedMeta().scanners).toEqual(["headers"]);
  });

  it("records no scanners key on a full scan", async () => {
    install(null);
    await run();
    expect(storedMeta()).not.toHaveProperty("scanners");
  });

  it("is absent on a scan that did not finish", async () => {
    install({ result_meta: { siteGrade: "C" }, categories_total: 12 });
    mockRunAsync.mockResolvedValue({ findings: [], incomplete: ["dns"] });
    await run();
    expect(storedMeta()).not.toHaveProperty("previousGrade");
  });
});
