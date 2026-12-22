/**
 * The version-check pass in execute-scan.ts: built-in and instance version
 * checks run over the scan's software inventory after its findings are in and
 * before the exploit-intel pass. So an instance finding reaches the KEV and
 * EPSS annotation like any other, and a CVE the inventory's own correlation
 * already reported is not reported a second time. The network, the engines
 * and the tail are faked the way execute-scan.test.ts fakes them.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Vulnerability } from "@/lib/scanner/types";

// Answers the scan's claim and its writes, and nothing for the lookups
// (previous scan, overrides, feedback), as execute-scan-previous-grade.test.ts does.
const mockQuery = vi.fn<(sql: string, params?: unknown[]) => Promise<unknown>>(
  async (sql: string, params?: unknown[]) => {
    if (/^\s*SELECT/i.test(sql)) return { rows: [] };
    const last = Array.isArray(params) ? params[params.length - 1] : 1;
    return { rows: [{ id: last }], rowCount: 1 };
  },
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

vi.mock("@/lib/scanner/safe-fetch", () => ({
  safeFetch: async () =>
    new Response("<html><body>ok</body></html>", {
      status: 200,
      headers: { "content-type": "text/html", server: "nginx/1.18.0" },
    }),
  validateScanTarget: async () => ({ safe: true }),
}));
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

// The real enrichment runs; only the two feeds it reads are answered. The CVE
// is in the check's cveIds and in none of its text, as a drafted check's is.
const enriched = vi.hoisted(() => ({ input: [] as Vulnerability[] }));
vi.mock("@/lib/scanner/cve-enrichment", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@/lib/scanner/cve-enrichment")>();
  return {
    ...real,
    enrichFindingsWithExploitIntel: async (findings: Vulnerability[]) => {
      enriched.input = findings;
      return real.enrichFindingsWithExploitIntel(findings);
    },
  };
});
vi.stubGlobal(
  "fetch",
  vi.fn(async (url: string) => {
    if (new URL(url).hostname === "www.cisa.gov")
      return Response.json({ vulnerabilities: [{ cveID: CVE }] });
    if (new URL(url).hostname === "api.first.org")
      return Response.json({ data: [{ cve: CVE, epss: "0.42" }] });
    return new Response("", { status: 404 });
  }),
);

const CVE = "CVE-2024-99991";
const inventory = vi.hoisted(() => ({
  findings: [] as unknown[],
  /** True when the correlation lost its race or its lookups failed. */
  correlationFailed: false,
}));
vi.mock("@/lib/scanner/software-inventory", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/scanner/software-inventory")
  >()),
  analyzeSoftwareInventory: async () =>
    inventory.correlationFailed
      ? null
      : {
          inventory: {
            host: "example.com",
            analyzedAt: "2026-12-20T00:00:00.000Z",
            itemCount: 1,
            vulnerableCount: 0,
            items: [
              {
                name: "nginx",
                version: "1.18.0",
                versionKind: "exact",
                category: "web-server",
                source: "Server header",
                confidence: 95,
                evidence: ["header server"],
              },
            ],
          },
          findings: inventory.findings,
        },
}));

const INSTANCE = {
  id: "instance-cve-2024-99991-nginx",
  product: "nginx",
  cves: [CVE],
  ranges: [{ introduced: "1.0.0", fixed: "1.20.0" }],
  severity: "high",
  title: "nginx test advisory",
  description: "The nginx version is inside the affected range.",
  riskImpact: "Test impact.",
  explanation: "Test explanation.",
  fixSteps: ["Upgrade nginx."],
  references: ["https://nginx.org/en/security_advisories.html"],
  evidenceClass: "observed",
};
vi.mock("@/lib/check-research/loader", () => ({
  getEnabledInstanceChecks: async () => [INSTANCE],
  invalidateInstanceChecksCache: () => {},
}));

const { executeScan } = await import("@/lib/scanner/execute-scan");

function run() {
  return executeScan({
    scanId: 42,
    url: "example.com",
    normalizedUrl: "https://example.com/",
    protocolType: "http",
    isRawIpTarget: false,
    selectedScanners: null,
    authedUserId: 7,
    categoriesTotal: 12,
  });
}

function storedFindings(): Vulnerability[] {
  const call = mockQuery.mock.calls.find(([sql]) =>
    sql.includes("SET status = 'completed'"),
  );
  expect(call).toBeDefined();
  const params = call![1] as unknown[];
  const json = params.find(
    (p) => typeof p === "string" && p.startsWith("[") && p.includes('"id"'),
  ) as string;
  return JSON.parse(json);
}

beforeEach(() => {
  mockQuery.mockClear();
  enriched.input = [];
  inventory.findings = [];
  inventory.correlationFailed = false;
});

describe("the version-check pass in execute-scan", () => {
  it("runs before the exploit-intel pass, so an instance finding is annotated", async () => {
    await run();
    const hit = enriched.input.find((f) => f.id.startsWith(INSTANCE.id));
    expect(hit, "the instance finding reached the enrichment").toBeDefined();
    expect(hit?.component).toBe("nginx@1.18.0");
    expect(JSON.stringify(hit?.confidenceFactors)).toMatch(
      /Added on this server by its admins/,
    );
    const stored = storedFindings().find((f) => f.id.startsWith(INSTANCE.id));
    expect(stored?.inKev).toBe(true);
    expect(stored?.epssScore).toBe(0.42);
  });

  it("still runs when the inventory correlation returned nothing", async () => {
    inventory.correlationFailed = true;
    await run();
    expect(enriched.input.some((f) => f.id.startsWith(INSTANCE.id))).toBe(true);
  });

  it("does not repeat a CVE the inventory's own correlation already reported", async () => {
    inventory.findings = [
      {
        id: "software-cve-nginx--abc",
        title: `nginx 1.18.0 has known vulnerabilities (${CVE})`,
        severity: "high",
        category: "configuration",
        description: `Known CVE: ${CVE}`,
        evidence: "nginx/1.18.0",
        riskImpact: "r",
        explanation: "x",
        fixSteps: [],
        codeExamples: [],
        confidence: 90,
      },
    ];
    await run();
    expect(enriched.input.some((f) => f.id.startsWith(INSTANCE.id))).toBe(
      false,
    );
    expect(
      enriched.input.filter((f) => JSON.stringify(f).includes(CVE)),
    ).toHaveLength(1);
  });
});
