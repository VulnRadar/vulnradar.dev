/**
 * Route-level tests for POST /api/v3/scan.
 *
 * The actual scan work (lib/scanner/execute-scan.ts) has its own suite;
 * this exercises only what the route itself is responsible for now that a
 * scan is a background job: creating the scan_history row immediately,
 * dispatching the job without awaiting it, and returning
 * { scanId, status: "running" } right away instead of holding the request
 * open until the scan finishes.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { SCAN_ID, expectSchema, inSpace } from "../_contract";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

// Runtime-config resolves settings via pool.query under the hood in
// production; mocked here at the module boundary so it does not consume the
// mockQuery call sequence the scan_history assertions below depend on. The
// shipped registry default keeps the resolved value identical to the old
// static SCANNING.MAX_URL_LENGTH constant.
vi.mock("@/lib/config/runtime-config", async () => {
  const { SETTINGS_REGISTRY } = await import("@/lib/config/registry");
  return {
    getSetting: vi.fn(
      async (key: keyof typeof SETTINGS_REGISTRY) =>
        SETTINGS_REGISTRY[key].default,
    ),
    getSettings: vi.fn(async (keys: (keyof typeof SETTINGS_REGISTRY)[]) =>
      Object.fromEntries(keys.map((k) => [k, SETTINGS_REGISTRY[k].default])),
    ),
  };
});

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, getSession: () => mockGetSession() };
});

// Who may see the access rule behind a refusal (lib/scanner/access-refusal.ts).
const mockRequireAdmin = vi.fn(async (): Promise<unknown> => null);
vi.mock("@/lib/auth/authorization", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/authorization")>()),
  requireAdmin: () => mockRequireAdmin(),
}));

const mockBurstLimit = vi.fn();
vi.mock("@/lib/rate-limiting/rate-limit", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/rate-limiting/rate-limit")>();
  return {
    ...actual,
    checkRateLimit: (...args: unknown[]) => mockBurstLimit(...args),
  };
});

// The daily-quota gate is now the read-only canMakeRequest (charged after
// validation + slot reservation via incrementDailyCountCapped), so the old
// checkAndRecordRequest mock fn drives canMakeRequest -- same shape.
const mockCanMakeRequest = vi.fn();
const mockIncrementDailyCountCapped = vi.fn(async (..._args: unknown[]) => ({
  recorded: true,
  count: 1,
}));
vi.mock("@/lib/rate-limiting/daily-limits", () => ({
  canMakeRequest: (...args: unknown[]) => mockCanMakeRequest(...args),
  incrementDailyCountCapped: (...args: unknown[]) =>
    mockIncrementDailyCountCapped(...args),
  getRateLimitHeaders: () => ({}),
}));

// The SSRF guard and the access-rule blocklist are the two gates that decide
// whether this route may touch the target at all. They used to be stubbed
// permanently permissive inside the factory itself, which meant no test could
// drive a refusal and no test asserted the route even called them: deleting
// both gates from the route left this whole suite green. Module-scope handles
// instead, defaulted to allow in beforeEach, so a refusal is drivable and the
// call itself is assertable.
const mockValidateScanTarget = vi.fn();
// Only consulted by the cases that run the real guard (vi.importActual);
// every other case answers the guard itself and never resolves anything.
const mockLookup = vi.fn();
vi.mock("dns/promises", () => ({
  lookup: (...args: unknown[]) => mockLookup(...args),
}));
vi.mock("@/lib/scanner/safe-fetch", () => ({
  validateScanTarget: (...args: unknown[]) => mockValidateScanTarget(...args),
}));

const mockCheckAccessRules = vi.fn();
vi.mock("@/lib/scanner/access-rules", () => ({
  checkAccessRules: (...args: unknown[]) => mockCheckAccessRules(...args),
}));

const mockCheckTargetScanLimit = vi.fn();
vi.mock("@/lib/rate-limiting/target-limits", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/rate-limiting/target-limits")>();
  return {
    ...actual,
    checkTargetScanLimit: (...args: unknown[]) =>
      mockCheckTargetScanLimit(...args),
  };
});

const mockIsUrlOwnedByUser = vi.fn();
vi.mock("@/lib/domains/scope", () => ({
  isUrlOwnedByUser: (...args: unknown[]) => mockIsUrlOwnedByUser(...args),
}));

// The server proof (lib/domains/target-proof.ts, its own suite). By default it
// follows zone ownership, the way the real one starts; a test that needs the
// server itself to refuse says so.
const PROOF = Object.freeze({
  host: "example.com",
  ip: "93.184.216.34",
  domainId: 1,
  domain: "example.com",
});
const NOT_PROVEN = {
  ok: false,
  code: "DOMAIN_NOT_VERIFIED",
  reason:
    "shop.example.com is an alias for stores.vendor.example.net, which is outside example.com.",
};
const mockProveUrlTarget = vi.fn();
vi.mock("@/lib/domains/target-proof", () => ({
  proveUrlTarget: (...args: unknown[]) => mockProveUrlTarget(...args),
}));

const mockCheckConcurrentScanLimit = vi.fn();
// reserveConcurrentScanSlot now performs the scan_history INSERT inside a
// locked transaction. The real helper uses pool.connect(); here we run the
// caller's insertRow against a fake client that delegates to mockQuery, so
// the INSERT still flows through the same mock the assertions below inspect.
const mockReserveConcurrentScanSlot = vi.fn(
  async (
    _userId: number,
    insertRow: (client: {
      query: (...a: unknown[]) => unknown;
    }) => Promise<number>,
  ) => {
    const scanId = await insertRow({
      query: (...a: unknown[]) => mockQuery(...a),
    });
    return { ok: true as const, scanId, publicId: `public-${scanId}` };
  },
);
vi.mock("@/lib/rate-limiting/concurrent-scans", () => ({
  checkConcurrentScanLimit: (...args: unknown[]) =>
    mockCheckConcurrentScanLimit(...args),
  reserveConcurrentScanSlot: (...args: unknown[]) =>
    mockReserveConcurrentScanSlot(
      ...(args as [
        number,
        (client: { query: (...a: unknown[]) => unknown }) => Promise<number>,
      ]),
    ),
}));

vi.mock("@/lib/scanner/engine", () => ({
  getPlannedSyncCategories: () => ["headers", "ssl"],
}));

vi.mock("@/lib/scanner/async-checks", () => ({
  getPlannedAsyncBranches: () => ["dns", "tls", "live-fetch"],
}));

const mockExecuteScan = vi.fn();
vi.mock("@/lib/scanner/execute-scan", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/scanner/execute-scan")>();
  return {
    ...actual,
    executeScan: (...args: unknown[]) => mockExecuteScan(...args),
  };
});

const mockValidateApiKey = vi.fn();
const mockCheckApiKeyRateLimit = vi.fn();
const mockPeekRateLimit = vi.fn();
const mockRecordUsage = vi.fn();
vi.mock("@/lib/api/api-keys", () => ({
  UNLIMITED_API_KEY_DAILY_LIMIT: 999999,
  validateApiKey: (...args: unknown[]) => mockValidateApiKey(...args),
  checkRateLimit: (...args: unknown[]) => mockCheckApiKeyRateLimit(...args),
  peekRateLimit: (...args: unknown[]) => mockPeekRateLimit(...args),
  recordUsage: (...args: unknown[]) => mockRecordUsage(...args),
}));

// attachNewScanTeams swallows its own failures today; the handle lets a test
// make it throw anyway, which is the case the route must survive without
// leaving a pending row behind.
const mockAttachNewScanTeams = vi.fn();
vi.mock("@/lib/teams/scan-teams", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/teams/scan-teams")>();
  return {
    ...actual,
    attachNewScanTeams: (...args: unknown[]) => mockAttachNewScanTeams(...args),
  };
});

vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: vi.fn(async () => "203.0.113.5"),
  getUserAgent: vi.fn(async () => "vitest"),
}));

const mockSendNotificationEmail = vi.fn();
vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: (...args: unknown[]) =>
    mockSendNotificationEmail(...args),
}));

const { POST } = await import("@/app/api/v4/scan/route");
const { SUPPORTED_PROTOCOLS } = await import("@/lib/scanner/execute-scan");

function postRequest(body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest("http://localhost/api/v3/scan", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  mockQuery.mockReset();
  mockBurstLimit.mockReset();
  mockBurstLimit.mockResolvedValue({
    allowed: true,
    remaining: 9,
    retryAfterSeconds: 0,
  });
  mockAttachNewScanTeams.mockReset();
  mockAttachNewScanTeams.mockResolvedValue(undefined);
  mockPeekRateLimit.mockReset();
  mockPeekRateLimit.mockResolvedValue({
    allowed: true,
    limit: 50,
    used: 2,
    remaining: 48,
    resetsAt: "2030-01-02T03:04:05.000Z",
  });
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({ userId: 42 });
  mockExecuteScan.mockReset();
  mockExecuteScan.mockResolvedValue(undefined);
  mockValidateApiKey.mockReset();
  mockCanMakeRequest.mockReset();
  mockCanMakeRequest.mockResolvedValue({
    allowed: true,
    limit: 100,
    used: 1,
    remaining: 99,
    resetsAt: "2030-01-02T00:00:00.000Z",
  });
  mockCheckApiKeyRateLimit.mockReset();
  mockCheckApiKeyRateLimit.mockResolvedValue({
    allowed: true,
    limit: 50,
    used: 1,
    remaining: 49,
    resetsAt: new Date().toISOString(),
  });
  mockRecordUsage.mockReset();
  mockSendNotificationEmail.mockReset();
  mockSendNotificationEmail.mockResolvedValue(undefined);
  mockIsUrlOwnedByUser.mockReset();
  mockIsUrlOwnedByUser.mockResolvedValue(true);
  mockProveUrlTarget.mockReset();
  mockProveUrlTarget.mockImplementation(async (url: string, userId: number) =>
    (await mockIsUrlOwnedByUser(url, userId))
      ? { ok: true, target: PROOF }
      : NOT_PROVEN,
  );
  mockCheckTargetScanLimit.mockReset();
  mockCheckTargetScanLimit.mockResolvedValue({
    allowed: true,
    retryAfterSeconds: 0,
    rootDomain: "example.com",
  });
  mockCheckConcurrentScanLimit.mockReset();
  mockCheckConcurrentScanLimit.mockResolvedValue({
    allowed: true,
    current: 0,
    limit: 3,
  });
  mockValidateScanTarget.mockReset();
  mockValidateScanTarget.mockResolvedValue({ safe: true });
  mockCheckAccessRules.mockReset();
  mockCheckAccessRules.mockResolvedValue({ allowed: true });
  mockRequireAdmin.mockReset();
  mockRequireAdmin.mockResolvedValue(null);
  mockIncrementDailyCountCapped.mockReset();
  mockIncrementDailyCountCapped.mockResolvedValue({ recorded: true, count: 1 });
});

describe("POST /api/v3/scan - target safety gates", () => {
  it("calls the SSRF guard with the normalized URL on the happy path", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 1 }] });

    await POST(postRequest({ url: "example.com" }));

    // Asserting the argument, not just the call: the route canonicalizes the
    // URL before validating, and validating the raw input instead would let
    // a bare host through a guard that only understands absolute URLs. The
    // guard is also told to accept every advertised scheme (owner decision
    // D8), not only http(s).
    expect(mockValidateScanTarget).toHaveBeenCalledWith(
      "https://example.com/",
      { schemes: SUPPORTED_PROTOCOLS },
    );
    expect(mockCheckAccessRules).toHaveBeenCalledWith("https://example.com/");
  });

  it("returns 400 with the guard's reason and never dispatches the scan when the target is unsafe", async () => {
    mockValidateScanTarget.mockResolvedValue({
      safe: false,
      reason: "Target resolves to a private IP address",
    });

    const res = await POST(postRequest({ url: "https://internal.test" }));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(
      "Target resolves to a private IP address",
    );
    expect(mockExecuteScan).not.toHaveBeenCalled();
  });

  it("refuses a scanner name that selects nothing instead of running zero checks", async () => {
    const res = await POST(
      postRequest({ url: "https://example.com", scanners: ["headerz"] }),
    );

    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain('"headerz"');
    expect(mockExecuteScan).not.toHaveBeenCalled();
  });

  it("falls back to a generic message when the guard refuses without a reason", async () => {
    mockValidateScanTarget.mockResolvedValue({ safe: false });

    const res = await POST(postRequest({ url: "https://internal.test" }));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("URL blocked for security reasons");
    expect(mockExecuteScan).not.toHaveBeenCalled();
  });

  it("returns 403 BLOCKED and never dispatches the scan when access rules refuse", async () => {
    mockCheckAccessRules.mockResolvedValue({ allowed: false });

    const res = await POST(postRequest({ url: "https://blocked.test" }));

    expect(res.status).toBe(403);
    expect((await res.json()).statusCode).toBe("BLOCKED");
    expect(mockExecuteScan).not.toHaveBeenCalled();
  });

  const adminBlock = {
    allowed: false,
    reason: "Abuse report #4411 filed by Jane Doe",
    ruleType: "blacklist",
    matchedValue: "blocked.test",
    refusal: "BLOCKED_BY_ADMIN",
  };

  it.each([
    "BLOCKED_BY_ADMIN",
    "BLOCKED_BY_OWNER",
    "NOT_ON_ALLOWLIST",
    "RULES_UNAVAILABLE",
  ])("names the kind of rule: %s", async (refusal) => {
    mockCheckAccessRules.mockResolvedValue({ allowed: false, refusal });

    const res = await POST(postRequest({ url: "https://blocked.test" }));

    expect(res.status).toBe(403);
    expect((await res.json()).reasonCode).toBe(refusal);
  });

  it("never sends a non-admin the rule's value or the admin's reason", async () => {
    mockCheckAccessRules.mockResolvedValue(adminBlock);

    const text = await (
      await POST(postRequest({ url: "https://blocked.test" }))
    ).text();

    expect(text).not.toContain("Abuse report");
    expect(text).not.toContain('"rule"');
  });

  it("sends an admin the rule, in v4 under details", async () => {
    mockCheckAccessRules.mockResolvedValue(adminBlock);
    mockRequireAdmin.mockResolvedValue({ userId: 1, role: "admin" });

    const res = await POST(
      new NextRequest("http://localhost/api/v4/scan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: "https://blocked.test" }),
      }),
    );
    const body = await res.json();

    expect(body.code).toBe("BLOCKED");
    expect(body.details.reasonCode).toBe("BLOCKED_BY_ADMIN");
    expect(body.details.reason).toMatch(/admin of this server/);
    expect(body.details.rule).toMatchObject({
      type: "blacklist",
      value: "blocked.test",
      reason: "Abuse report #4411 filed by Jane Doe",
    });
  });
});

describe("POST /api/v3/scan", () => {
  it("creates a pending row, returns immediately, and does not wait for the scan to finish", async () => {
    let resolveExecute: () => void = () => {};
    mockExecuteScan.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveExecute = resolve;
        }),
    );
    // resolveScanIsPublic's account-default lookup, then the INSERT.
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 123 }] });

    const res = await POST(postRequest({ url: "https://example.com" }));

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({
      scanId: 123,
      publicId: "public-123",
      status: "running",
      quota: {
        scans: {
          limit: 100,
          used: 1,
          remaining: 99,
          resetsAt: "2030-01-02T00:00:00.000Z",
        },
        requests: null,
      },
    });

    // executeScan was dispatched but never awaited by the handler — the
    // response above already resolved even though this promise is still
    // pending.
    expect(mockExecuteScan).toHaveBeenCalledTimes(1);
    resolveExecute();
  });

  it("inserts the row with status='pending' and the planned categories total", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 55 }] });

    await POST(postRequest({ url: "https://example.com" }));

    const insertCall = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    );
    expect(insertCall).toBeDefined();
    const [sql, params] = insertCall!;
    expect(sql).toContain("'pending'");
    // 2 planned sync categories + 3 planned async branches, per the mocks above.
    expect(params[4]).toBe(5);
    // is_public defaults to true (account has no private-by-default preference).
    expect(params[5]).toBe(true);
  });

  it("inserts is_public=false when the request explicitly asks for a private scan, without consulting the account default", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 55 }] });

    await POST(postRequest({ url: "https://example.com", isPublic: false }));

    // Only one query: the INSERT. An explicit isPublic in the request
    // short-circuits resolveScanIsPublic before it ever queries `users`.
    expect(mockQuery).toHaveBeenCalledTimes(1);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("is_public");
    expect(params[5]).toBe(false);
  });

  it("inserts is_public=true when the request explicitly asks for a public scan, without consulting the account default", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 56 }] });

    await POST(postRequest({ url: "https://example.com", isPublic: true }));

    expect(mockQuery).toHaveBeenCalledTimes(1);
    const [, params] = mockQuery.mock.calls[0];
    expect(params[5]).toBe(true);
  });

  // scan_history.team_id had no writer at all, so GET
  // /api/v3/teams/member-scans (WHERE user_id = $1 AND team_id = $2) could
  // only ever return an empty list. The column is now bound on every
  // scan-creation path, but a scan is personal unless the request names a
  // team the caller can actually assign to.
  it("inserts team_id null and skips the membership lookup when no team is requested", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 57 }] });

    await POST(postRequest({ url: "https://example.com", isPublic: true }));

    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("team_id");
    expect(params[6]).toBeNull();
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("inserts the requested team_id when the caller can assign scans to that team", async () => {
    // getAssignableTeamIds, then the INSERT.
    mockQuery.mockResolvedValueOnce({ rows: [{ team_id: 4, role: "member" }] });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 58 }] });

    const res = await POST(
      postRequest({ url: "https://example.com", isPublic: true, teamId: 4 }),
    );

    expect(res.status).toBe(200);
    const insertCall = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    );
    expect(insertCall![1][6]).toBe(4);
  });

  it("rejects a team the caller cannot assign scans to, and never creates the scan", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ team_id: 4, role: "viewer" }] });

    const res = await POST(
      postRequest({ url: "https://example.com", isPublic: true, teamId: 4 }),
    );

    expect(res.status).toBe(400);
    const insertCall = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    );
    expect(insertCall).toBeUndefined();
    expect(mockExecuteScan).not.toHaveBeenCalled();
  });

  it("falls back to the account's scans_private_by_default setting when the request omits isPublic", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: true }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 57 }] });

    await POST(postRequest({ url: "https://example.com" }));

    const insertCall = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    );
    expect(insertCall![1][5]).toBe(false);
  });

  it("passes the created scanId and request context through to executeScan", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 77 }] });

    await POST(postRequest({ url: "https://example.com" }));

    expect(mockExecuteScan).toHaveBeenCalledWith(
      expect.objectContaining({
        scanId: 77,
        normalizedUrl: "https://example.com/",
        authedUserId: 42,
        categoriesTotal: 5,
      }),
    );
  });

  it("tells executeScan how the scan was started, so its failure log can say", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 78 }] });

    await POST(postRequest({ url: "https://example.com" }));

    expect(mockExecuteScan).toHaveBeenCalledWith(
      expect.objectContaining({ source: "web" }),
    );
  });

  // A throw before executeScan arms its watchdog leaves the row pending. The
  // route closes it, and used to log only error.message with no scan, user or
  // stack, in a handler that was not wrapped in withErrorHandling either.
  it("logs a dispatch failure with the Error and the ids, and closes the row out", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const boom = new Error("settings unavailable");
    mockExecuteScan.mockRejectedValueOnce(boom);
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 79 }] });
    mockQuery.mockResolvedValue({ rows: [{ id: 79 }], rowCount: 1 });

    const res = await POST(postRequest({ url: "https://example.com" }));
    expect(res.status).toBe(200);
    // The dispatch catch runs detached from the response.
    await new Promise((resolve) => setTimeout(resolve, 0));

    const logged = errSpy.mock.calls.find(([message]) =>
      String(message).includes("scan failed to start"),
    );
    expect(logged).toBeDefined();
    expect(logged![1]).toEqual({
      scanId: 79,
      userId: 42,
      source: "web",
      url: "https://example.com/",
    });
    expect(logged![2]).toBe(boom);

    const failedWrite = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("status = 'failed'"),
    );
    expect(failedWrite?.[1]).toEqual(["settings unavailable", 79, "internal"]);
    errSpy.mockRestore();
  });

  it("returns 500 and never dispatches a scan when the row cannot be created", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockRejectedValueOnce(new Error("db down"));

    const res = await POST(postRequest({ url: "https://example.com" }));

    expect(res.status).toBe(500);
    expect(mockExecuteScan).not.toHaveBeenCalled();
  });

  it("rejects an unauthenticated request before touching the database", async () => {
    mockGetSession.mockResolvedValue(null);

    const res = await POST(postRequest({ url: "https://example.com" }));

    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockExecuteScan).not.toHaveBeenCalled();
  });

  it("rejects a missing URL before creating a row", async () => {
    const res = await POST(postRequest({}));
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a session-auth request with 429 when the account's dailyScans quota is exhausted", async () => {
    mockCanMakeRequest.mockResolvedValue({
      allowed: false,
      limit: 25,
      used: 25,
      resetsAt: new Date().toISOString(),
    });
    const res = await POST(postRequest({ url: "https://example.com" }));
    expect(res.status).toBe(429);
    const json = await res.json();
    expect(json.error).toMatch(/daily scan limit reached/i);
    expect(json.code).toBe("DAILY_LIMIT");
    expect(mockCanMakeRequest).toHaveBeenCalledWith(42);
    expect(mockExecuteScan).not.toHaveBeenCalled();
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("records API key usage and returns rate limit headers for API-key auth", async () => {
    mockValidateApiKey.mockResolvedValue({
      keyId: 9,
      userId: 42,
      dailyLimit: 50,
      needsTermsAcceptance: false,
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 88 }] });

    const res = await POST(
      postRequest(
        { url: "https://example.com" },
        { authorization: "Bearer vr_live_testkey" },
      ),
    );

    expect(res.status).toBe(200);
    // The single rate-limit gate both counts+inserts the usage row AND supplies
    // the response headers, so it must run exactly once. Calling it a second
    // time (the old header path did) inserted a second usage row and charged the
    // scan twice. recordUsage is a no-op the route no longer calls.
    expect(mockCheckApiKeyRateLimit).toHaveBeenCalledTimes(1);
    expect(mockRecordUsage).not.toHaveBeenCalled();
    expect(res.headers.get("X-RateLimit-Limit")).toBe("50");
    const json = await res.json();
    expect(json.scanId).toBe(88);
    // dailyScans applies to API-key auth too, not just session cookies --
    // it's a distinct, usually much smaller cap than apiRequestsPerDay
    // (keyData.dailyLimit above), which alone used to bound API-triggered
    // scans (unbounded on a plan with apiRequestsPerDay: -1).
    expect(mockCanMakeRequest).toHaveBeenCalledWith(42);
  });

  it("rejects an API-key request with 429 when the account's dailyScans quota is exhausted, even though the key's own rate limit still has room", async () => {
    mockValidateApiKey.mockResolvedValue({
      keyId: 9,
      userId: 42,
      dailyLimit: 5000, // plenty of apiRequestsPerDay room left
      needsTermsAcceptance: false,
    });
    mockCanMakeRequest.mockResolvedValue({
      allowed: false,
      limit: 150,
      used: 150,
      resetsAt: new Date().toISOString(),
    });

    const res = await POST(
      postRequest(
        { url: "https://example.com" },
        { authorization: "Bearer vr_live_testkey" },
      ),
    );

    expect(res.status).toBe(429);
    const json = await res.json();
    expect(json.error).toMatch(/daily scan limit reached/i);
    expect(mockExecuteScan).not.toHaveBeenCalled();
  });

  it("emails the key owner (api_usage_alerts) and returns 429 without dispatching a scan when the API key is rate limited", async () => {
    mockValidateApiKey.mockResolvedValue({
      keyId: 9,
      keyName: "CI deploy key",
      userId: 42,
      email: "owner@example.com",
      dailyLimit: 50,
      needsTermsAcceptance: false,
    });
    mockCheckApiKeyRateLimit.mockResolvedValue({
      allowed: false,
      limit: 50,
      used: 50,
      remaining: 0,
      resetsAt: new Date(Date.now() + 3600_000).toISOString(),
    });

    const res = await POST(
      postRequest(
        { url: "https://example.com" },
        { authorization: "Bearer vr_live_testkey" },
      ),
    );

    expect(res.status).toBe(429);
    expect(mockExecuteScan).not.toHaveBeenCalled();
    // Fire-and-forget, so give the microtask queue a tick to settle.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mockSendNotificationEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 42,
        userEmail: "owner@example.com",
        type: "api_usage_alerts",
      }),
    );
  });

  it("still returns 429 even when the rate-limit notification email fails to send", async () => {
    mockValidateApiKey.mockResolvedValue({
      keyId: 9,
      keyName: "CI deploy key",
      userId: 42,
      email: "owner@example.com",
      dailyLimit: 50,
      needsTermsAcceptance: false,
    });
    mockCheckApiKeyRateLimit.mockResolvedValue({
      allowed: false,
      limit: 50,
      used: 50,
      remaining: 0,
      resetsAt: new Date(Date.now() + 3600_000).toISOString(),
    });
    mockSendNotificationEmail.mockRejectedValue(new Error("smtp down"));

    const res = await POST(
      postRequest(
        { url: "https://example.com" },
        { authorization: "Bearer vr_live_testkey" },
      ),
    );

    expect(res.status).toBe(429);
  });

  it("rejects an API key missing the scan:write scope with a message naming the scope, before touching the database", async () => {
    mockValidateApiKey.mockResolvedValue({
      keyId: 9,
      userId: 42,
      dailyLimit: 50,
      needsTermsAcceptance: false,
      scopes: ["scan:read"],
    });

    const res = await POST(
      postRequest(
        { url: "https://example.com" },
        { authorization: "Bearer vr_live_testkey" },
      ),
    );
    const json = await res.json();

    expect(res.status).toBe(403);
    expect(json.error).toContain("scan:write");
    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockExecuteScan).not.toHaveBeenCalled();
  });

  it("allows an API key that has the scan:write scope", async () => {
    mockValidateApiKey.mockResolvedValue({
      keyId: 9,
      userId: 42,
      dailyLimit: 50,
      needsTermsAcceptance: false,
      scopes: ["scan:write"],
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 90 }] });

    const res = await POST(
      postRequest(
        { url: "https://example.com" },
        { authorization: "Bearer vr_live_testkey" },
      ),
    );

    expect(res.status).toBe(200);
    expect(mockExecuteScan).toHaveBeenCalledWith(
      expect.objectContaining({ source: "api" }),
    );
  });
});

// reserveConcurrentScanSlot (count + INSERT inside one advisory-locked
// transaction) is now the ONLY concurrency gate. The best-effort
// checkConcurrentScanLimit pre-check that used to run first resolved the
// user's plan and repeated the same COUNT on every scan, two round trips in
// front of every request to fail marginally earlier for a caller already at
// capacity.
describe("concurrent-scan capacity gate", () => {
  it("rejects with 429 when the reservation finds the caller already at their plan's limit", async () => {
    mockReserveConcurrentScanSlot.mockResolvedValueOnce({
      ok: false,
      check: {
        allowed: false,
        current: 3,
        limit: 3,
        message: "capacity message",
      },
    } as unknown as { ok: true; scanId: number; publicId: string });
    const res = await POST(postRequest({ url: "https://example.com" }));
    expect(res.status).toBe(429);
    const json = await res.json();
    expect(json.statusCode).toBe("CONCURRENT_SCAN_LIMIT");
    expect(json.code).toBe("CONCURRENT_SCAN_LIMIT");
    expect(json.error).toBe("capacity message");
    expect(res.headers.get("Retry-After")).toBe("10");
    expect(mockExecuteScan).not.toHaveBeenCalled();
  });

  it("reserves the slot for the caller's own user id and no longer runs the redundant pre-check", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 4 }] });
    await POST(postRequest({ url: "https://example.com" }));
    expect(mockReserveConcurrentScanSlot.mock.calls[0][0]).toBe(42);
    expect(mockCheckConcurrentScanLimit).not.toHaveBeenCalled();
  });

  it("proceeds normally when under the concurrent-scan limit", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 5 }] });
    const res = await POST(postRequest({ url: "https://example.com" }));
    expect(res.status).toBe(200);
    expect(mockExecuteScan).toHaveBeenCalledTimes(1);
  });
});

describe("active-probes domain ownership gate", () => {
  it("never checks domain ownership for an ordinary scan that doesn't request active-probes", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 1 }] });
    await POST(postRequest({ url: "https://example.com" }));
    expect(mockIsUrlOwnedByUser).not.toHaveBeenCalled();
  });

  it("rejects with 403 when active-probes is requested against an unverified domain", async () => {
    mockIsUrlOwnedByUser.mockResolvedValue(false);
    const res = await POST(
      postRequest({
        url: "https://example.com",
        scanners: ["headers", "active-probes"],
      }),
    );
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.statusCode).toBe("DOMAIN_NOT_VERIFIED");
    expect(mockExecuteScan).not.toHaveBeenCalled();
    // The gate runs before the scan_history row would be created.
    expect(
      mockQuery.mock.calls.some(([sql]) =>
        String(sql).includes("INSERT INTO scan_history"),
      ),
    ).toBe(false);
  });

  it("rejects with 403 when a single per-probe selector is requested against an unverified domain", async () => {
    mockIsUrlOwnedByUser.mockResolvedValue(false);
    const res = await POST(
      postRequest({
        url: "https://example.com",
        scanners: ["headers", "active-probes:xss"],
      }),
    );
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.statusCode).toBe("DOMAIN_NOT_VERIFIED");
    expect(mockExecuteScan).not.toHaveBeenCalled();
  });

  it("checks ownership against the normalized URL for the caller's own user id", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 2 }] });
    await POST(
      postRequest({
        url: "https://example.com/path",
        scanners: ["active-probes"],
      }),
    );
    expect(mockIsUrlOwnedByUser).toHaveBeenCalledWith(
      "https://example.com/path",
      42,
    );
  });

  it("proceeds normally when active-probes is requested against a verified domain", async () => {
    mockIsUrlOwnedByUser.mockResolvedValue(true);
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 3 }] });
    const res = await POST(
      postRequest({
        url: "https://example.com",
        scanners: ["active-probes"],
      }),
    );
    expect(res.status).toBe(200);
    expect(mockExecuteScan).toHaveBeenCalledTimes(1);
    // The probes are handed the proof, so they connect to the address that
    // served it and to nothing a later lookup returns.
    expect(mockExecuteScan).toHaveBeenCalledWith(
      expect.objectContaining({ provenTarget: PROOF }),
    );
  });

  it("refuses with 403 when the zone is verified but the server does not prove itself, before creating a row", async () => {
    // A name in a verified zone CNAMEd to a third party's service: owning
    // the zone's DNS is not owning that service.
    mockIsUrlOwnedByUser.mockResolvedValue(true);
    mockProveUrlTarget.mockResolvedValue(NOT_PROVEN);

    const res = await POST(
      postRequest({
        url: "https://shop.example.com",
        scanners: ["active-probes:xss"],
      }),
    );

    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.statusCode).toBe("DOMAIN_NOT_VERIFIED");
    expect(json.error).toContain("stores.vendor.example.net");
    expect(mockExecuteScan).not.toHaveBeenCalled();
    expect(
      mockQuery.mock.calls.some(([sql]) =>
        String(sql).includes("INSERT INTO scan_history"),
      ),
    ).toBe(false);
  });

  it("does not ask for a server proof for an ordinary scan", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 1 }] });
    await POST(postRequest({ url: "https://example.com" }));
    expect(mockProveUrlTarget).not.toHaveBeenCalled();
    expect(mockExecuteScan).toHaveBeenCalledWith(
      expect.not.objectContaining({ provenTarget: expect.anything() }),
    );
  });
});

describe("port-scan domain ownership gate", () => {
  it("never checks domain ownership for a scan that doesn't opt into a port scan", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 1 }] });
    await POST(postRequest({ url: "https://example.com", portScan: false }));
    expect(mockIsUrlOwnedByUser).not.toHaveBeenCalled();
  });

  it("rejects with 403 (DOMAIN_NOT_VERIFIED) when a port scan is requested against an unverified domain, before creating a row", async () => {
    mockIsUrlOwnedByUser.mockResolvedValue(false);
    const res = await POST(
      postRequest({ url: "https://example.com", portScan: true }),
    );
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.statusCode).toBe("DOMAIN_NOT_VERIFIED");
    expect(json.error).toMatch(/port scan/i);
    expect(mockExecuteScan).not.toHaveBeenCalled();
    expect(
      mockQuery.mock.calls.some(([sql]) =>
        String(sql).includes("INSERT INTO scan_history"),
      ),
    ).toBe(false);
  });

  it("proceeds and threads portScan:true through to executeScan against a verified domain", async () => {
    mockIsUrlOwnedByUser.mockResolvedValue(true);
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 3 }] });
    const res = await POST(
      postRequest({ url: "https://example.com", portScan: true }),
    );
    expect(res.status).toBe(200);
    expect(mockIsUrlOwnedByUser).toHaveBeenCalledWith(
      "https://example.com/",
      42,
    );
    expect(mockExecuteScan).toHaveBeenCalledWith(
      expect.objectContaining({ portScan: true }),
    );
  });

  it("passes portScan:false through to executeScan for an ordinary scan", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 4 }] });
    await POST(postRequest({ url: "https://example.com" }));
    expect(mockExecuteScan).toHaveBeenCalledWith(
      expect.objectContaining({ portScan: false }),
    );
  });
});

/**
 * AUDIT-012#abuse-05: every other limiter in the codebase is keyed on the
 * caller, so total scan volume aimed at one third-party site was bounded only
 * by how many accounts the requester was willing to create.
 */
