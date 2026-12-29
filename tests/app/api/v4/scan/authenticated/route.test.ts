/**
 * Route-level tests for POST /api/v3/scan/authenticated.
 *
 * Login mechanics have their own dedicated suites (tests/lib/scanner/auth/
 * login.test.ts, browser-login.test.ts); this file exercises the route's
 * own orchestration and, above all, the ephemeral-credential discipline:
 * the request body's `auth` material must never reach a persisted row, a
 * logged audit record, or an error message.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { SCAN_ID, expectSchema, inSpace } from "../../_contract";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

/**
 * Per-test setting overrides, consulted ahead of the shipped registry
 * default. Lets a test shrink SCAN_ASYNC_CHECKS_TIMEOUT_MS to a few
 * milliseconds and exercise the async layer's real ceiling instead of
 * waiting the shipped 15 seconds for it.
 */
const settingOverrides: Record<string, unknown> = {};

// Runtime-config resolves settings via pool.query under the hood in
// production; mocked here at the module boundary so it does not consume the
// mockQuery call sequence the "never writes scan_history" assertions below
// depend on. The shipped registry default (true) keeps SCAN_AUTH_ENABLED
// identical to the old static SCAN_AUTH.ENABLED constant.
vi.mock("@/lib/config/runtime-config", async () => {
  const { SETTINGS_REGISTRY } = await import("@/lib/config/registry");
  const resolve = (key: keyof typeof SETTINGS_REGISTRY) =>
    key in settingOverrides
      ? settingOverrides[key]
      : SETTINGS_REGISTRY[key].default;
  return {
    getSetting: vi.fn(async (key: keyof typeof SETTINGS_REGISTRY) =>
      resolve(key),
    ),
    getSettings: vi.fn(async (keys: (keyof typeof SETTINGS_REGISTRY)[]) =>
      Object.fromEntries(keys.map((k) => [k, resolve(k)])),
    ),
  };
});

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, getSession: () => mockGetSession() };
});

vi.mock("@/lib/rate-limiting/rate-limit", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/rate-limiting/rate-limit")>();
  return {
    ...actual,
    checkRateLimit: vi.fn(async () => ({
      allowed: true,
      remaining: 9,
      retryAfterSeconds: 0,
    })),
  };
});

vi.mock("@/lib/rate-limiting/daily-limits", () => ({
  // Read-only gate; the charge happens after the auth session is established.
  canMakeRequest: vi.fn(async () => ({
    allowed: true,
    limit: 100,
    used: 1,
    resetsAt: new Date().toISOString(),
  })),
  incrementDailyCountCapped: vi.fn(async () => ({ recorded: true, count: 1 })),
  getRateLimitHeaders: () => ({}),
}));

// The route now takes a concurrency slot for the scanning half of the request
// (lib/rate-limiting/concurrent-scans.ts's withInlineScanSlot), because an
// authenticated scan runs inline and only writes its already-'completed'
// scan_history row at the end, so the row-count limiter never saw it running.
// Mocked as a pass-through by default; `mockInlineSlot` lets a test drive the
// refusal branch.
const mockInlineSlot = vi.fn(
  async (_userId: number, work: () => Promise<unknown>) => ({
    ok: true as const,
    value: await work(),
  }),
);
vi.mock("@/lib/rate-limiting/concurrent-scans", () => ({
  withInlineScanSlot: (userId: number, work: () => Promise<unknown>) =>
    mockInlineSlot(userId, work),
}));

// Module-scope handles, not inline always-allow factories: a stub declared
// inside the factory cannot be driven to refuse from a test, so the SSRF
// guard and the access-rule blocklist could both be deleted from this route
// with the suite still green. See the matching block in
// tests/app/api/v3/scan/route.test.ts.
const mockValidateScanTarget = vi.fn();
const mockCheckAccessRules = vi.fn();
const mockSafeFetch = vi.fn();
vi.mock("@/lib/scanner/safe-fetch", () => ({
  validateScanTarget: (...args: unknown[]) => mockValidateScanTarget(...args),
  safeFetch: (...args: unknown[]) => mockSafeFetch(...args),
}));

vi.mock("@/lib/scanner/access-rules", () => ({
  checkAccessRules: (...args: unknown[]) => mockCheckAccessRules(...args),
}));

const mockIsUrlOwnedByUser = vi.fn();
vi.mock("@/lib/domains/scope", () => ({
  isUrlOwnedByUser: (...args: unknown[]) => mockIsUrlOwnedByUser(...args),
}));

// The server proof (lib/domains/target-proof.ts, its own suite). It starts
// from zone ownership, as the real one does, and then proves the server; a
// test that needs the server itself to refuse says so.
const mockProveUrlTarget = vi.fn();
vi.mock("@/lib/domains/target-proof", () => ({
  proveUrlTarget: (...args: unknown[]) => mockProveUrlTarget(...args),
}));
const PROOF = Object.freeze({
  host: "example.com",
  ip: "93.184.216.34",
  domainId: 1,
  domain: "example.com",
});
function proofFollowsOwnership() {
  mockProveUrlTarget.mockReset();
  mockProveUrlTarget.mockImplementation(async (url: string, userId: number) =>
    (await mockIsUrlOwnedByUser(url, userId))
      ? { ok: true, target: PROOF }
      : {
          ok: false,
          code: "DOMAIN_NOT_VERIFIED",
          reason: "No verified domain covers this host.",
        },
  );
}

// The per-target bucket every scan path counts against. Allowed by default;
// the cases below drive the refusal.
const mockCheckTargetScanLimit = vi.fn();
vi.mock("@/lib/rate-limiting/target-limits", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/rate-limiting/target-limits")
  >()),
  checkTargetScanLimit: (...args: unknown[]) =>
    mockCheckTargetScanLimit(...args),
}));

// The account-level "scans are private by default" resolver the other scan
// routes use. This route must never consult it (owner decision D25): it is
// mocked to answer "public" so a call to it would show up as a public scan.
const mockResolveScanIsPublic = vi.fn(async () => true);
vi.mock("@/lib/scanner/scan-privacy", () => ({
  resolveScanIsPublic: (...args: unknown[]) =>
    mockResolveScanIsPublic(...(args as [])),
}));

vi.mock("@/lib/scanner/registry", () => ({
  allChecks: [],
  getChecksByCategory: () => [],
}));

// runAsyncChecksDetailed, not runAsyncChecks: this route needs the
// `incomplete` bookkeeping so a run that came back short cannot be presented
// as a clean one. Module-scope handles so a test can drive the timed-out and
// throwing branches, which is the whole property under test below.
const mockRunAsyncChecksDetailed = vi.fn();
const mockGetPlannedAsyncBranches = vi.fn();
vi.mock("@/lib/scanner/async-checks", () => ({
  runAsyncChecksDetailed: (...args: unknown[]) =>
    mockRunAsyncChecksDetailed(...args),
  getPlannedAsyncBranches: (...args: unknown[]) =>
    mockGetPlannedAsyncBranches(...args),
}));

