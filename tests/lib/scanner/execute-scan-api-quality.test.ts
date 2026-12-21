/**
 * executeScan's API quality pass (lib/scanner/api-quality): on an API target
 * it stores result_meta.apiQuality and nothing else changes, the security
 * grade above all; on a website it stores nothing; and a failure leaves the
 * report out without failing the scan. The network, the engines and the
 * notification tail are faked the way execute-scan-target-type.test.ts fakes
 * them.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const mockQuery = vi.fn<(sql: string, params?: unknown[]) => Promise<unknown>>(
  async () => ({ rows: [] }),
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

const mockRunSync = vi.fn();
vi.mock("@/lib/scanner/engine", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/scanner/engine")>()),
  runSyncChecksYielding: (...args: unknown[]) => mockRunSync(...args),
}));
vi.mock("@/lib/scanner/async-checks", () => ({
  runAsyncChecksDetailed: async () => ({ findings: [], incomplete: [] }),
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
vi.mock("@/lib/scanner/dns-records", () => ({
  readDnsRecords: () => undefined,
}));

/** "on" runs the real pass, "off" skips it, "broken" hands it unusable evidence. */
let apiMode: "on" | "off" | "broken" = "on";
vi.mock("@/lib/scanner/api-quality", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@/lib/scanner/api-quality")>();
  return {
    ...real,
    startApiQuality: (options: Parameters<typeof real.startApiQuality>[0]) => {
      if (apiMode === "off") return Promise.resolve(null);
      if (apiMode === "broken")
        return Promise.resolve({
          url: options.url,
          targetType: "rest-api",
          main: { url: options.url, status: 200, headers: {}, body: "" },
          notFound: null,
          openapi: { document: null, asked: [], matches: [], answers: [] },
          methods: { selected: false },
          graphqlDepth: { selected: false },
          introspectionProbed: false,
        });
      return real.startApiQuality(options);
    },
  };
});

const { executeScan } = await import("@/lib/scanner/execute-scan");
const { buildVulnerabilityFromEvidence, getCheckDef } =
  await import("@/lib/scanner/registry");
const { invalidateCheckOverridesCache } =
  await import("@/lib/scanner/check-overrides");

const URL_ = "https://api.example.test/v1/widgets";

const vuln = (id: string) =>
  buildVulnerabilityFromEvidence(getCheckDef(id)!, URL_, `${id} evidence`);

function storedMeta(): Record<string, unknown> {
  const call = mockQuery.mock.calls.find(([sql]) =>
    sql.includes("SET status = 'completed'"),
  );
  expect(call).toBeDefined();
  return JSON.parse((call![1] as unknown[])[6] as string);
}

/** The main page answers `main`; every other path is the API's 404. */
function respond(main: {
  body: string;
  type: string;
  status?: number;
  headers?: Record<string, string>;
}) {
  mockSafeFetch.mockImplementation(async (url: string) =>
    new URL(url).pathname === new URL(URL_).pathname
      ? new Response(main.body, {
          status: main.status ?? 200,
          headers: { "content-type": main.type, ...main.headers },
        })
      : new Response('{"title":"Not Found","status":404}', {
          status: 404,
          headers: { "content-type": "application/problem+json" },
        }),
  );
}

function run() {
  return executeScan({
    scanId: 42,
    url: "api.example.test/v1/widgets",
    normalizedUrl: URL_,
    protocolType: "http",
    isRawIpTarget: false,
    selectedScanners: null,
    authedUserId: 7,
    categoriesTotal: 12,
  });
}

beforeEach(() => {
  apiMode = "on";
  mockQuery.mockReset();
  mockQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
    if (sql.includes("FROM check_overrides")) return { rows: [] };
    if (sql.includes("FROM scan_finding_feedback")) return { rows: [] };
    if (sql.includes("FROM scan_history") && sql.trim().startsWith("SELECT"))
      return { rows: [] };
    const last = Array.isArray(params) ? params[params.length - 1] : 1;
    return { rows: [{ id: last }], rowCount: 1 };
  });
  invalidateCheckOverridesCache();
  mockSafeFetch.mockReset();
  mockRunSync.mockReset();
  mockRunSync.mockImplementation(async () => ({
    findings: [
      vuln("hsts-missing"),
      vuln("exposed-stack-trace"),
      vuln("csp-missing"),
    ],
    checksRun: 3,
    checksSkipped: 0,
    checksErrored: 0,
    erroredChecks: [],
    deduped: 0,
  }));
});