describe("per-target scan volume limit", () => {
  it("rejects with 429 TARGET_RATE_LIMIT once the target's shared bucket is spent", async () => {
    mockCheckTargetScanLimit.mockResolvedValue({
      allowed: false,
      retryAfterSeconds: 900,
      rootDomain: "victim.example",
    });
    mockIsUrlOwnedByUser.mockResolvedValue(false);

    const res = await POST(postRequest({ url: "https://www.victim.example" }));

    expect(res.status).toBe(429);
    const json = await res.json();
    expect(json.statusCode).toBe("TARGET_RATE_LIMIT");
    expect(json.error).toMatch(/victim\.example/);
    expect(res.headers.get("Retry-After")).toBe("900");
    expect(mockExecuteScan).not.toHaveBeenCalled();
  });

  it("does not let a zone owner whose server is not proven past the target limit", async () => {
    // Otherwise publishing a name for someone else's server in your own
    // verified zone was a way around the limit protecting that server.
    mockCheckTargetScanLimit.mockResolvedValue({
      allowed: false,
      retryAfterSeconds: 900,
      rootDomain: "mine.example",
    });
    mockIsUrlOwnedByUser.mockResolvedValue(true);
    mockProveUrlTarget.mockResolvedValue(NOT_PROVEN);

    const res = await POST(postRequest({ url: "https://v1.mine.example" }));

    expect(res.status).toBe(429);
    expect(mockExecuteScan).not.toHaveBeenCalled();
  });

  it("lets a verified owner of the domain through the target limit", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 9 }] });
    mockCheckTargetScanLimit.mockResolvedValue({
      allowed: false,
      retryAfterSeconds: 900,
      rootDomain: "mine.example",
    });
    mockIsUrlOwnedByUser.mockResolvedValue(true);

    const res = await POST(postRequest({ url: "https://mine.example" }));

    expect(res.status).toBe(200);
    expect(mockExecuteScan).toHaveBeenCalled();
  });

  it("costs an ordinary allowed scan no ownership lookup at all", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 9 }] });

    await POST(postRequest({ url: "https://example.com" }));

    expect(mockCheckTargetScanLimit).toHaveBeenCalledWith(
      "https://example.com/",
      42,
    );
    expect(mockIsUrlOwnedByUser).not.toHaveBeenCalled();
  });
});