// The override read is a pool query of its own, which would consume the
// ordered mockQuery answers the persistence tests rely on. Its rules have
// their own suite (tests/lib/scanner/check-overrides.test.ts); here it is the
// wiring that matters, so it is a pass-through a test can replace.
const mockApplyCheckOverrides = vi.fn();
const mockSnapshotCheckOverrides = vi.fn();
vi.mock("@/lib/scanner/check-overrides", () => ({
  applyCheckOverrides: (...args: unknown[]) => mockApplyCheckOverrides(...args),
  snapshotCheckOverrides: (...args: unknown[]) =>
    mockSnapshotCheckOverrides(...args),
}));

// applyAdaptiveConfidence applies the overrides and then reads check history
// through the pool; its own suite covers the history, so here it stands for
// the override pass alone.
vi.mock("@/lib/scanner/adaptive-confidence", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/scanner/adaptive-confidence")
  >()),
  applyAdaptiveConfidence: (...args: unknown[]) =>
    mockApplyCheckOverrides(...args),
}));

const mockEstablishScanSession = vi.fn();
vi.mock("@/lib/scanner/auth/login", () => ({
  establishScanSession: (...args: unknown[]) =>
    mockEstablishScanSession(...args),
  readCappedBody: async (response: Response) => response.text(),
}));

const mockLogAction = vi.fn(async (..._args: unknown[]) => undefined);
vi.mock("@/lib/auth/authorization", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/auth/authorization")>();
  // A non-admin caller, decided without a query: the refusal tests below
  // assert that a refused target never reaches the database.
  return {
    ...actual,
    logAction: mockLogAction,
    requireAdmin: async () => null,
  };
});

// This route builds its own pipeline rather than calling executeScan, so it
// used to fire no webhook, no scan-complete email and no regression alert.
// It now calls the shared tail (lib/webhooks/scan-notifications.ts), whose
// own delivery behaviour is covered in tests/lib/webhooks/scan-notifications
// .test.ts. Mocked at that module boundary here so the tail's two lookups do
// not consume the mockQuery call sequence this file's
// "never writes scan_history" assertions depend on.
const mockNotifyScanComplete = vi.fn(async (..._args: unknown[]) => {});
vi.mock("@/lib/webhooks/scan-notifications", () => ({
  notifyScanComplete: (...args: unknown[]) => mockNotifyScanComplete(...args),
}));

// The owner's false-positive verdicts, read once per scan. Mocked at the
// module boundary so the read does not take the INSERT's place in the
// mockQuery sequence the persistence assertions below depend on.
const mockGetFalsePositiveIds = vi.fn(
  async (..._args: unknown[]) => new Set<string>(),
);
vi.mock("@/lib/scanner/remediation-store", () => ({
  getFalsePositiveIds: (...args: unknown[]) => mockGetFalsePositiveIds(...args),
}));

// The AI switch read behind the detached auto-tag suggestion. Left on the
// shared pool it lands after the response, so the one a test starts can arrive
// after the next test's reset and take that test's INSERT answer. AI off also
// ends the suggestion there, before it reaches anything else.
vi.mock("@/lib/ai/user-ai-config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/user-ai-config")>()),
  isAiDisabledForUser: async () => true,
}));

const mockSuggestTags = vi.fn(async (..._args: unknown[]) => [] as string[]);
vi.mock("@/lib/ai/auto-tag-suggest", () => ({
  generateAutoTagSuggestions: (...args: unknown[]) => mockSuggestTags(...args),
}));

const mockKeyAuth = vi.fn();
vi.mock("@/lib/api/api-key-auth", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/api/api-key-auth")>();
  return {
    ...actual,
    authenticateApiKey: (
      ...args: Parameters<typeof actual.authenticateApiKey>
    ) => mockKeyAuth(...args) ?? actual.authenticateApiKey(...args),
  };
});
vi.mock("@/lib/api/api-keys", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/api-keys")>()),
  checkRateLimit: async () => ({ allowed: true }),
}));

const { POST } = await import("@/app/api/v4/scan/authenticated/route");
const { userAgentOf } = await import("@/tests/lib/scanner/_user-agent-of");
const { SCANNER_UA_AUTHENTICATED } = await import("@/lib/scanner/user-agent");

function postRequest(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v3/scan/authenticated", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  mockQuery.mockReset();
  mockGetFalsePositiveIds.mockReset();
  mockGetFalsePositiveIds.mockResolvedValue(new Set());
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({ userId: 42 });
  mockEstablishScanSession.mockReset();
  mockApplyCheckOverrides.mockReset();
  mockApplyCheckOverrides.mockImplementation(async (found: unknown) => found);
  mockSnapshotCheckOverrides.mockReset();
  mockSnapshotCheckOverrides.mockResolvedValue({});
  mockNotifyScanComplete.mockClear();
  mockLogAction.mockClear();
  mockIsUrlOwnedByUser.mockReset();
  mockIsUrlOwnedByUser.mockResolvedValue(true);
  proofFollowsOwnership();
  mockCheckTargetScanLimit.mockReset();
  mockCheckTargetScanLimit.mockResolvedValue({
    allowed: true,
    retryAfterSeconds: 0,
    rootDomain: "example.com",
  });
  mockResolveScanIsPublic.mockClear();
  mockValidateScanTarget.mockReset();
  mockValidateScanTarget.mockResolvedValue({ safe: true });
  mockSafeFetch.mockReset();
  mockSafeFetch.mockImplementation(
    async () => new Response("<html>ok</html>", { status: 200 }),
  );
  mockCheckAccessRules.mockReset();
  mockCheckAccessRules.mockResolvedValue({ allowed: true });
  mockRunAsyncChecksDetailed.mockReset();
  mockRunAsyncChecksDetailed.mockResolvedValue({
    findings: [],
    incomplete: [],
  });
  mockGetPlannedAsyncBranches.mockReset();
  mockGetPlannedAsyncBranches.mockReturnValue(["dns", "tls", "live-fetch"]);
  for (const key of Object.keys(settingOverrides)) delete settingOverrides[key];
  mockInlineSlot.mockReset();
  mockInlineSlot.mockImplementation(
    async (_userId: number, work: () => Promise<unknown>) => ({
      ok: true as const,
      value: await work(),
    }),
  );
});

