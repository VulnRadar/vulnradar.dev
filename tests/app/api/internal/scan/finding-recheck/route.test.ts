/**
 * POST /api/internal/scan/finding-recheck: who may re-check a finding, how
 * often, and what it writes. lib/scanner/finding-recheck.ts runs for real
 * against a faked page fetch and faked engines, so the route test sees the
 * same SQL a real re-check issues, and can prove the one it must never issue
 * (a scan_history INSERT) is absent.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Vulnerability } from "@/lib/scanner/types";

const mockQuery = vi.fn(async (..._args: unknown[]) => ({
  rows: [] as unknown[],
}));
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({ getSession: () => mockGetSession() }));

vi.mock("@/lib/admin/service-state", () => ({
  scanningPausedResponse: async () => null,
}));

const mockResolveScanRow = vi.fn();
vi.mock("@/lib/history/resolve-scan", () => ({
  resolveScanRow: (id: string) => mockResolveScanRow(id),
}));

const mockScanAccess = vi.fn();
vi.mock("@/lib/teams/scan-teams", () => ({
  getScanResourceAccess: (...args: unknown[]) => mockScanAccess(...args),
}));

// A real fixed-window count per key, so the 21st call is refused by the
// number the route passes rather than by a mock told to refuse it.
const counts = new Map<string, number>();
vi.mock("@/lib/rate-limiting/rate-limit", () => ({
  checkRateLimit: async (config: { key: string; maxAttempts: number }) => {
    const n = (counts.get(config.key) ?? 0) + 1;
    counts.set(config.key, n);
    return {
      allowed: n <= config.maxAttempts,
      remaining: Math.max(0, config.maxAttempts - n),
      retryAfterSeconds: 3600,
    };
  },
}));

const mockTargetLimit = vi.fn();
vi.mock("@/lib/rate-limiting/target-limits", () => ({
  checkTargetScanLimit: (url: string) => mockTargetLimit(url),
  targetScanLimitMessage: (root: string) => `Too many scans of ${root}.`,
}));

const mockValidate = vi.fn();
const mockSafeFetch = vi.fn();
vi.mock("@/lib/scanner/safe-fetch", () => ({
  validateScanTarget: (...args: unknown[]) => mockValidate(...args),
  safeFetch: (...args: unknown[]) => mockSafeFetch(...args),
}));

vi.mock("@/lib/scanner/access-rules", () => ({
  checkAccessRules: async () => ({ allowed: true }),
}));

const mockOwns = vi.fn();
vi.mock("@/lib/domains/scope", () => ({
  isUrlOwnedByUser: (...args: unknown[]) => mockOwns(...args),
}));

// The server proof (lib/domains/target-proof.ts, its own suite). It starts
// from zone ownership, as the real one does, and then proves the server; a
// test that needs the server itself to refuse says so.
const mockProveUrlTarget = vi.fn();
const PROOF = Object.freeze({
  host: "example.com",
  ip: "93.184.216.34",
  domainId: 1,
  domain: "example.com",
});
function proofFollowsOwnership() {
  mockProveUrlTarget.mockReset();
  mockProveUrlTarget.mockImplementation(async (url: string, userId: number) =>
    (await mockOwns(url, userId))
      ? { ok: true, target: PROOF }
      : {
          ok: false,
          code: "DOMAIN_NOT_VERIFIED",
          reason: "No verified domain covers this host.",
        },
  );
}
vi.mock("@/lib/domains/target-proof", () => ({
  proveUrlTarget: (...args: unknown[]) => mockProveUrlTarget(...args),
}));

const mockRunSync = vi.fn();
vi.mock("@/lib/scanner/engine", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/scanner/engine")>()),
  runSyncChecksYielding: async (...args: unknown[]) => mockRunSync(...args),
}));
vi.mock("@/lib/scanner/async-checks", () => ({
  runAsyncChecksDetailed: async () => ({ findings: [], incomplete: [] }),
  getPlannedAsyncBranches: () => [],
}));

const { POST } = await import("@/app/api/internal/scan/finding-recheck/route");
const { generateId, legacyFindingId } = await import("@/lib/scanner/_helpers");

const FINDING_ID = "csp-missing--abc123";
const SCAN_URL = "https://example.com/";

function scanRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 501,
    public_id: "p".repeat(32),
    user_id: 42,
    team_id: null,
    status: "completed",
    url: SCAN_URL,
    findings: [{ id: FINDING_ID }, { id: "hsts-missing--def456" }],
    result_meta: {},
    authenticated: false,
    ...overrides,
  };
}

function sync(findings: Vulnerability[]) {
  return {
    findings,
    checksRun: 1,
    checksSkipped: 0,
    checksErrored: 0,
    erroredChecks: [],
    deduped: 0,
  };
}

function post(
  body: unknown = { scanId: "p".repeat(32), findingId: FINDING_ID },
) {
  return POST(
    new NextRequest("http://localhost/api/internal/scan/finding-recheck", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

function sqlCalls(): string[] {
  return mockQuery.mock.calls.map(([sql]) => String(sql));
}

beforeEach(() => {
  counts.clear();
  mockQuery.mockClear();
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({ userId: 42 });
  mockResolveScanRow.mockReset();
  mockResolveScanRow.mockResolvedValue(scanRow());
  mockScanAccess.mockReset();
  mockScanAccess.mockResolvedValue({ canRead: false, canWrite: false });
  mockTargetLimit.mockReset();
  mockTargetLimit.mockResolvedValue({
    allowed: true,
    retryAfterSeconds: 0,
    rootDomain: "example.com",
  });
  mockValidate.mockReset();
  mockValidate.mockResolvedValue({ safe: true });
  mockOwns.mockReset();
  mockOwns.mockResolvedValue(false);
  proofFollowsOwnership();
  mockSafeFetch.mockReset();
  mockSafeFetch.mockImplementation(
    async () =>
      new Response("<html><body>hello</body></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      }),
  );
  mockRunSync.mockReset();
  mockRunSync.mockResolvedValue(sync([]));
});

describe("POST /api/internal/scan/finding-recheck", () => {
  it("marks a finding that is gone fixed, and writes no scan_history row", async () => {
    const res = await post();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.stillPresent).toBe(false);
    expect(Number.isNaN(Date.parse(body.checkedAt))).toBe(false);

    const upsert = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO finding_remediation"),
    );
    expect(upsert?.[1]).toEqual([
      42,
      FINDING_ID,
      SCAN_URL,
      "fixed",
      expect.stringMatching(/^Confirmed by re-check on /),
    ]);
    expect(
      sqlCalls().some((sql) => /INSERT INTO scan_history/i.test(sql)),
    ).toBe(false);
    expect(sqlCalls().some((sql) => /UPDATE scan_history/i.test(sql))).toBe(
      false,
    );
    // Only the finding's own category ran.
    expect(mockRunSync.mock.calls[0][3]).toEqual(["headers"]);
  });

  it("leaves remediation alone when the finding is still there", async () => {
    mockRunSync.mockResolvedValue(sync([{ id: FINDING_ID } as Vulnerability]));
    const res = await post();
    expect(res.status).toBe(200);
    expect((await res.json()).stillPresent).toBe(true);
    expect(sqlCalls().some((sql) => sql.includes("finding_remediation"))).toBe(
      false,
    );
  });

  it("writes the recheck factor onto the stored finding when it is still there", async () => {
    mockRunSync.mockResolvedValue(sync([{ id: FINDING_ID } as Vulnerability]));
    await post();
    const update = mockQuery.mock.calls.find(([sql]) =>
      /UPDATE scan_history/i.test(String(sql)),
    );
    const params = update?.[1] as unknown[];
    expect(params[0]).toBe(501);
    expect(params[1]).toBe(FINDING_ID);
    const patch = JSON.parse(String(params[2]));
    expect(
      patch.confidenceFactors.some(
        (f: { source: string }) => f.source === "recheck",
      ),
    ).toBe(true);
  });

  it("knows a finding on a scan stored before canonical URLs by today's id", async () => {
    const legacyId = legacyFindingId("csp-missing", "https://example.com");
    expect(legacyId).not.toBe(generateId("csp-missing", SCAN_URL));
    mockResolveScanRow.mockResolvedValue(
      scanRow({
        url: "https://example.com",
        findings: [{ id: legacyId, evidence: "No CSP header" }],
      }),
    );
    mockRunSync.mockResolvedValue(
      sync([{ id: generateId("csp-missing", SCAN_URL) } as Vulnerability]),
    );
    const res = await post({ scanId: 501, findingId: legacyId });
    expect(res.status).toBe(200);
    expect((await res.json()).stillPresent).toBe(true);
    expect(sqlCalls().some((sql) => sql.includes("finding_remediation"))).toBe(
      false,
    );
  });

  it("answers 404 for another user's scan, before any request reaches the target", async () => {
    mockResolveScanRow.mockResolvedValue(scanRow({ user_id: 99 }));
    const res = await post();
    expect(res.status).toBe(404);
    expect(mockSafeFetch).not.toHaveBeenCalled();
    expect(counts.size).toBe(0);
  });

  it("lets a teammate who can manage the scan re-check it", async () => {
    mockResolveScanRow.mockResolvedValue(scanRow({ user_id: 99 }));
    mockScanAccess.mockResolvedValue({ canRead: true, canWrite: true });
    const res = await post();
    expect(res.status).toBe(200);
  });

  it("answers 404 for a scan that does not exist and a finding not on the scan", async () => {
    mockResolveScanRow.mockResolvedValueOnce(null);
    expect((await post()).status).toBe(404);
    expect(
      (await post({ scanId: 501, findingId: "csp-missing--nothere" })).status,
    ).toBe(404);
  });

  it("answers 429 on the 21st re-check of the day", async () => {
    for (let i = 0; i < 20; i++) {
      expect((await post()).status).toBe(200);
    }
    const res = await post();
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeTruthy();
    expect((await res.json()).code).toBe("RATE_LIMITED");
    expect(mockSafeFetch).toHaveBeenCalledTimes(20);
  });

  it("answers 401 signed out and 403 while impersonating", async () => {
    mockGetSession.mockResolvedValueOnce(null);
    expect((await post()).status).toBe(401);
    mockGetSession.mockResolvedValueOnce({ userId: 42, impersonatedBy: 1 });
    const res = await post();
    expect(res.status).toBe(403);
    expect((await res.json()).impersonationBlocked).toBe(true);
    expect(mockResolveScanRow).not.toHaveBeenCalled();
  });

  it("refuses a target the SSRF guard refuses", async () => {
    mockValidate.mockResolvedValue({ safe: false, reason: "Private address" });
    const res = await post();
    expect(res.status).toBe(400);
    expect(mockSafeFetch).not.toHaveBeenCalled();
  });

  it("honours the per-target limiter, with the verified-owner exemption", async () => {
    mockTargetLimit.mockResolvedValue({
      allowed: false,
      retryAfterSeconds: 60,
      rootDomain: "example.com",
    });
    expect((await post()).status).toBe(429);
    mockOwns.mockResolvedValue(true);
    expect((await post()).status).toBe(200);
  });

  it("refuses an active-probe re-check with 403 when the server does not prove itself", async () => {
    // The zone is verified; the server the name points at did not serve the
    // token, so no probe is sent to it.
    const probeFinding = "reflected-input-xss--abc123";
    mockResolveScanRow.mockResolvedValue(
      scanRow({ findings: [{ id: probeFinding }] }),
    );
    mockOwns.mockResolvedValue(true);
    mockProveUrlTarget.mockResolvedValue({
      ok: false,
      code: "DOMAIN_NOT_VERIFIED",
      reason: "Prove the server at 151.101.65.10 is yours.",
    });

    const res = await post({ scanId: 501, findingId: probeFinding });

    expect(res.status).toBe(403);
    expect(mockSafeFetch).not.toHaveBeenCalled();
  });

  it("changes nothing when the page could not be fetched", async () => {
    mockSafeFetch.mockRejectedValue(new Error("ECONNREFUSED"));
    const res = await post();
    expect(res.status).toBe(502);
    expect(sqlCalls().some((sql) => sql.includes("finding_remediation"))).toBe(
      false,
    );
  });

  it.each([
    ["a crawl", { result_meta: { crawl: { pages: 3 } } }],
    ["a signed-in scan", { authenticated: true }],
  ])("refuses a finding from %s", async (_label, overrides) => {
    mockResolveScanRow.mockResolvedValue(scanRow(overrides));
    expect((await post()).status).toBe(422);
    expect(mockSafeFetch).not.toHaveBeenCalled();
  });

  it("refuses a finding no single category can see", async () => {
    mockResolveScanRow.mockResolvedValue(
      scanRow({ findings: [{ id: "open-port-6379--x" }] }),
    );
    expect(
      (await post({ scanId: 501, findingId: "open-port-6379--x" })).status,
    ).toBe(422);
  });

  describe("a finding from an active probe", () => {
    const ACTIVE_ID = "reflected-input-xss--abc123";
    beforeEach(() => {
      mockResolveScanRow.mockResolvedValue(
        scanRow({ findings: [{ id: ACTIVE_ID }] }),
      );
    });

    it("is refused with 403 on a URL the user has not verified, and nothing is sent to the target", async () => {
      mockOwns.mockResolvedValue(false);
      const res = await post({ scanId: 501, findingId: ACTIVE_ID });
      expect(res.status).toBe(403);
      expect(mockSafeFetch).not.toHaveBeenCalled();
      expect(mockRunSync).not.toHaveBeenCalled();
    });

    it("runs on a verified URL", async () => {
      mockOwns.mockResolvedValue(true);
      const res = await post({ scanId: 501, findingId: ACTIVE_ID });
      expect(res.status).toBe(200);
      expect(mockRunSync.mock.calls[0][3]).toEqual(["active-probes"]);
    });
  });

  it("answers 409 for a scan that has not finished", async () => {
    mockResolveScanRow.mockResolvedValue(scanRow({ status: "running" }));
    expect((await post()).status).toBe(409);
  });
});