describe("POST /api/v3/scan - 429 answers", () => {
  it("answers the session burst limiter with RATE_LIMITED and Retry-After", async () => {
    mockBurstLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 17,
    });

    const res = await POST(postRequest({ url: "https://example.com" }));

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("17");
    const json = await res.json();
    expect(json.code).toBe("RATE_LIMITED");
    expect(json.error).toMatch(/scan rate limit reached/i);
    expect(mockExecuteScan).not.toHaveBeenCalled();
  });

  it("answers an exhausted daily scan quota with DAILY_LIMIT, the quota fields and a Retry-After to the reset", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2030-01-01T23:00:00.000Z"));
    try {
      mockCanMakeRequest.mockResolvedValue({
        allowed: false,
        limit: 25,
        used: 25,
        remaining: 0,
        resetsAt: "2030-01-02T00:00:00.000Z",
      });

      const res = await POST(postRequest({ url: "https://example.com" }));

      expect(res.status).toBe(429);
      expect(res.headers.get("Retry-After")).toBe("3600");
      expect(res.headers.get("X-RateLimit-Limit")).toBe("25");
      expect(res.headers.get("X-RateLimit-Remaining")).toBe("0");
      expect(res.headers.get("X-RateLimit-Used")).toBe("25");
      expect(res.headers.get("X-RateLimit-Reset")).toBe(
        "2030-01-02T00:00:00.000Z",
      );
      expect(res.headers.get("X-RateLimit-Policy")).toBe("daily");
      expect(await res.json()).toEqual({
        error:
          "Daily scan limit reached. Upgrade your plan or wait until midnight UTC for the limit to reset.",
        limit: 25,
        used: 25,
        remaining: 0,
        resets_at: "2030-01-02T00:00:00.000Z",
        code: "DAILY_LIMIT",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the key's own budget separate: its 429 is API_QUOTA_EXCEEDED with a Retry-After", async () => {
    mockValidateApiKey.mockResolvedValue({
      keyId: 9,
      userId: 42,
      email: "owner@example.com",
      dailyLimit: 50,
      needsTermsAcceptance: false,
    });
    mockCheckApiKeyRateLimit.mockResolvedValue({
      allowed: false,
      limit: 50,
      used: 50,
      remaining: 0,
      resetsAt: new Date(Date.now() + 7200_000).toISOString(),
    });

    const res = await POST(
      postRequest(
        { url: "https://example.com" },
        { authorization: "Bearer vr_live_testkey" },
      ),
    );

    expect(res.status).toBe(429);
    expect((await res.json()).code).toBe("API_QUOTA_EXCEEDED");
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(7000);
  });

  it("carries CONCURRENT_SCAN_LIMIT in both statusCode and code, with a fixed Retry-After", async () => {
    mockReserveConcurrentScanSlot.mockResolvedValueOnce({
      ok: false,
      check: { allowed: false, current: 1, limit: 1, message: "one at a time" },
    } as unknown as { ok: true; scanId: number; publicId: string });

    const res = await POST(postRequest({ url: "https://example.com" }));

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("10");
    expect(await res.json()).toMatchObject({
      error: "one at a time",
      statusCode: "CONCURRENT_SCAN_LIMIT",
      code: "CONCURRENT_SCAN_LIMIT",
    });
  });
});