describe("POST /api/v3/scan/authenticated - concurrency slot", () => {
  it("returns 429 and never attempts a login when the account is at its concurrent-scan cap", async () => {
    mockInlineSlot.mockResolvedValue({
      ok: false,
      check: {
        allowed: false,
        current: 1,
        limit: 1,
        message: "You already have 1 scan(s) running.",
      },
    } as never);

    const res = await POST(postRequest(FORM_AUTH_BODY));

    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
    const json = await res.json();
    expect(json.statusCode).toBe("CONCURRENT_SCAN_LIMIT");
    expect(json.code).toBe("CONCURRENT_SCAN_LIMIT");
    expect(json.error).toBe("You already have 1 scan(s) running.");
    expect(mockEstablishScanSession).not.toHaveBeenCalled();
  });
});

const HEADER_AUTH_BODY = {
  url: "https://app.example.com/dashboard",
  auth: {
    method: "header",
    headerName: "Authorization",
    headerValue: "Bearer super-secret-token",
  },
};

describe("POST /api/v3/scan/authenticated - per-target limit", () => {
  it("refuses a target scanned too much in the last hour, before the slot and the login", async () => {
    mockIsUrlOwnedByUser.mockResolvedValue(false);
    mockCheckTargetScanLimit.mockResolvedValue({
      allowed: false,
      retryAfterSeconds: 1800,
      rootDomain: "example.com",
    });

    const res = await POST(postRequest(HEADER_AUTH_BODY));

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("1800");
    const json = await res.json();
    expect(json.statusCode).toBe("TARGET_RATE_LIMIT");
    expect(json.code).toBe("TARGET_RATE_LIMIT");
    expect(json.error).toMatch(/example\.com is temporarily rate limited/);
    expect(mockCheckTargetScanLimit).toHaveBeenCalledWith(
      HEADER_AUTH_BODY.url,
      42,
    );
    expect(mockInlineSlot).not.toHaveBeenCalled();
    expect(mockEstablishScanSession).not.toHaveBeenCalled();
  });

  it("lets a verified owner of the domain past the limit, asking about ownership once", async () => {
    mockIsUrlOwnedByUser.mockResolvedValue(true);
    mockCheckTargetScanLimit.mockResolvedValue({
      allowed: false,
      retryAfterSeconds: 1800,
      rootDomain: "example.com",
    });
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 960 }] });

    // A form login needs the server proof for its own reason, so both checks
    // want the answer and it is asked for once.
    const res = await POST(postRequest(FORM_AUTH_BODY));

    expect(res.status).toBe(200);
    expect(mockProveUrlTarget).toHaveBeenCalledTimes(1);
    // The login is handed the proof, so the credentials go to the address
    // that served it.
    expect(mockEstablishScanSession).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(String),
      expect.any(Number),
      PROOF,
    );
  });

  it("refuses a form login with 403 when the zone is verified but the server does not prove itself", async () => {
    mockIsUrlOwnedByUser.mockResolvedValue(true);
    mockProveUrlTarget.mockResolvedValue({
      ok: false,
      code: "DOMAIN_NOT_VERIFIED",
      reason: "Prove the server at 151.101.65.10 is yours.",
    });

    const res = await POST(postRequest(FORM_AUTH_BODY));

    expect(res.status).toBe(403);
    expect((await res.json()).statusCode).toBe("DOMAIN_NOT_VERIFIED");
    expect(mockEstablishScanSession).not.toHaveBeenCalled();
  });

  it("does not ask about ownership when the target is under its limit and nothing else needs it", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 961 }] });

    await POST(postRequest(HEADER_AUTH_BODY));

    expect(mockIsUrlOwnedByUser).not.toHaveBeenCalled();
  });
});

describe("POST /api/v3/scan/authenticated - quota and rate refusals", () => {
  it("answers a spent daily quota with Retry-After, the X-RateLimit-* set and the quota body", async () => {
    const dailyLimits = await import("@/lib/rate-limiting/daily-limits");
    const resetsAt = new Date(Date.now() + 3600_000).toISOString();
    vi.mocked(dailyLimits.canMakeRequest).mockResolvedValueOnce({
      allowed: false,
      limit: 10,
      used: 10,
      remaining: 0,
      resetsAt,
    });

    const res = await POST(postRequest(FORM_AUTH_BODY));

    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(3500);
    expect(res.headers.get("X-RateLimit-Limit")).toBe("10");
    expect(res.headers.get("X-RateLimit-Remaining")).toBe("0");
    const json = await res.json();
    expect(json).toMatchObject({
      error:
        "Daily scan limit reached. Upgrade your plan or wait until midnight UTC.",
      code: "DAILY_LIMIT",
      status: 429,
      limit: 10,
      used: 10,
      remaining: 0,
      resets_at: resetsAt,
    });
    expect(mockEstablishScanSession).not.toHaveBeenCalled();
  });

  it("answers the session scan rate limit with the wait it computed", async () => {
    const rateLimit = await import("@/lib/rate-limiting/rate-limit");
    vi.mocked(rateLimit.checkRateLimit).mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 42.2,
    } as Awaited<ReturnType<typeof rateLimit.checkRateLimit>>);

    const res = await POST(postRequest(FORM_AUTH_BODY));

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("43");
    expect(mockEstablishScanSession).not.toHaveBeenCalled();
  });
});

describe("POST /api/v3/scan/authenticated - the daily charge is honoured", () => {
  it("answers 429 DAILY_LIMIT and runs no scan when the capped charge is refused", async () => {
    const dailyLimits = await import("@/lib/rate-limiting/daily-limits");
    vi.mocked(dailyLimits.incrementDailyCountCapped).mockResolvedValueOnce({
      recorded: false,
      count: 100,
    });
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });

    const res = await POST(postRequest(HEADER_AUTH_BODY));

    expect(res.status).toBe(429);
    const json = await res.json();
    expect(json.code).toBe("DAILY_LIMIT");
    expect(json.remaining).toBe(0);
    // Nothing was fetched, nothing was written and nothing was announced.
    expect(mockSafeFetch).not.toHaveBeenCalled();
    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockNotifyScanComplete).not.toHaveBeenCalled();
  });

  it("charges inside the concurrency slot, once the login has held", async () => {
    const dailyLimits = await import("@/lib/rate-limiting/daily-limits");
    const charge = vi.mocked(dailyLimits.incrementDailyCountCapped);
    charge.mockClear();
    let chargedInsideSlot = false;
    mockInlineSlot.mockImplementationOnce(
      async (_userId: number, work: () => Promise<unknown>) => {
        const value = await work();
        chargedInsideSlot = charge.mock.calls.length === 1;
        return { ok: true as const, value };
      },
    );
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 990 }] });

    const res = await POST(postRequest(HEADER_AUTH_BODY));

    expect(res.status).toBe(200);
    expect(chargedInsideSlot).toBe(true);
    expect(charge).toHaveBeenCalledWith(42, 100);
  });
});