describe("on an API", () => {
  beforeEach(() =>
    respond({ body: '{"status":"ok"}', type: "application/json" }),
  );

  it("stores the report beside the findings, read from them by id", async () => {
    await run();
    const meta = storedMeta();
    const report = meta.apiQuality as {
      version: number;
      grade: string | null;
      items: { id: string; status: string }[];
    };
    expect(report.version).toBe(1);
    expect(report.items).toHaveLength(14);
    expect(
      report.items.find((i) => i.id === "api-quality-verbose-errors")?.status,
    ).toBe("fail");
    expect(
      report.items.find((i) => i.id === "api-quality-error-format")?.status,
    ).toBe("pass");
    // The pass asked for its paths through the probe runner's safe-fetch.
    const asked = mockSafeFetch.mock.calls.map(([u]) => new URL(u).pathname);
    expect(asked).toContain("/openapi.json");
  });

  it("leaves the security grade, the score and the findings exactly as they were", async () => {
    await run();
    const withReport = storedMeta();
    mockQuery.mockClear();
    apiMode = "off";
    await run();
    const without = storedMeta();
    expect(without).not.toHaveProperty("apiQuality");
    expect(withReport).toHaveProperty("apiQuality");
    const { apiQuality: _report, ...rest } = withReport;
    expect(rest).toEqual(without);
    for (const key of ["siteGrade", "dangerScore", "safetyRating"])
      expect(withReport[key], key).toEqual(without[key]);
  });

  it("leaves the report out, and still completes the scan, when it cannot be built", async () => {
    apiMode = "broken";
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await run();
    const meta = storedMeta();
    expect(meta).not.toHaveProperty("apiQuality");
    expect(meta.siteGrade).toBeDefined();
    expect(
      errors.mock.calls.filter(([m]) => String(m).includes("API quality")),
    ).toHaveLength(1);
    errors.mockRestore();
  });
});

describe("on an API that wants a credential", () => {
  // The page gate keeps page checks off a 401, but it is the answer the
  // authentication item grades, so the report is still built.
  it("stores the report, and the 401 with its scheme passes authentication", async () => {
    respond({
      status: 401,
      type: "application/problem+json",
      headers: { "www-authenticate": 'Bearer realm="widgets"' },
      body: '{"type":"about:blank","title":"Unauthorized","status":401}',
    });
    await run();
    const meta = storedMeta();
    expect(meta.pageBlocked).toBeDefined();
    const report = meta.apiQuality as {
      items: { id: string; status: string; evidence: string[] }[];
    };
    expect(report).toBeDefined();
    const auth = report.items.find(
      (i) => i.id === "api-quality-authentication",
    );
    expect(auth?.status).toBe("pass");
    expect(auth?.evidence[0]).toContain("WWW-Authenticate: Bearer");
    expect((meta.target as { type: string }).type).toBe("rest-api");
  });

  it("stores nothing for a bot challenge", async () => {
    mockSafeFetch.mockImplementation(
      async () =>
        new Response("<html><title>Just a moment...</title></html>", {
          status: 403,
          headers: {
            "content-type": "text/html",
            "cf-mitigated": "challenge",
          },
        }),
    );
    await run();
    expect(storedMeta()).not.toHaveProperty("apiQuality");
  });
});

describe("on a website", () => {
  it("stores no report and asks for nothing more", async () => {
    respond({
      body: "<!doctype html><html><head><title>Shop</title></head><body><main><h1>Shop</h1><form method=post action=/cart></form></main></body></html>",
      type: "text/html; charset=utf-8",
    });
    await run();
    expect(storedMeta()).not.toHaveProperty("apiQuality");
    const asked = mockSafeFetch.mock.calls.map(([u]) => new URL(u).pathname);
    expect(asked).not.toContain("/openapi.json");
  });
});