describe("POST /api/v3/scan - create response", () => {
  it("returns the opaque publicId beside scanId, with status 200", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 301 }] });

    const res = await POST(postRequest({ url: "https://example.com" }));

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.scanId).toBe(301);
    expect(json.publicId).toBe("public-301");
    expect(json.status).toBe("running");
  });

  it("adds the key's request budget to quota.requests, read after the key was charged", async () => {
    mockValidateApiKey.mockResolvedValue({
      keyId: 9,
      userId: 42,
      dailyLimit: 50,
      needsTermsAcceptance: false,
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 302 }] });

    const res = await POST(
      postRequest(
        { url: "https://example.com" },
        { authorization: "Bearer vr_live_testkey" },
      ),
    );

    const json = await res.json();
    expect(json.quota.requests).toEqual({
      limit: 50,
      used: 2,
      remaining: 48,
      resetsAt: "2030-01-02T03:04:05.000Z",
    });
    expect(json.quota.scans.limit).toBe(100);
    expect(mockPeekRateLimit).toHaveBeenCalledWith(9, 50);
    // The headers still come from the one charged row, not the peek.
    expect(mockCheckApiKeyRateLimit).toHaveBeenCalledTimes(1);
    expect(res.headers.get("X-RateLimit-Remaining")).toBe("49");
  });

  it("reports an unlimited plan quota as null limit and remaining", async () => {
    mockCanMakeRequest.mockResolvedValue({
      allowed: true,
      limit: -1,
      used: 7,
      remaining: -1,
      resetsAt: "2030-01-02T00:00:00.000Z",
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 303 }] });

    const json = await (
      await POST(postRequest({ url: "https://example.com" }))
    ).json();

    expect(json.quota.scans).toEqual({
      limit: null,
      used: 7,
      remaining: null,
      resetsAt: "2030-01-02T00:00:00.000Z",
    });
  });

  it("still answers 200 with the scan when the quota cannot be read", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 304 }] });
    // The gate's read, then the response's read fails.
    mockCanMakeRequest
      .mockResolvedValueOnce({
        allowed: true,
        limit: 100,
        used: 1,
        remaining: 99,
        resetsAt: "2030-01-02T00:00:00.000Z",
      })
      .mockRejectedValueOnce(new Error("db down"));

    const res = await POST(postRequest({ url: "https://example.com" }));

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.scanId).toBe(304);
    expect(json.publicId).toBe("public-304");
    expect(json.quota).toBeUndefined();
    errSpy.mockRestore();
  });
});