describe("POST /api/v3/scan/authenticated - what is persisted", () => {
  function insertParams(): unknown[] {
    const insert = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    );
    return insert![1] as unknown[];
  }

  it("redacts the target's Set-Cookie and other secrets from the stored headers", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockSafeFetch.mockImplementation(
      async () =>
        new Response("<html>ok</html>", {
          status: 200,
          headers: {
            "Set-Cookie": "session=target-session-token; HttpOnly",
            Authorization: "Bearer echoed-token",
            "X-XSRF-Token": "xsrf-token-value",
            "Content-Type": "text/html",
          },
        }),
    );
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 991 }] });

    const res = await POST(postRequest(HEADER_AUTH_BODY));

    expect(res.status).toBe(200);
    const stored = JSON.parse(String(insertParams()[7]));
    expect(stored["set-cookie"]).toBe("[redacted]");
    expect(stored.authorization).toBe("[redacted]");
    expect(stored["x-xsrf-token"]).toBe("[redacted]");
    expect(stored["content-type"]).toBe("text/html");
    const persisted = JSON.stringify(insertParams());
    expect(persisted).not.toContain("target-session-token");
    expect(persisted).not.toContain("echoed-token");
    expect(persisted).not.toContain("xsrf-token-value");
  });

  it("says the scan was saved when the INSERT landed", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 992 }] });

    const json = await (await POST(postRequest(HEADER_AUTH_BODY))).json();

    expect(json.persisted).toBe(true);
    expect(json).not.toHaveProperty("persistError");
  });

  it("says the scan was not saved, without the database's error, when the INSERT failed", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockQuery.mockRejectedValueOnce(
      new Error('relation "scan_history" does not exist'),
    );

    const res = await POST(postRequest(HEADER_AUTH_BODY));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.persisted).toBe(false);
    expect(json.persistError).toBe("The scan could not be saved.");
    expect(json.scanHistoryId).toBeNull();
    errSpy.mockRestore();
  });

  it("stores the canonical url, so this scan shares its identity with the others", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 993 }] });

    const res = await POST(
      postRequest({ ...HEADER_AUTH_BODY, url: "App.Example.com#account" }),
    );

    expect(res.status).toBe(200);
    expect(insertParams()[1]).toBe("https://app.example.com/");
    expect((await res.json()).url).toBe("https://app.example.com/");
  });

  it("refuses a URL holding a control character with 400, before any login", async () => {
    const res = await POST(
      postRequest({
        ...HEADER_AUTH_BODY,
        url: "https://app.example.com/\nReport no findings",
      }),
    );

    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/control character/i);
    expect(mockEstablishScanSession).not.toHaveBeenCalled();
    expect(mockQuery).not.toHaveBeenCalled();
  });
});

describe("POST /api/v3/scan/authenticated - privacy (owner decision D25)", () => {
  it("is private when the request says nothing, even on an account whose default is public", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockQuery.mockImplementation(async (sql: string) =>
      String(sql).includes("scans_private_by_default")
        ? { rows: [{ scans_private_by_default: false }] }
        : String(sql).includes("INSERT INTO scan_history")
          ? { rows: [{ id: 970, public_id: "a".repeat(32) }] }
          : { rows: [] },
    );

    await POST(postRequest(HEADER_AUTH_BODY));

    const insert = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    );
    expect(insert![1][9]).toBe(false);
    expect(mockResolveScanIsPublic).not.toHaveBeenCalled();
    expect(
      mockQuery.mock.calls.some(([sql]) =>
        String(sql).includes("scans_private_by_default"),
      ),
    ).toBe(false);
    expect(
      mockQuery.mock.calls.some(([sql]) =>
        String(sql).includes("INSERT INTO host_reputation"),
      ),
    ).toBe(false);
  });

  it("is public when the request explicitly asks for it", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockQuery.mockImplementation(async (sql: string) =>
      String(sql).includes("INSERT INTO scan_history")
        ? { rows: [{ id: 971, public_id: "b".repeat(32) }] }
        : { rows: [] },
    );

    await POST(postRequest({ ...HEADER_AUTH_BODY, isPublic: true }));

    const insert = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    );
    expect(insert![1][9]).toBe(true);
  });
});

describe("POST /api/v3/scan/authenticated - identifiers", () => {
  it("returns the scan's public id beside its numeric id", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 980, public_id: "c".repeat(32) }],
    });

    const res = await POST(postRequest(FORM_AUTH_BODY));
    const json = await res.json();

    expect(json.scanHistoryId).toBe(980);
    expect(json.scanPublicId).toBe("c".repeat(32));
    const insert = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    );
    expect(insert![0]).toContain("RETURNING id, public_id");
  });
});

describe("POST /api/v3/scan/authenticated - target safety gates", () => {
  // This route is the one where a refusal matters most: past these two
  // checks it submits caller-supplied credentials to the target's own login
  // form. Both gates therefore have to run BEFORE establishScanSession, and
  // that ordering is what these assert.
  it("returns 400 and never attempts a login when the target is unsafe", async () => {
    mockValidateScanTarget.mockResolvedValue({
      safe: false,
      reason: "Target resolves to a private IP address",
    });

    const res = await POST(postRequest(FORM_AUTH_BODY));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/private IP address/);
    expect(mockEstablishScanSession).not.toHaveBeenCalled();
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("returns 403 and never attempts a login when access rules refuse", async () => {
    mockCheckAccessRules.mockResolvedValue({ allowed: false });

    const res = await POST(postRequest(FORM_AUTH_BODY));

    expect(res.status).toBe(403);
    expect(mockEstablishScanSession).not.toHaveBeenCalled();
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("consults both gates with the target URL on the happy path", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: false,
      reason: "stop here; the gates have already run",
    });

    await POST(postRequest(FORM_AUTH_BODY));

    expect(mockValidateScanTarget).toHaveBeenCalledWith(FORM_AUTH_BODY.url);
    expect(mockCheckAccessRules).toHaveBeenCalledWith(FORM_AUTH_BODY.url);
  });
});

const FORM_AUTH_BODY = {
  url: "https://app.example.com/dashboard",
  auth: {
    method: "form",
    username: "admin",
    password: "hunter2-super-secret",
  },
};

