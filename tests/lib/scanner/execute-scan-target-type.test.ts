/**
 * executeScan classifies the target from its first response and runs the
 * profile for it (lib/scanner/target-type.ts, lib/scanner/scan-profile.ts):
 * a JSON API with a high confidence skips the categories that read HTML and
 * scripts, and its browser-only findings leave the score for
 * result_meta.notApplicable. The network, the engines and the notification
 * tail are faked the way execute-scan-previous-grade.test.ts fakes them.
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
const mockRunAsync = vi.fn();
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
const mockDnsRecords = vi.fn();
vi.mock("@/lib/scanner/dns-records", () => ({
  readDnsRecords: (...args: unknown[]) => mockDnsRecords(...args),
}));

const { executeScan } = await import("@/lib/scanner/execute-scan");
const { buildVulnerabilityFromEvidence, getCheckDef } =
  await import("@/lib/scanner/registry");
const { invalidateCheckOverridesCache } =
  await import("@/lib/scanner/check-overrides");
const { getPlannedSyncCategories } = await import("@/lib/scanner/engine");
const { effectiveScanners, profileFor } =
  await import("@/lib/scanner/scan-profile");
type Category = import("@/lib/scanner/types").Category;

const URL_ = "https://api.example.test/";
const PREVIOUS_LOOKUP =
  "SELECT id, url, findings, scanned_at, result_meta FROM scan_history";
const GRADE_LOOKUP = "SELECT result_meta, categories_total FROM scan_history";

const vuln = (id: string) =>
  buildVulnerabilityFromEvidence(getCheckDef(id)!, URL_, `${id} evidence`);

function install(previous?: {
  findings: unknown[];
  total: number;
  notApplicable?: unknown[];
}) {
  mockQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
    if (sql.includes(PREVIOUS_LOOKUP)) {
      return previous
        ? {
            rows: [
              {
                id: 77,
                url: URL_,
                findings: previous.findings,
                scanned_at: "2026-11-12T10:00:00.000Z",
                result_meta: {
                  scoreVersion: 2,
                  ...(previous.notApplicable
                    ? { notApplicable: previous.notApplicable }
                    : {}),
                },
              },
            ],
          }
        : { rows: [] };
    }
    if (sql.includes(GRADE_LOOKUP)) {
      return {
        rows: [
          {
            result_meta: { scoreVersion: 2 },
            categories_total: previous!.total,
          },
        ],
      };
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
    sql.includes("SET status = 'completed'"),
  );
  expect(call).toBeDefined();
  return JSON.parse((call![1] as unknown[])[6] as string);
}

function storedFindingIds(): string[] {
  const call = mockQuery.mock.calls.find(([sql]) =>
    sql.includes("SET status = 'completed'"),
  );
  const params = call![1] as unknown[];
  const findings = params.find(
    (p) => typeof p === "string" && p.startsWith("[") && p.includes('"id"'),
  ) as string;
  return (JSON.parse(findings) as { id: string }[]).map((f) => f.id);
}

function typeWrite() {
  return mockQuery.mock.calls.find(([sql]) =>
    sql.includes("SET target_type = $1"),
  );
}

function respond(body: string, contentType: string, status = 200) {
  mockSafeFetch.mockImplementation(
    async () =>
      new Response(body, { status, headers: { "content-type": contentType } }),
  );
}

function run(overrides: Partial<Parameters<typeof executeScan>[0]> = {}) {
  return executeScan({
    scanId: 42,
    url: "api.example.test",
    normalizedUrl: URL_,
    protocolType: "http",
    isRawIpTarget: false,
    selectedScanners: null,
    authedUserId: 7,
    categoriesTotal: 12,
    ...overrides,
  });
}

const syncCategories = () => mockRunSync.mock.calls[0]?.[3] as string[] | null;
const asyncScanners = () =>
  (mockRunAsync.mock.calls[0]?.[1] as string[] | null) ?? null;

beforeEach(() => {
  mockQuery.mockReset();
  mockSafeFetch.mockReset();
  mockRunSync.mockReset();
  mockRunSync.mockImplementation(async () => ({
    findings: [
      vuln("csp-missing"),
      vuln("clickjack-missing"),
      vuln("hsts-missing"),
    ],
    checksRun: 3,
    checksSkipped: 0,
    checksErrored: 0,
    erroredChecks: [],
    deduped: 0,
  }));
  mockRunAsync.mockReset();
  mockRunAsync.mockResolvedValue({ findings: [], incomplete: [] });
  mockDnsRecords.mockReset();
  mockDnsRecords.mockReturnValue(undefined);
  install();
});

describe("a JSON API", () => {
  beforeEach(() => respond('{"status":"ok"}', "application/json"));

  it("skips the categories that read HTML and scripts", async () => {
    await run();
    for (const scanners of [syncCategories(), asyncScanners()]) {
      expect(scanners).not.toBeNull();
      expect(scanners).not.toContain("client-side");
      expect(scanners).not.toContain("vibe-code");
      expect(scanners).not.toContain("supply-chain");
      expect(scanners).toContain("headers");
      expect(scanners).toContain("api");
    }
    // Recorded, so a later change of type can say what never ran.
    expect(
      (storedMeta().skippedCategories as string[] | undefined)?.sort(),
    ).toEqual(["client-side", "supply-chain", "vibe-code"]);
  });

  it("moves CSP and framing findings to notApplicable while HSTS stays a finding", async () => {
    await run();
    const meta = storedMeta();
    const setAside = (
      meta.notApplicable as { finding: { id: string }; reason: string }[]
    ).map((n) => n.finding.id.split("--")[0]);
    expect(setAside.sort()).toEqual(["clickjack-missing", "csp-missing"]);
    expect(storedFindingIds().map((id) => id.split("--")[0])).toEqual([
      "hsts-missing",
    ]);
    expect((meta.notApplicable as { reason: string }[])[0].reason).toMatch(
      /^This response is JSON/,
    );
  });

  it("stores the classification and writes the type column", async () => {
    await run();
    expect(storedMeta().target).toMatchObject({
      type: "rest-api",
      label: "high",
      source: "detected",
      evidenceClass: "observed",
    });
    expect(typeWrite()?.[1]).toEqual(["rest-api", "detected", 42]);
  });

  it("keeps a hand-picked category list exactly, and still sets the browser-only findings aside", async () => {
    await run({ selectedScanners: ["client-side", "headers"] });
    expect(syncCategories()).toEqual(["client-side", "headers"]);
    expect(storedMeta().scanners).toEqual(["client-side", "headers"]);
    expect(storedMeta().notApplicable).toHaveLength(2);
    expect(storedMeta()).not.toHaveProperty("skippedCategories");
  });

  it("grades the previous scan through the same profile", async () => {
    // The previous scan of the API counted a missing CSP; graded today as an
    // API it does not, so the previous grade matches this one. Its row holds
    // the narrowed total the API profile planned, one async branch included.
    const planned = getPlannedSyncCategories(
      effectiveScanners(null, profileFor("rest-api", "high")) as Category[],
    ).length;
    const previousFindings = [
      vuln("csp-missing"),
      vuln("page-mixed-content-active"),
      vuln("page-mixed-content-passive"),
      vuln("hsts-missing"),
    ];
    // Counted as a website would be, the previous scan grades lower.
    const { scoreFindings } = await import("@/lib/scanner/score-findings");
    const asWebsite = scoreFindings(previousFindings, new Set()).siteGrade;
    install({ findings: previousFindings, total: planned + 1 });
    await run();
    const meta = storedMeta();
    expect(meta.previousGrade).toBe(meta.siteGrade);
    expect(meta.previousGrade).not.toBe(asWebsite);
  });

  it("does not call a finding it set aside fixed since the previous scan", async () => {
    install({
      findings: [vuln("csp-missing"), vuln("hsts-missing")],
      total: 1,
    });
    await run();
    const diff = storedMeta().diffAgainst as { fixedIds: string[] };
    expect(diff.fixedIds).toEqual([]);
  });
});

describe("a type the person chose", () => {
  it("decides the profile, keeps the classifier's answer and writes source user", async () => {
    respond("<html><body><h1>Hi</h1></body></html>", "text/html");
    await run({ targetType: "rest-api" });
    expect(syncCategories()).not.toContain("client-side");
    const meta = storedMeta();
    expect(meta.target).toMatchObject({
      type: "rest-api",
      label: "high",
      source: "user",
      detected: { type: "website" },
    });
    expect(meta.notApplicable).toHaveLength(2);
    // What the chosen type skipped, not what the classifier's answer would.
    expect((meta.skippedCategories as string[]).sort()).toEqual([
      "client-side",
      "supply-chain",
      "vibe-code",
    ]);
    expect(typeWrite()?.[1]).toEqual(["rest-api", "user", 42]);
  });

  it("is not replaced by the DNS reclassification of a host with no page", async () => {
    mockSafeFetch.mockRejectedValue(
      Object.assign(new Error("connect ECONNREFUSED"), {
        code: "ECONNREFUSED",
      }),
    );
    mockDnsRecords.mockReturnValue({
      hostname: "api.example.test",
      resolvedAt: "2026-12-10T00:00:00.000Z",
      a: ["192.0.2.1"],
      aaaa: [],
      cname: [],
      mx: [{ priority: 10, exchange: "mx.example.test" }],
      ns: [],
      txt: [],
      caa: [],
      soa: null,
    });
    await run({ targetType: "website" });
    expect(storedMeta().target).toMatchObject({
      type: "website",
      source: "user",
    });
  });
});

describe("a host whose server answers with a malformed response", () => {
  it("is not classified mail-only, and still records the page as unreachable", async () => {
    mockSafeFetch.mockRejectedValue(
      Object.assign(new TypeError("fetch failed"), {
        cause: Object.assign(new Error("Invalid header value char"), {
          code: "HPE_INVALID_HEADER_TOKEN",
        }),
      }),
    );
    mockDnsRecords.mockReturnValue({
      hostname: "api.example.test",
      resolvedAt: "2026-12-10T00:00:00.000Z",
      a: ["192.0.2.1"],
      aaaa: [],
      cname: [],
      mx: [{ priority: 10, exchange: "mx.example.test" }],
      ns: [],
      txt: [],
      caa: [],
      soa: null,
    });
    await run();
    const meta = storedMeta();
    expect(meta.target).toMatchObject({ type: "unknown" });
    expect(meta.pageUnreachable).toMatchObject({ code: "unreachable" });
  });
});

describe("a medium-confidence API", () => {
  it("runs the full website profile and only suggests the type", async () => {
    respond("{not json", "application/json");
    await run();
    expect(syncCategories()).toBeNull();
    const meta = storedMeta();
    expect(meta.target).toMatchObject({ type: "rest-api", label: "medium" });
    expect(meta).not.toHaveProperty("notApplicable");
    expect(meta).not.toHaveProperty("skippedCategories");
    expect(storedFindingIds()).toHaveLength(3);
  });
});

describe("a website", () => {
  it("does not call new what the previous scan set aside as an API", async () => {
    install({
      findings: [vuln("hsts-missing")],
      total: 12,
      notApplicable: [
        { finding: vuln("csp-missing"), reason: "This response is JSON" },
        { finding: vuln("clickjack-missing"), reason: "This response is JSON" },
      ],
    });
    respond("<html><body><h1>Hi</h1></body></html>", "text/html");
    await run();
    expect(storedFindingIds()).toHaveLength(3);
    const diff = storedMeta().diffAgainst as { newIds: string[] };
    expect(diff.newIds).toEqual([]);
  });

  it("runs and counts everything", async () => {
    respond("<html><body><h1>Hi</h1></body></html>", "text/html");
    await run();
    expect(syncCategories()).toBeNull();
    expect(storedMeta().target).toMatchObject({ type: "website" });
    expect(storedFindingIds()).toHaveLength(3);
  });
});

describe("a host without a web server", () => {
  it("is classified from its DNS records once they are resolved", async () => {
    mockSafeFetch.mockRejectedValue(
      Object.assign(new Error("connect ECONNREFUSED"), {
        code: "ECONNREFUSED",
      }),
    );
    mockDnsRecords.mockReturnValue({
      hostname: "api.example.test",
      resolvedAt: "2026-12-10T00:00:00.000Z",
      a: ["192.0.2.1"],
      aaaa: [],
      cname: [],
      mx: [{ priority: 10, exchange: "mx.example.test" }],
      ns: [],
      txt: [],
      caa: [],
      soa: null,
    });
    await run();
    const target = storedMeta().target as { type: string; note: string };
    expect(target.type).toBe("mail-only");
    expect(target.note).toMatch(/mail and DNS/);
    // It ran everything before DNS said what it was.
    expect(storedMeta()).not.toHaveProperty("skippedCategories");
  });
});

describe("a non-HTTP target", () => {
  it("keeps no type", async () => {
    respond("{}", "application/json");
    await run({ isRawIpTarget: true, normalizedUrl: "https://192.0.2.1/" });
    expect(storedMeta()).not.toHaveProperty("target");
    expect(typeWrite()).toBeUndefined();
  });
});