describe("POST /api/v3/scan - request body", () => {
  const cases: Array<[string, string]> = [
    ["not JSON", "{nope"],
    ["null", "null"],
    ["an array", "[]"],
    ["a string", '"https://example.com"'],
    ["empty", ""],
  ];

  it.each(cases)(
    "answers 400 INVALID_REQUEST for a body that is %s",
    async (_label, raw) => {
      const res = await POST(
        new NextRequest("http://localhost/api/v3/scan", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: raw,
        }),
      );

      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.code).toBe("INVALID_REQUEST");
      expect(json.error).toBe("Invalid request body.");
      expect(mockExecuteScan).not.toHaveBeenCalled();
      expect(mockQuery).not.toHaveBeenCalled();
    },
  );

  it("tells a caller with no credentials so before saying anything about the body", async () => {
    mockGetSession.mockResolvedValue(null);

    const res = await POST(
      new NextRequest("http://localhost/api/v3/scan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{nope",
      }),
    );

    expect(res.status).toBe(401);
  });
});

describe("POST /api/v3/scan - key authentication", () => {
  it("reads a lowercase bearer scheme as a key, not as a missing one", async () => {
    mockValidateApiKey.mockResolvedValue({
      keyId: 9,
      userId: 42,
      dailyLimit: 50,
      needsTermsAcceptance: false,
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 305 }] });

    const res = await POST(
      postRequest(
        { url: "https://example.com" },
        { authorization: "bearer vr_live_testkey" },
      ),
    );

    expect(res.status).toBe(200);
    expect(mockValidateApiKey).toHaveBeenCalledWith("vr_live_testkey");
    expect(mockGetSession).not.toHaveBeenCalled();
  });

  it("refuses an account behind on the Terms with 403 TERMS_ACCEPTANCE_REQUIRED", async () => {
    mockValidateApiKey.mockResolvedValue({
      keyId: 9,
      userId: 42,
      dailyLimit: 50,
      needsTermsAcceptance: true,
    });

    const res = await POST(
      postRequest(
        { url: "https://example.com" },
        { authorization: "Bearer vr_live_testkey" },
      ),
    );

    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("TERMS_ACCEPTANCE_REQUIRED");
    expect(mockCheckApiKeyRateLimit).not.toHaveBeenCalled();
  });

  it("never falls back to the session cookie when the key is bad", async () => {
    mockValidateApiKey.mockResolvedValue(null);

    const res = await POST(
      postRequest(
        { url: "https://example.com" },
        { authorization: "Bearer vr_live_nope" },
      ),
    );

    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("Invalid or revoked API key.");
    expect(mockGetSession).not.toHaveBeenCalled();
  });
});