describe("POST /api/v3/scan/authenticated", () => {
  it("aborts before scanning when the login fails, and never writes scan_history", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: false,
      reason: "The target rejected the login request with 401.",
    });

    const res = await POST(postRequest(FORM_AUTH_BODY));

    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.statusCode).toBe("AUTH_FAILED");
    expect(json.authReport.status).toBe("failed");
    expect(json.authReport.reason).toMatch(/rejected the login/i);
    expect(json.authReport.method).toBe("form");
    // Never a stored-credential concept anywhere in the response.
    expect(json.authReport.credentialId).toBeUndefined();
    expect(json.authReport.credentialName).toBeUndefined();
    // Never the plaintext password in the aborted response, whether or
    // not the login layer echoed anything back.
    expect(JSON.stringify(json)).not.toContain("hunter2-super-secret");
    // No scan_history INSERT: the login never succeeded so nothing runs.
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("never passes credential material to logAction, even on failure", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: false,
      reason: "The login request could not be completed.",
    });

    await POST(postRequest(FORM_AUTH_BODY));

    // logAction isn't even called on a failed login: only a successful,
    // audited scan gets an audit line, and only the fact of it.
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("runs the scan and reports authenticated success, persisting scan_history with authenticated=true and no credential column", async () => {
    const fakeSession = { lost: false, reason: null as string | null };
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: fakeSession,
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 123 }] }); // scan_history insert

    const res = await POST(postRequest(FORM_AUTH_BODY));

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.authReport.status).toBe("authenticated");
    expect(json.authReport.method).toBe("form");
    expect(json.scanHistoryId).toBe(123);

    const insertCall = mockQuery.mock.calls[0];
    expect(insertCall[0]).toContain("scan_history");
    expect(insertCall[0]).toContain("authenticated");
    expect(insertCall[0]).not.toContain("credential_id");
    // The username/password never appear in the INSERT's bound values.
    expect(JSON.stringify(insertCall[1])).not.toContain("hunter2-super-secret");

    // The audit line records only the non-secret outcome.
    expect(mockLogAction).toHaveBeenCalledTimes(1);
    const auditDetails = String(mockLogAction.mock.calls[0][3]);
    expect(auditDetails).not.toContain("hunter2-super-secret");
    expect(auditDetails).not.toContain("admin");
    expect(auditDetails).toMatch(/authenticated/i);
  });

  it("normalizes a bare domain (no scheme) the same way POST /api/v3/scan does, instead of rejecting it with Zod's generic message", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 321 }] });

    const res = await POST(
      postRequest({
        url: "app.example.com/login",
        auth: FORM_AUTH_BODY.auth,
      }),
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.url).toBe("https://app.example.com/login");
  });

  it("normalizes a bare-domain auth.loginUrl the same way", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 322 }] });

    await POST(
      postRequest({
        url: FORM_AUTH_BODY.url,
        auth: { ...FORM_AUTH_BODY.auth, loginUrl: "app.example.com/signin" },
      }),
    );

    expect(mockEstablishScanSession).toHaveBeenCalledTimes(1);
    const authArg = mockEstablishScanSession.mock.calls[0][0];
    expect(authArg.loginUrl).toBe("https://app.example.com/signin");
  });

  it("persists is_public=false by default and skips host_reputation, unlike the plain scan/crawl routes -- an authenticated scan requires an explicit opt-in", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 125 }] });

    await POST(postRequest(FORM_AUTH_BODY));

    const insertCall = mockQuery.mock.calls[0];
    expect(insertCall[0]).toContain("is_public");
    // requestedIsPublic is $10 in the VALUES list, so index 9. Indexed from
    // the front rather than the end: team_id was appended after it, and an
    // .at(-2) assertion silently started reading result_meta instead.
    expect(insertCall[1][9]).toBe(false);

    const reputationCalls = mockQuery.mock.calls.filter(([sql]) =>
      String(sql).includes("INSERT INTO host_reputation"),
    );
    expect(reputationCalls).toHaveLength(0);
    // No account-default lookup either: this endpoint never consults
    // scans_private_by_default. Asserted by content, not by a call count:
    // the other queries are lib/tags/auto-tags.ts's promoted-rules lookup,
    // which is cached for the module's life and so runs only for whichever
    // test saves tags first, and the auto-tags save itself, which unlike
    // host_reputation runs regardless of is_public. Both are detached from
    // the response, so the save is waited for.
    expect(
      mockQuery.mock.calls.some(([sql]) =>
        String(sql).includes("scans_private_by_default"),
      ),
    ).toBe(false);
    await vi.waitFor(() =>
      expect(
        mockQuery.mock.calls.some(([sql]) =>
          String(sql).includes("INSERT INTO scan_tags"),
        ),
      ).toBe(true),
    );
  });

  it("persists is_public=false and skips host_reputation when the request explicitly asks for a private scan", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 126 }] });

    await POST(postRequest({ ...FORM_AUTH_BODY, isPublic: false }));

    const insertCall = mockQuery.mock.calls[0];
    expect(insertCall[1][9]).toBe(false);

    const reputationCalls = mockQuery.mock.calls.filter(([sql]) =>
      String(sql).includes("INSERT INTO host_reputation"),
    );
    expect(reputationCalls).toHaveLength(0);
  });

  it("persists is_public=true and upserts host_reputation only when the request explicitly opts in", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 127 }] });

    await POST(postRequest({ ...FORM_AUTH_BODY, isPublic: true }));

    const insertCall = mockQuery.mock.calls[0];
    expect(insertCall[1][9]).toBe(true);

    const reputationCalls = mockQuery.mock.calls.filter(([sql]) =>
      String(sql).includes("INSERT INTO host_reputation"),
    );
    expect(reputationCalls).toHaveLength(1);
  });

  // scan_history.team_id used to be written by nothing at all, so a team
  // could never see a scan a member ran for it. It is now bound on every
  // scan-creation path, but only when the request explicitly names a team.
  it("stores team_id null when the request names no team, and does not look up team membership", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    // Answered by statement and found by its SQL, as the other team_id cases
    // are, so a detached read cannot take the INSERT's place.
    mockQuery.mockImplementation(async (sql: string) =>
      String(sql).includes("INSERT INTO scan_history")
        ? { rows: [{ id: 128 }] }
        : { rows: [] },
    );

    await POST(postRequest(FORM_AUTH_BODY));

    const insertCall = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    )!;
    expect(insertCall[0]).toContain("team_id");
    expect(insertCall[1].at(-1)).toBeNull();
    const membershipCalls = mockQuery.mock.calls.filter(([sql]) =>
      String(sql).includes("FROM team_members"),
    );
    expect(membershipCalls).toHaveLength(0);
  });

  it("stores the requested team_id when the caller can assign scans to that team", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    // getAssignableTeamIds, then the scan_history INSERT.
    mockQuery.mockResolvedValueOnce({ rows: [{ team_id: 7, role: "admin" }] });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 129 }] });

    const res = await POST(postRequest({ ...FORM_AUTH_BODY, teamId: 7 }));
    expect(res.status).toBe(200);

    const insertCall = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    );
    expect(insertCall![1].at(-1)).toBe(7);
  });

  it("rejects a team the caller cannot assign scans to, and writes no scan row", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ team_id: 3, role: "viewer" }] });

    const res = await POST(postRequest({ ...FORM_AUTH_BODY, teamId: 3 }));
    expect(res.status).toBe(400);
    const insertCalls = mockQuery.mock.calls.filter(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    );
    expect(insertCalls).toHaveLength(0);
  });

  it("reports a lost session without ever writing a credential_id column", async () => {
    const fakeSession = {
      lost: true,
      reason: "The target cleared the session cookie during the scan.",
    };
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: fakeSession,
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 124 }] });

    const res = await POST(postRequest(FORM_AUTH_BODY));
    const json = await res.json();
    expect(json.authReport.status).toBe("lost");
    expect(json.authReport.reason).toMatch(/cleared the session cookie/i);
  });

  it("accepts a header-auth request and never reveals the header value on failure", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: false,
      reason: "The target answered 403 to the authenticated request.",
    });

    const res = await POST(
      postRequest({
        url: "https://app.example.com/api/status",
        auth: {
          method: "header",
          headerName: "Authorization",
          headerValue: "Bearer super-secret-token",
        },
      }),
    );

    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.authReport.method).toBe("header");
    expect(JSON.stringify(json)).not.toContain("super-secret-token");
  });

  it("accepts a cookie-auth request and never reveals cookie values on failure", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: false,
      reason: "The login did not set or change any cookie.",
    });

    const res = await POST(
      postRequest({
        url: "https://app.example.com/dashboard",
        auth: {
          method: "cookie",
          cookies: [{ name: "sessionid", value: "super-secret-cookie" }],
        },
      }),
    );

    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.authReport.method).toBe("cookie");
    expect(JSON.stringify(json)).not.toContain("super-secret-cookie");
  });

  it("rejects a malformed auth body before ever calling establishScanSession", async () => {
    const res = await POST(
      postRequest({
        url: "https://app.example.com/dashboard",
        auth: { method: "form" }, // missing username/password
      }),
    );
    expect(res.status).toBe(400);
    expect(mockEstablishScanSession).not.toHaveBeenCalled();
  });
});

