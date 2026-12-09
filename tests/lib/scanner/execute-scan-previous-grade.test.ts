/**
 * result_meta.previousGrade (lib/scanner/execute-scan.ts): every full scan
 * stores the grade of the previous complete scan of the same site, so the
 * result can say "Grade C to B since 12 Nov" without a second request. The
 * network, the engines and the notification tail are faked the way
 * execute-scan.test.ts fakes them; only what decides the grade is real.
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
}));

const { executeScan } = await import("@/lib/scanner/execute-scan");
const { invalidateCheckOverridesCache } =
  await import("@/lib/scanner/check-overrides");

const PREVIOUS_LOOKUP =
  "SELECT id, url, findings, scanned_at, result_meta FROM scan_history";
const GRADE_LOOKUP = "SELECT result_meta, categories_total FROM scan_history";

interface PreviousRow {
  result_meta: Record<string, unknown>;
  categories_total: number;
}

function install(previous: PreviousRow | null) {
  mockQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
    if (sql.includes(PREVIOUS_LOOKUP)) {
      return previous
        ? {
            rows: [
              {
                id: 77,
                url: "https://example.com/",
                findings: [],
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
      result_meta: { siteGrade: "C" },
      categories_total: 12,
    });
    await run();
    const meta = storedMeta();
    expect(meta.previousGrade).toBe("C");
    expect(meta.diffAgainst).toMatchObject({
      previousScanId: 77,
      previousScannedAt: "2026-11-12T10:00:00.000Z",
    });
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