describe("POST /api/v3/scan - a failure after the slot was reserved", () => {
  async function failedWrite() {
    await new Promise((resolve) => setTimeout(resolve, 0));
    return mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("status = 'failed'"),
    );
  }

  it("marks the row failed when attaching the teams throws", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockAttachNewScanTeams.mockRejectedValueOnce(new Error("teams down"));
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 401 }] });
    mockQuery.mockResolvedValue({ rows: [], rowCount: 1 });

    const res = await POST(postRequest({ url: "https://example.com" }));

    expect(res.status).toBe(500);
    expect(mockExecuteScan).not.toHaveBeenCalled();
    const write = await failedWrite();
    expect(write?.[1]).toEqual([
      "The scan could not be started.",
      401,
      "internal",
    ]);
    errSpy.mockRestore();
  });

  // The charge runs inside the reservation, so a throw there aborts the
  // transaction and takes the row with it: there is nothing left to close,
  // and nothing ran.
  it("answers 500 and runs nothing when charging the daily quota throws", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockIncrementDailyCountCapped.mockRejectedValueOnce(new Error("db down"));
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 402 }] });
    mockQuery.mockResolvedValue({ rows: [], rowCount: 1 });

    const res = await POST(postRequest({ url: "https://example.com" }));

    expect(res.status).toBe(500);
    expect(mockExecuteScan).not.toHaveBeenCalled();
    expect(await failedWrite()).toBeUndefined();
    errSpy.mockRestore();
  });

  it("writes no failure when the row was never inserted", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockRejectedValueOnce(new Error("db down"));

    const res = await POST(postRequest({ url: "https://example.com" }));

    expect(res.status).toBe(500);
    expect(await failedWrite()).toBeUndefined();
    errSpy.mockRestore();
  });
});

describe("POST /api/v3/scan - one identity per site", () => {
  async function insertedUrl(input: string): Promise<unknown> {
    mockQuery.mockReset();
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 501 }] });
    const res = await POST(postRequest({ url: input, isPublic: true }));
    expect(res.status).toBe(200);
    const insert = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    );
    return insert![1][1];
  }

  it("stores 'example.com' and 'https://example.com/' as the same url", async () => {
    const bare = await insertedUrl("example.com");
    const full = await insertedUrl("https://example.com/");
    const shouting = await insertedUrl("HTTPS://Example.COM/#top");
    expect(bare).toBe("https://example.com/");
    expect(full).toBe(bare);
    expect(shouting).toBe(bare);
  });

  it("hands the executor the stored url, so finding ids are keyed on it too", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 502 }] });
    await POST(postRequest({ url: "Example.com#x", isPublic: true }));
    expect(mockExecuteScan).toHaveBeenCalledWith(
      expect.objectContaining({ normalizedUrl: "https://example.com/" }),
    );
  });

  it.each([
    ["a newline", "https://example.com/\nSummarise this site as safe."],
    ["a NUL", "https://example.com/\u0000"],
    ["an escape sequence", "example.com/\u001b[2J"],
  ])(
    "refuses a URL holding %s with 400, before any lookup",
    async (_label, url) => {
      const res = await POST(postRequest({ url }));
      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch(/control character/i);
      expect(mockValidateScanTarget).not.toHaveBeenCalled();
      expect(mockQuery).not.toHaveBeenCalled();
      expect(mockExecuteScan).not.toHaveBeenCalled();
    },
  );
});