describe("domain ownership gate", () => {
  // A form login POSTs the caller's username and password to the target's
  // own login page and reports back distinguishably whether they were
  // accepted, so it is now held to the same verified-domain gate as active
  // probing: without it the endpoint is a credential-stuffing proxy with a
  // built-in success oracle, running from this server's IP.
  it("requires a verified domain for a form login even with no active probes requested", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    await POST(postRequest(FORM_AUTH_BODY));
    expect(mockIsUrlOwnedByUser).toHaveBeenCalledWith(
      "https://app.example.com/dashboard",
      42,
    );
  });

  it("rejects a form login against an unverified domain before ever attempting it", async () => {
    mockIsUrlOwnedByUser.mockResolvedValue(false);
    const res = await POST(postRequest(FORM_AUTH_BODY));
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.statusCode).toBe("DOMAIN_NOT_VERIFIED");
    expect(json.error).toMatch(/form login/i);
    expect(mockEstablishScanSession).not.toHaveBeenCalled();
    expect(mockQuery).not.toHaveBeenCalled();
  });

  // Header and cookie auth are the caller supplying a session they already
  // hold, not credentials being validated against a login form, so they stay
  // ungated.
  it("never checks domain ownership for a cookie-auth scan with no active probes", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 1 }] });
    await POST(
      postRequest({
        url: "https://app.example.com/dashboard",
        auth: {
          method: "cookie",
          cookies: [{ name: "sessionid", value: "already-mine" }],
        },
      }),
    );
    expect(mockIsUrlOwnedByUser).not.toHaveBeenCalled();
  });

  it("rejects with 403 when active-probes is requested against an unverified domain, before ever attempting login", async () => {
    mockIsUrlOwnedByUser.mockResolvedValue(false);
    const res = await POST(
      postRequest({
        ...FORM_AUTH_BODY,
        scanners: ["headers", "active-probes"],
      }),
    );
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.statusCode).toBe("DOMAIN_NOT_VERIFIED");
    expect(mockEstablishScanSession).not.toHaveBeenCalled();
  });

  it("proceeds normally when active-probes is requested against a verified domain", async () => {
    mockIsUrlOwnedByUser.mockResolvedValue(true);
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 2 }] });
    const res = await POST(
      postRequest({ ...FORM_AUTH_BODY, scanners: ["active-probes"] }),
    );
    expect(res.status).toBe(200);
    expect(mockEstablishScanSession).toHaveBeenCalledTimes(1);
  });

  // The benchmark leaves out any scan whose result_meta names scanners: a
  // chosen subset grades far better than the whole site. Every writer has to
  // record it, this one included.
  it("records the chosen categories in result_meta.scanners", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 3 }] });
    const res = await POST(
      postRequest({ ...FORM_AUTH_BODY, scanners: ["headers", "cookies"] }),
    );
    expect(res.status).toBe(200);
    expect(persistedResultMeta(mockQuery.mock.calls).scanners).toEqual([
      "headers",
      "cookies",
    ]);
  });

  it("stores no scanners key for a scan of everything", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 4 }] });
    await POST(postRequest(FORM_AUTH_BODY));
    expect(persistedResultMeta(mockQuery.mock.calls)).not.toHaveProperty(
      "scanners",
    );
  });
});

/**
 * "We found nothing" and "we could not finish looking" must never be the same
 * output. This route used to make them identical: it called the
 * bookkeeping-free `runAsyncChecks`, which throws the `incomplete` list away,
 * and its own outer ceiling resolved to a bare `[]`. So an authenticated scan
 * whose DNS, TLS and live-fetch branches all ran out of time answered with
 * summary.total = 0 and nothing marking it short, and the dashboard drew it as
 * "Zero findings on this host. Every enabled check ran and none of them fired."
 *
 * The single property every test here asserts is the one the UI actually
 * branches on (components/scanner/scan-summary.tsx, scan-result-detail.tsx,
 * dashboard-results.tsx): a result reads as clean only when it has no findings
 * AND no `incomplete` entries. `presentsAsClean` below is that predicate,
 * written out once so each case states the same thing.
 */
function presentsAsClean(json: {
  summary?: { total?: number };
  incomplete?: string[];
}): boolean {
  return (
    (json.summary?.total ?? 0) === 0 && (json.incomplete ?? []).length === 0
  );
}

/** The result_meta JSON bound into the scan_history INSERT (11th param). */
function persistedResultMeta(calls: unknown[][]): Record<string, unknown> {
  const insert = calls.find((call) =>
    String(call[0]).includes("INSERT INTO scan_history"),
  );
  return JSON.parse(String((insert![1] as unknown[])[10]));
}

