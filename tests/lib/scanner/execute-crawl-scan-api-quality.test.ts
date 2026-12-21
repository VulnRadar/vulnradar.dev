/**
 * executeCrawlScan's API quality pass: a crawl of an API stores the report
 * for its start page only, built from the whole crawl's findings, and a crawl
 * of a website stores none. Faked the way execute-crawl-scan.test.ts fakes
 * the database, the network and the engines.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: {
    query: (...args: unknown[]) => mockQuery(...args),
    connect: () =>
      Promise.resolve({
        query: (...args: unknown[]) => mockQuery(...args),
        release: () => {},
      }),
  },
}));

const mockSafeFetch = vi.fn();
vi.mock("@/lib/scanner/safe-fetch", () => ({
  safeFetch: (...args: unknown[]) => mockSafeFetch(...args),
}));
vi.mock("@/lib/scanner/access-rules", () => ({
  checkAccessRules: async () => ({ allowed: true }),
}));
vi.mock("@/lib/rate-limiting/daily-limits", () => ({
  canMakeRequest: async () => ({
    allowed: true,
    limit: 25,
    used: 0,
    remaining: 25,
    resetsAt: "",
  }),
  incrementDailyCountCapped: async () => ({ recorded: true, count: 1 }),
}));
const mockRunSyncChecks = vi.fn();
vi.mock("@/lib/scanner/engine", async (importOriginal) => ({
  dedupeScanFindings: (
    await importOriginal<typeof import("@/lib/scanner/engine")>()
  ).dedupeScanFindings,
  runSyncChecksYielding: async (...args: unknown[]) =>
    mockRunSyncChecks(...args),
  getPlannedSyncCategories: () => ["headers"],
}));
vi.mock("@/lib/scanner/async-checks", () => ({
  runAsyncChecksDetailed: async () => ({ findings: [], incomplete: [] }),
  getPlannedAsyncBranches: () => [],
}));
vi.mock("@/lib/webhooks/scan-notifications", () => ({
  notifyScanComplete: async () => {},
}));
vi.mock("@/lib/scanner/software-inventory", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/scanner/software-inventory")
  >()),
  correlateSoftwareCves: async () => null,
}));

const { executeCrawlScan } = await import("@/lib/scanner/execute-crawl-scan");
const { buildVulnerabilityFromEvidence, getCheckDef } =
  await import("@/lib/scanner/registry");
const { invalidateCheckOverridesCache } =
  await import("@/lib/scanner/check-overrides");

const START = "https://api.example.test/v1/widgets";
const OTHER = "https://api.example.test/v1/gadgets";

function completedMeta(): Record<string, unknown> {
  const call = mockQuery.mock.calls.find(([sql]) =>
    (sql as string).includes("status = 'completed'"),
  );
  expect(call).toBeDefined();
  return JSON.parse((call![1] as unknown[])[6] as string);
}

function serve(pages: Record<string, { body: string; type: string }>) {
  mockSafeFetch.mockImplementation(async (url: string) => {
    const page = pages[url];
    return page
      ? new Response(page.body, {
          status: 200,
          headers: { "content-type": page.type },
        })
      : new Response('{"title":"Not Found","status":404}', {
          status: 404,
          headers: { "content-type": "application/problem+json" },
        });
  });
}

function crawl() {
  return executeCrawlScan({
    scanId: 10,
    normalizedMainUrl: START,
    mainOrigin: "https://api.example.test",
    selectedUrls: [START, OTHER],
    scanners: null,
    authedUserId: 42,
    isApiKeyAuth: false,
  });
}

beforeEach(() => {
  invalidateCheckOverridesCache();
  mockQuery.mockReset();
  mockQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
    if (sql.includes("INSERT INTO scan_history")) {
      const p = ((params ?? []) as unknown[]).slice(1);
      const rows: { id: number; url: unknown }[] = [];
      for (let i = 0; i < p.length; i += 14)
        rows.push({ id: 900 + rows.length, url: p[i + 1] });
      return { rows, rowCount: rows.length };
    }
    if (sql.trim().startsWith("SELECT")) return { rows: [], rowCount: 0 };
    const last = Array.isArray(params) ? params[params.length - 1] : 1;
    return { rows: [{ id: last }], rowCount: 1 };
  });
  mockSafeFetch.mockReset();
  mockRunSyncChecks.mockReset();
  mockRunSyncChecks.mockImplementation(async (url: string) => ({
    // The stack trace is on the other page: the report reads the whole crawl.
    findings:
      url === OTHER
        ? [
            buildVulnerabilityFromEvidence(
              getCheckDef("exposed-stack-trace")!,
              OTHER,
              "trace",
            ),
          ]
        : [],
    checksRun: 1,
    checksSkipped: 0,
    checksErrored: 0,
    erroredChecks: [],
    deduped: 0,
  }));
});

describe("a crawl of an API", () => {
  it("stores the start page's report, built from every page's findings", async () => {
    serve({
      [START]: { body: '{"status":"ok"}', type: "application/json" },
      [OTHER]: { body: '{"status":"ok"}', type: "application/json" },
    });
    await crawl();
    const report = completedMeta().apiQuality as {
      items: { id: string; status: string }[];
    };
    expect(report.items).toHaveLength(14);
    expect(
      report.items.find((i) => i.id === "api-quality-verbose-errors")?.status,
    ).toBe("fail");
    // The well-known document paths were asked once, for the start page.
    const asked = mockSafeFetch.mock.calls.map(([u]) => u as string);
    expect(
      asked.filter((u) => u === "https://api.example.test/openapi.json"),
    ).toHaveLength(1);
  });
});

describe("a crawl of an API that wants a credential", () => {
  it("stores the start page's report although the page gate left it unread", async () => {
    mockSafeFetch.mockImplementation(async (url: string) =>
      url === START || url === OTHER
        ? new Response('{"title":"Unauthorized","status":401}', {
            status: 401,
            headers: {
              "content-type": "application/problem+json",
              "www-authenticate": "Bearer",
            },
          })
        : new Response('{"title":"Not Found","status":404}', {
            status: 404,
            headers: { "content-type": "application/problem+json" },
          }),
    );
    await crawl();
    const meta = completedMeta();
    const report = meta.apiQuality as {
      items: { id: string; status: string }[];
    };
    expect(
      report.items.find((i) => i.id === "api-quality-authentication")?.status,
    ).toBe("pass");
    expect((meta.target as { type: string }).type).toBe("rest-api");
  });
});

describe("a crawl of a website", () => {
  it("stores no report", async () => {
    const html = {
      body: "<!doctype html><html><head><title>Shop</title></head><body><main><h1>Shop</h1></main></body></html>",
      type: "text/html; charset=utf-8",
    };
    serve({ [START]: html, [OTHER]: html });
    await crawl();
    expect(completedMeta()).not.toHaveProperty("apiQuality");
  });
});