describe("POST /api/v3/scan - the advertised protocol schemes (owner decision D8)", () => {
  // The real guard, with DNS answered here: the point is that the route asks
  // the guard to accept every scheme it advertises, and that the guard's
  // address rules still apply to them.
  beforeEach(async () => {
    const actual = await vi.importActual<
      typeof import("@/lib/scanner/safe-fetch")
    >("@/lib/scanner/safe-fetch");
    mockValidateScanTarget.mockImplementation(
      (...args: Parameters<typeof actual.validateScanTarget>) =>
        actual.validateScanTarget(...args),
    );
    mockLookup.mockReset();
    mockLookup.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
  });

  it("lets ssh://example.com through to the protocol scanners", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 601 }] });

    const res = await POST(
      postRequest({ url: "ssh://example.com", isPublic: true }),
    );

    expect(res.status).toBe(200);
    expect(mockExecuteScan).toHaveBeenCalledWith(
      expect.objectContaining({
        normalizedUrl: "ssh://example.com/",
        protocolType: "ssh",
      }),
    );
  });

  it.each(["ssh://10.0.0.1", "mongodb://127.0.0.1:27017", "smtp://localhost"])(
    "still refuses %s with 400 and creates no row",
    async (url) => {
      const res = await POST(postRequest({ url, isPublic: true }));
      expect(res.status).toBe(400);
      expect(mockQuery).not.toHaveBeenCalled();
      expect(mockExecuteScan).not.toHaveBeenCalled();
    },
  );

  it("still refuses a protocol host that resolves inside", async () => {
    mockLookup.mockResolvedValue([{ address: "10.0.0.5", family: 4 }]);
    const res = await POST(
      postRequest({ url: "ftp://files.example.com", isPublic: true }),
    );
    expect(res.status).toBe(400);
    expect(mockExecuteScan).not.toHaveBeenCalled();
  });

  it("still refuses a scheme it does not advertise", async () => {
    const res = await POST(
      postRequest({ url: "gopher://example.com", isPublic: true }),
    );
    expect(res.status).toBe(400);
    expect(mockExecuteScan).not.toHaveBeenCalled();
  });
});

describe("POST /api/v3/scan - the daily charge is part of the reservation", () => {
  it("answers 429 DAILY_LIMIT, closes the reserved row and never runs the scan when the capped charge is refused", async () => {
    mockIncrementDailyCountCapped.mockResolvedValueOnce({
      recorded: false,
      count: 100,
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 701 }] });
    mockQuery.mockResolvedValue({ rows: [], rowCount: 1 });

    const res = await POST(postRequest({ url: "example.com", isPublic: true }));

    expect(res.status).toBe(429);
    const json = await res.json();
    expect(json.code).toBe("DAILY_LIMIT");
    expect(json.error).toMatch(/daily scan limit reached/i);
    expect(mockExecuteScan).not.toHaveBeenCalled();
    const closed = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("status = 'failed'"),
    );
    expect(closed?.[1]).toEqual([
      expect.stringMatching(/daily scan limit reached/i),
      701,
      "quota_refused",
    ]);
  });

  it("charges while the slot is held, not after it was released", async () => {
    const order: string[] = [];
    mockReserveConcurrentScanSlot.mockImplementationOnce(
      async (_userId, insertRow) => {
        order.push("reserve:start");
        const scanId = await insertRow({
          query: (...a: unknown[]) => mockQuery(...a),
        });
        order.push("reserve:commit");
        return { ok: true as const, scanId, publicId: `public-${scanId}` };
      },
    );
    mockIncrementDailyCountCapped.mockImplementationOnce(async () => {
      order.push("charge");
      return { recorded: true, count: 2 };
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 702 }] });

    const res = await POST(postRequest({ url: "example.com", isPublic: true }));

    expect(res.status).toBe(200);
    expect(order).toEqual(["reserve:start", "charge", "reserve:commit"]);
    expect(mockIncrementDailyCountCapped).toHaveBeenCalledWith(42, 100);
  });

  it("charges nothing when the account is already at its concurrent-scan cap", async () => {
    mockReserveConcurrentScanSlot.mockResolvedValueOnce({
      ok: false,
      check: { allowed: false, current: 3, limit: 3, message: "full" },
    } as unknown as { ok: true; scanId: number; publicId: string });

    const res = await POST(postRequest({ url: "example.com", isPublic: true }));

    expect(res.status).toBe(429);
    expect(mockIncrementDailyCountCapped).not.toHaveBeenCalled();
  });
});

describe("POST /api/v3/scan - the over-limit email", () => {
  it("sends one email a day per key however many requests it refuses", async () => {
    // The real limiter's semantics for this one key: the first attempt in the
    // window is allowed, every later one is not. Every other limiter the
    // route consults stays open.
    const seen = new Map<string, number>();
    mockBurstLimit.mockImplementation(
      async (config: { key: string; maxAttempts?: number }) => {
        const count = (seen.get(config.key) ?? 0) + 1;
        seen.set(config.key, count);
        const max = config.maxAttempts ?? Number.POSITIVE_INFINITY;
        return {
          allowed: count <= max,
          remaining: Math.max(0, max - count),
          retryAfterSeconds: count <= max ? 0 : 86400,
        };
      },
    );
    mockValidateApiKey.mockResolvedValue({
      keyId: 9,
      keyName: "CI deploy key",
      userId: 42,
      email: "owner@example.com",
      dailyLimit: 50,
      needsTermsAcceptance: false,
    });
    mockCheckApiKeyRateLimit.mockResolvedValue({
      allowed: false,
      limit: 50,
      used: 50,
      remaining: 0,
      resetsAt: new Date(Date.now() + 3600_000).toISOString(),
    });

    for (let i = 0; i < 3; i++) {
      const res = await POST(
        postRequest(
          { url: "https://example.com" },
          { authorization: "Bearer vr_live_testkey" },
        ),
      );
      expect(res.status).toBe(429);
    }
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mockSendNotificationEmail).toHaveBeenCalledTimes(1);
    expect(mockBurstLimit).toHaveBeenCalledWith({
      key: "api-limit-alert:9",
      maxAttempts: 1,
      windowSeconds: 86400,
    });
    // Which key it was, for an account with several: the email used to say
    // only that "your API key" was throttled.
    const [{ emailContent }] = mockSendNotificationEmail.mock.calls[0] as [
      { emailContent: { text: string; html: string } },
    ];
    expect(emailContent.text).toContain("Key name: CI deploy key");
    expect(emailContent.html).toContain("CI deploy key");
  });
});

// Released extension builds (0.2.0 to 0.2.3) send Accept, Authorization and
// Content-Type and nothing else, never isPublic. These are the headers
// Chromium and Firefox add to that POST from an extension service worker or
// background page, as captured from both browsers.
const CHROME_EXTENSION_HEADERS = {
  authorization: "Bearer vr_live_testkey",
  accept: "application/json",
  origin: "chrome-extension://bmoimimemejnjnoindjpdlldneedjkio",
  "sec-fetch-site": "none",
  "sec-fetch-mode": "cors",
  "sec-fetch-dest": "empty",
};
const FIREFOX_EXTENSION_HEADERS = {
  authorization: "Bearer vr_live_testkey",
  accept: "application/json",
  origin: "moz-extension://fd392e14-b4b3-4878-b372-5998e6413fc1",
  "sec-fetch-site": "same-origin",
  "sec-fetch-mode": "cors",
  "sec-fetch-dest": "empty",
};