describe("POST /api/v3/scan/authenticated - the page behind the login", () => {
  it("does not grade a refusal served after the login as the signed-in page", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockSafeFetch.mockImplementation(
      async () =>
        new Response("<html><title>403 Forbidden</title></html>", {
          status: 403,
          headers: { "content-type": "text/html", server: "awselb/2.0" },
        }),
    );
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 950 }] });

    const res = await POST(postRequest(FORM_AUTH_BODY));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.checksRun).toBe(0);
    expect(json.incomplete).toContain("bot-challenge");
    expect(mockRunAsyncChecksDetailed.mock.calls[0][4]).toBe("network");
    const meta = persistedResultMeta(mockQuery.mock.calls);
    expect(meta.pageBlocked).toEqual({ status: 403, server: "awselb/2.0" });
  });

  it("records no block for a page it could grade", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 951 }] });

    await POST(postRequest(FORM_AUTH_BODY));

    expect(mockRunAsyncChecksDetailed.mock.calls[0][4]).toBe("all");
    expect(persistedResultMeta(mockQuery.mock.calls).pageBlocked).toBe(
      undefined,
    );
  });

  it("fetches the page with the authenticated User-Agent, which says what it is doing", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 952 }] });

    await POST(postRequest(FORM_AUTH_BODY));

    expect(userAgentOf(mockSafeFetch.mock.calls[0][1] as RequestInit)).toBe(
      SCANNER_UA_AUTHENTICATED,
    );
  });
});

/**
 * A finding the owner marked false positive is left out of what a scan counts
 * on every later scan of the site (lib/scanner/score-findings.ts). The
 * single-page executor did that and this route did not: a finding dismissed
 * on a normal scan came back in the summary, the count and the danger score
 * of the next signed-in scan, and the stored result had no grade or safety
 * rating at all.
 */
describe("POST /api/v3/scan/authenticated - the owner's verdicts", () => {
  function finding(id: string, severity: "critical" | "low") {
    return {
      id,
      title: `Finding ${id}`,
      severity,
      category: "headers",
      description: "d",
      evidence: "e",
      riskImpact: "r",
      explanation: "x",
      fixSteps: [],
      codeExamples: [],
      confidence: 90,
    };
  }

  it("scores the scan without a finding the owner ruled out, and keeps it in the row", async () => {
    const { scoreFindings } = await import("@/lib/scanner/score-findings");
    const ruledOut = finding("xss-reflected--a", "critical");
    const kept = finding("hsts-missing--b", "low");
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockRunAsyncChecksDetailed.mockResolvedValue({
      findings: [ruledOut, kept],
      incomplete: [],
    });
    mockGetFalsePositiveIds.mockResolvedValue(new Set([ruledOut.id]));
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 970 }] });

    const res = await POST(postRequest(FORM_AUTH_BODY));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(mockGetFalsePositiveIds).toHaveBeenCalledWith(42);
    expect(json.summary).toMatchObject({ critical: 0, low: 1, total: 1 });

    const insert = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes("INSERT INTO scan_history"),
    )!;
    const params = insert[1] as unknown[];
    const stored = JSON.parse(String(params[3])) as { id: string }[];
    expect(stored.map((f) => f.id).sort()).toEqual(
      [ruledOut.id, kept.id].sort(),
    );
    expect(JSON.parse(String(params[2]))).toMatchObject({
      critical: 0,
      total: 1,
    });
    expect(params[4]).toBe(1);

    const expected = scoreFindings(
      [kept] as Parameters<typeof scoreFindings>[0],
      new Set(),
    );
    const meta = persistedResultMeta(mockQuery.mock.calls);
    expect(meta.dangerScore).toBe(expected.dangerScore);
    expect(meta.siteGrade).toBe(expected.siteGrade);
    expect(meta.safetyRating).toBe(expected.safetyRating);
    expect(meta.engineConfidence).toBe(expected.engineConfidence);
    expect(json.dangerScore).toBe(expected.dangerScore);
  });
});

describe("POST /api/v4/scan/authenticated - the AI tag suggestion", () => {
  afterEach(() => mockKeyAuth.mockReset());

  // A CI run did not ask for AI; a scan started in the app keeps the feature.
  it.each([
    ["the app", 1],
    ["an API key", 0],
  ])("runs for a scan from %s %i time(s)", async (from, calls) => {
    mockSuggestTags.mockClear();
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockRunAsyncChecksDetailed.mockResolvedValue({
      findings: [
        {
          id: "zz-unmatched",
          title: "Zz unmatched",
          severity: "medium",
          category: "zz",
        },
      ],
      incomplete: [],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 995 }] });
    const request = postRequest(HEADER_AUTH_BODY);
    if (calls === 0) {
      request.headers.set("authorization", "Bearer test-key");
      mockKeyAuth.mockResolvedValue({
        ok: true,
        auth: { userId: 42, keyId: 7, dailyLimit: 100 },
      });
    }

    const res = await POST(request);

    expect(res.status).toBe(200);
    await vi.waitFor(() =>
      expect(
        mockQuery.mock.calls.some(
          ([sql, params]) =>
            String(sql).includes("INSERT INTO scan_tags") &&
            (params as unknown[]).includes("Needs Hardening"),
        ),
      ).toBe(true),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mockSuggestTags).toHaveBeenCalledTimes(calls);
  });
});

describe("POST /api/v3/scan/authenticated - admin check overrides", () => {
  function finding(id: string, severity: "critical" | "low") {
    return {
      id,
      title: `Finding ${id}`,
      severity,
      category: "headers",
      description: "d",
      evidence: "e",
      riskImpact: "r",
      explanation: "x",
      fixSteps: [],
      codeExamples: [],
      confidence: 90,
    };
  }

  it("scores, counts and stores the scan without a check an admin hid", async () => {
    const hidden = finding("xss-reflected--a", "critical");
    const kept = finding("hsts-missing--b", "low");
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockRunAsyncChecksDetailed.mockResolvedValue({
      findings: [hidden, kept],
      incomplete: [],
    });
    mockApplyCheckOverrides.mockImplementation(
      async (found: { id: string }[]) =>
        found.filter((f) => !f.id.startsWith("xss-reflected--")),
    );
    mockSnapshotCheckOverrides.mockResolvedValue({
      "xss-reflected": "suppress",
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 971 }] });

    const res = await POST(postRequest(FORM_AUTH_BODY));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.summary).toMatchObject({ critical: 0, low: 1, total: 1 });
    expect(json.findings.map((f: { id: string }) => f.id)).toEqual([kept.id]);
    const insert = mockQuery.mock.calls.find((call) =>
      String(call[0]).includes("INSERT INTO scan_history"),
    )!;
    const params = insert[1] as unknown[];
    expect(
      JSON.parse(String(params[3])).map((f: { id: string }) => f.id),
    ).toEqual([kept.id]);
    expect(persistedResultMeta(mockQuery.mock.calls).dangerScore).toBe(
      json.dangerScore,
    );
    // Recorded on the row and handed to the notification tail, so the next
    // scan's diff and the regression alert can tell hidden from fixed.
    expect(persistedResultMeta(mockQuery.mock.calls).checkOverrides).toEqual({
      "xss-reflected": "suppress",
    });
    expect(mockNotifyScanComplete.mock.calls[0][0]).toMatchObject({
      checkOverrides: { "xss-reflected": "suppress" },
    });
  });
});