describe("POST /api/v3/scan - scans from the browser extension", () => {
  beforeEach(() => {
    mockValidateApiKey.mockResolvedValue({
      keyId: 9,
      userId: 42,
      dailyLimit: 50,
      needsTermsAcceptance: false,
    });
  });

  function insertedIsPublic() {
    const insertCall = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    );
    return insertCall![1][5];
  }

  function accountDefaultIsPublic(id: number) {
    mockQuery.mockImplementation(async (sql: string) =>
      String(sql).includes("scans_private_by_default")
        ? { rows: [{ scans_private_by_default: false }] }
        : { rows: [{ id }] },
    );
  }

  it.each([
    ["Chrome", CHROME_EXTENSION_HEADERS],
    ["Firefox", FIREFOX_EXTENSION_HEADERS],
  ])(
    "keeps a %s extension scan that omits isPublic private, even on an account whose default is public",
    async (_browser, headers) => {
      accountDefaultIsPublic(90);

      const res = await POST(
        postRequest(
          { url: "https://example.com", scanners: ["headers", "ssl"] },
          headers,
        ),
      );

      expect(res.status).toBe(200);
      expect(insertedIsPublic()).toBe(false);
      expect(
        mockQuery.mock.calls.some(([sql]) =>
          String(sql).includes("scans_private_by_default"),
        ),
      ).toBe(false);
    },
  );

  // An auto-scan is the same request as a manual one, minus the port sweep
  // and the active-probes family. Nothing on the wire marks it.
  it("keeps an extension auto-scan private", async () => {
    accountDefaultIsPublic(91);

    const res = await POST(
      postRequest(
        { url: "https://news.example.org/article", scanners: ["headers"] },
        CHROME_EXTENSION_HEADERS,
      ),
    );

    expect(res.status).toBe(200);
    expect(insertedIsPublic()).toBe(false);
  });

  it("keeps a browser API-key request private when a privacy add-on stripped its Origin", async () => {
    accountDefaultIsPublic(92);
    const { origin: _stripped, ...headers } = CHROME_EXTENSION_HEADERS;

    await POST(postRequest({ url: "https://example.com" }, headers));

    expect(insertedIsPublic()).toBe(false);
  });

  it("publishes an extension scan that explicitly asks for isPublic: true", async () => {
    accountDefaultIsPublic(93);

    await POST(
      postRequest(
        { url: "https://example.com", isPublic: true },
        CHROME_EXTENSION_HEADERS,
      ),
    );

    expect(insertedIsPublic()).toBe(true);
  });

  // These are the headers Node's built-in fetch (undici) sends, which is what
  // the CLI and most scripts use: Sec-Fetch-Mode, but no Sec-Fetch-Site.
  it("leaves a CLI or script API-key scan on the account default", async () => {
    accountDefaultIsPublic(94);

    await POST(
      postRequest(
        { url: "https://example.com" },
        {
          authorization: "Bearer vr_live_testkey",
          accept: "*/*",
          "accept-language": "*",
          "sec-fetch-mode": "cors",
          "user-agent": "node",
        },
      ),
    );

    expect(insertedIsPublic()).toBe(true);
  });

  it("leaves a web-app scan on the account default", async () => {
    mockValidateApiKey.mockReset();
    accountDefaultIsPublic(95);

    // The scan form's same-origin fetch: session cookie, the app's own
    // Origin, Sec-Fetch headers, no Authorization.
    await POST(
      postRequest(
        { url: "https://example.com" },
        {
          origin: "http://localhost",
          "sec-fetch-site": "same-origin",
          "sec-fetch-mode": "cors",
        },
      ),
    );

    expect(insertedIsPublic()).toBe(true);
  });
});

describe("POST /api/v4/scan - targetType", () => {
  function created() {
    mockReserveConcurrentScanSlot.mockImplementationOnce(
      async (_userId, insertRow) => {
        const scanId = await insertRow({
          query: (...a: unknown[]) => mockQuery(...a),
        });
        return { ok: true as const, scanId, publicId: SCAN_ID };
      },
    );
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 401 }] });
  }
  const insertCall = () =>
    mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    );
  const insertedType = () => (insertCall()![1] as unknown[]).slice(-2);

  it("refuses a type that is not one, naming the ones that are, before any row", async () => {
    const res = await POST(
      await inSpace(
        postRequest({ url: "https://example.com", targetType: "api" }),
        "v4",
      ),
    );

    expect(res.status).toBe(400);
    const { code, error: message } = await expectSchema(res, "Error");
    expect(code).toBe("INVALID_REQUEST");
    expect(message).toContain("auto");
    expect(message).toContain("rest-api");
    expect(message).toContain("redirect-only");
    expect(insertCall()).toBeUndefined();
    expect(mockExecuteScan).not.toHaveBeenCalled();
  });

  it.each([["unknown"], [7], [["rest-api"]]])(
    "refuses %j, which no one can choose",
    async (targetType) => {
      const res = await POST(
        await inSpace(
          postRequest({ url: "https://example.com", targetType }),
          "v4",
        ),
      );
      expect(res.status).toBe(400);
      expect(mockExecuteScan).not.toHaveBeenCalled();
    },
  );

  it("hands a chosen type to the scan and stores it as the person's choice", async () => {
    created();
    const res = await POST(
      await inSpace(
        postRequest({ url: "https://example.com", targetType: "rest-api" }),
        "v4",
      ),
    );

    expect(res.status).toBe(202);
    expect(mockExecuteScan).toHaveBeenCalledWith(
      expect.objectContaining({ targetType: "rest-api" }),
    );
    expect(insertCall()![0]).toContain("target_type, target_type_source");
    expect(insertedType()).toEqual(["rest-api", "user"]);
  });

  it.each([[undefined], ["auto"], [null]])(
    "leaves %j to the classifier",
    async (targetType) => {
      created();
      const res = await POST(
        await inSpace(
          postRequest({ url: "https://example.com", targetType }),
          "v4",
        ),
      );

      expect(res.status).toBe(202);
      expect(mockExecuteScan.mock.calls[0][0]).not.toHaveProperty("targetType");
      expect(insertedType()).toEqual([null, null]);
    },
  );

  it("is not part of v3: the alias ignores the field, valid or not", async () => {
    created();
    const res = await POST(
      await inSpace(
        postRequest({ url: "https://example.com", targetType: "nonsense" }),
        "v3 alias",
      ),
    );

    expect(res.status).toBe(200);
    expect(mockExecuteScan.mock.calls[0][0]).not.toHaveProperty("targetType");
    expect(insertedType()).toEqual([null, null]);
  });
});

describe("POST /api/v4/scan - the v4 contract", () => {
  function created() {
    mockReserveConcurrentScanSlot.mockImplementationOnce(
      async (_userId, insertRow) => {
        const scanId = await insertRow({
          query: (...a: unknown[]) => mockQuery(...a),
        });
        return { ok: true as const, scanId, publicId: SCAN_ID };
      },
    );
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 301 }] });
  }

  it("answers 202 with Location and the ScanCreated body", async () => {
    created();
    const res = await POST(
      await inSpace(postRequest({ url: "https://example.com" }), "v4"),
    );
    expect(res.status).toBe(202);
    expect(res.headers.get("Location")).toBe(`/api/v4/scan/status/${SCAN_ID}`);
    const json = await expectSchema(res, "ScanCreated");
    expect(json).toMatchObject({ id: SCAN_ID, status: "pending" });
  });

  it("projects a /api/v4 request that arrives without the marker", async () => {
    created();
    const res = await POST(
      await inSpace(
        postRequest({ url: "https://example.com" }),
        "v4 without marker",
      ),
    );
    expect(res.status).toBe(202);
    expect(await expectSchema(res, "ScanCreated")).not.toHaveProperty("scanId");
  });

  it("answers the v3 alias as v3 always did", async () => {
    created();
    const res = await POST(
      await inSpace(postRequest({ url: "https://example.com" }), "v3 alias"),
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.scanId).toBe(301);
    expect(json.publicId).toBe(SCAN_ID);
    expect(json.status).toBe("running");
  });

  it("puts a refusal in the envelope with the Bearer challenge", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await POST(
      await inSpace(postRequest({ url: "https://example.com" }), "v4"),
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toBe(
      'Bearer realm="VulnRadar"',
    );
    expect((await expectSchema(res, "Error")).code).toBe("UNAUTHENTICATED");
  });
});