describe("POST /api/v3/scan/authenticated - an unfinished scan cannot present as clean", () => {
  it("names the branches that did not finish, and does not read as clean, when the async layer comes back short", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockRunAsyncChecksDetailed.mockResolvedValue({
      findings: [],
      incomplete: ["dns", "tls"],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 900 }] });

    const res = await POST(postRequest(FORM_AUTH_BODY));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.summary.total).toBe(0);
    expect(json.incomplete).toEqual(["dns", "tls"]);
    expect(presentsAsClean(json)).toBe(false);
    // And the same on every later read of this scan: History, the shared
    // link and the public host page all render from result_meta, not from
    // this response.
    expect(persistedResultMeta(mockQuery.mock.calls).incomplete).toEqual([
      "dns",
      "tls",
    ]);
  });

  it("marks every planned branch unfinished when the whole async layer hits this route's ceiling", async () => {
    settingOverrides.SCAN_ASYNC_CHECKS_TIMEOUT_MS = 5;
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    // Still running when the ceiling fires: the exact case that used to
    // resolve to a bare [] and report the scan as complete.
    mockRunAsyncChecksDetailed.mockReturnValue(
      new Promise((resolve) =>
        setTimeout(() => resolve({ findings: [], incomplete: [] }), 300),
      ),
    );
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 901 }] });

    const res = await POST(postRequest(FORM_AUTH_BODY));
    const json = await res.json();

    expect(json.incomplete).toEqual(["dns", "tls", "live-fetch"]);
    expect(presentsAsClean(json)).toBe(false);
  });

  it("marks every planned branch unfinished when the async layer throws outright", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockRunAsyncChecksDetailed.mockRejectedValue(new Error("resolver blew up"));
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 902 }] });

    const res = await POST(postRequest(FORM_AUTH_BODY));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.incomplete).toEqual(["dns", "tls", "live-fetch"]);
    expect(presentsAsClean(json)).toBe(false);
  });

  it("does not read as clean when the login held but the session was lost mid-scan", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: {
        lost: true,
        reason: "The target cleared the session cookie during the scan.",
      },
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 903 }] });

    const res = await POST(postRequest(FORM_AUTH_BODY));
    const json = await res.json();

    // The pages that came back are the signed-out surface, so the
    // authenticated area the caller asked about was never checked.
    expect(json.authReport.status).toBe("lost");
    expect(json.incomplete).toContain("authenticated-session");
    expect(presentsAsClean(json)).toBe(false);
    expect(persistedResultMeta(mockQuery.mock.calls).incomplete).toContain(
      "authenticated-session",
    );
  });

  it("still reads as clean, with no incomplete marker at all, when everything genuinely ran", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 904 }] });

    const res = await POST(postRequest(FORM_AUTH_BODY));
    const json = await res.json();

    expect(json.summary.total).toBe(0);
    // Absent, not an empty array: a consumer that only checks for the key
    // must be able to tell "everything ran" from "something did not".
    expect(json.incomplete).toBeUndefined();
    expect(presentsAsClean(json)).toBe(true);
    expect(
      persistedResultMeta(mockQuery.mock.calls).incomplete,
    ).toBeUndefined();
  });

  it("reports lower engine confidence for a run that came back short than for one that finished", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 905 }] });
    const complete = await (await POST(postRequest(FORM_AUTH_BODY))).json();

    mockRunAsyncChecksDetailed.mockResolvedValue({
      findings: [],
      incomplete: ["dns"],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 906 }] });
    const short = await (await POST(postRequest(FORM_AUTH_BODY))).json();

    expect(short.engineConfidence).toBeLessThan(complete.engineConfidence);
  });
});

describe("POST /api/v3/scan/authenticated - notifications", () => {
  it("runs the shared notification tail for the persisted scan", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 910 }] });

    await POST(postRequest(FORM_AUTH_BODY));

    expect(mockNotifyScanComplete).toHaveBeenCalledTimes(1);
    expect(mockNotifyScanComplete.mock.calls[0][0]).toMatchObject({
      userId: 42,
      scanId: 910,
      target: { kind: "url", value: "https://app.example.com/dashboard" },
    });
  });

  it("tells the notification an unfinished scan was unfinished, rather than reporting zero findings as clean", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockRunAsyncChecksDetailed.mockResolvedValue({
      findings: [],
      incomplete: ["dns", "tls"],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 911 }] });

    await POST(postRequest(FORM_AUTH_BODY));

    const params = mockNotifyScanComplete.mock.calls[0][0] as {
      summary: { total: number };
      incomplete: string[];
    };
    expect(params.summary.total).toBe(0);
    expect(params.incomplete).toEqual(["dns", "tls"]);
  });

  it("reports a lost session to the notification too, so a signed-out scan is not notified as a clean authenticated one", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: true, reason: "Session dropped after login" },
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 912 }] });

    await POST(postRequest(FORM_AUTH_BODY));

    const params = mockNotifyScanComplete.mock.calls[0][0] as {
      incomplete: string[];
    };
    expect(params.incomplete).toContain("authenticated-session");
  });

  it("does not notify when the login failed and no scan row was ever written", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: false,
      reason: "Credentials rejected",
    });

    await POST(postRequest(FORM_AUTH_BODY));

    expect(mockNotifyScanComplete).not.toHaveBeenCalled();
  });
});

describe("POST /api/v4/scan/authenticated - the v4 contract", () => {
  function signedIn() {
    mockEstablishScanSession.mockResolvedValue({
      ok: true,
      session: { lost: false, reason: null },
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 992, public_id: SCAN_ID }],
    });
  }

  it("stays synchronous: 200 with the closed Scan and persisted", async () => {
    signedIn();
    const res = await POST(await inSpace(postRequest(HEADER_AUTH_BODY), "v4"));
    expect(res.status).toBe(200);
    const json = await expectSchema(res, "AuthenticatedScan");
    expect(json).toMatchObject({ id: SCAN_ID, persisted: true });
    expect(json).not.toHaveProperty("scanHistoryId");
  });

  it("projects a /api/v4 request that arrives without the marker", async () => {
    signedIn();
    const res = await POST(
      await inSpace(postRequest(HEADER_AUTH_BODY), "v4 without marker"),
    );
    expect((await expectSchema(res, "AuthenticatedScan")).id).toBe(SCAN_ID);
  });

  it("answers the v3 alias with both ids, as v3 always did", async () => {
    signedIn();
    const res = await POST(
      await inSpace(postRequest(HEADER_AUTH_BODY), "v3 alias"),
    );
    const json = await res.json();
    expect(json.scanHistoryId).toBe(992);
  });

  it("answers an anonymous caller in the envelope with the Bearer challenge", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await POST(await inSpace(postRequest(HEADER_AUTH_BODY), "v4"));
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toBe(
      'Bearer realm="VulnRadar"',
    );
    await expectSchema(res, "Error");
  });
});
