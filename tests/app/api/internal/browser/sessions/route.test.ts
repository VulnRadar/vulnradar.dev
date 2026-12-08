import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

// lib/config/server-constants.ts (the SMTP credentials and the Browserbase
// configured-check) carries `import "server-only"`, a bundler marker package
// whose default entry throws outside a react-server context. Neutralize it so
// the module under test loads here (AUDIT-012#fe-15).
vi.mock("server-only", () => ({}));

/**
 * Route-level tests for POST/GET/DELETE /api/v3/browser/sessions.
 *
 * The database is mocked (network/DB boundary), and the BrowserBase REST
 * client (lib/browserbase/client.ts, which does raw fetch() calls to
 * api.browserbase.com) is mocked at its module boundary, same pattern as
 * mocking getStripe() for the billing routes. Everything else, including
 * the TTL-clamping and ownership-check logic in the route itself, runs for
 * real.
 */

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockRecord = vi.fn();
vi.mock("@/lib/audit/record", () => ({
  recordAuditEvent: (...args: unknown[]) => mockRecord(...args),
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: vi.fn(async () => "127.0.0.1"),
}));

const mockCheckRateLimit = vi.fn();
vi.mock("@/lib/rate-limiting/rate-limit", () => ({
  checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
  RATE_LIMITS: { browserSession: { maxAttempts: 20, windowSeconds: 3600 } },
}));

const mockValidateScanTarget = vi.fn();
vi.mock("@/lib/scanner/safe-fetch", () => ({
  validateScanTarget: (...args: unknown[]) => mockValidateScanTarget(...args),
}));

// Mocked at this library boundary, same as checkRateLimit/validateScanTarget
// above: this file tests route wiring (is the quota checked before creating
// a session, is a real elapsed duration recorded when one ends), not the
// quota-math/accounting logic itself, which lib/billing/browserbase-usage.ts
// has its own dedicated tests for.
const mockCheckBrowserbaseQuota = vi.fn();
const mockRecordBrowserbaseSeconds = vi.fn();
vi.mock("@/lib/billing/browserbase-usage", () => ({
  checkBrowserbaseQuota: (...args: unknown[]) =>
    mockCheckBrowserbaseQuota(...args),
  recordBrowserbaseSeconds: (...args: unknown[]) =>
    mockRecordBrowserbaseSeconds(...args),
}));

// Mocked at this library boundary, same reasoning as checkBrowserbaseQuota
// above: this file tests route wiring (is a slot acquired before creating a
// session, is it released on every failure path), not the queue's own
// admit/priority/timeout logic, which has its own dedicated tests in
// tests/lib/browserbase/concurrency-queue.test.ts.
const mockAcquireConcurrencySlot = vi.fn();
const mockReleaseConcurrencySlot = vi.fn();
vi.mock("@/lib/browserbase/concurrency-queue", () => ({
  acquireConcurrencySlot: (...args: unknown[]) =>
    mockAcquireConcurrencySlot(...args),
  releaseConcurrencySlot: (...args: unknown[]) =>
    mockReleaseConcurrencySlot(...args),
}));

const mockGetUserPlan = vi.fn();
vi.mock("@/lib/rate-limiting/daily-limits", () => ({
  getUserPlan: (...args: unknown[]) => mockGetUserPlan(...args),
}));

const mockCreateBrowserSession = vi.fn();
const mockEndBrowserSession = vi.fn();
const mockGetBrowserLiveUrls = vi.fn();
const mockGetBrowserSession = vi.fn();
const mockNavigateBrowserSession = vi.fn();
vi.mock("@/lib/browserbase/client", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/browserbase/client")>();
  return {
    ...actual,
    createBrowserSession: (...args: unknown[]) =>
      mockCreateBrowserSession(...args),
    endBrowserSession: (...args: unknown[]) => mockEndBrowserSession(...args),
    getBrowserLiveUrls: (...args: unknown[]) => mockGetBrowserLiveUrls(...args),
    getBrowserSession: (...args: unknown[]) => mockGetBrowserSession(...args),
    navigateBrowserSession: (...args: unknown[]) =>
      mockNavigateBrowserSession(...args),
  };
});

process.env.BROWSERBASE_API_KEY = "test-key";
process.env.BROWSERBASE_PROJECT_ID = "test-project";

const { POST, GET, DELETE } =
  await import("@/app/api/internal/browser/sessions/route");
const { BrowserBaseError } = await import("@/lib/browserbase/client");

const SESSION = { userId: 42, email: "u@x.com", name: null, role: "user" };

beforeEach(() => {
  mockRecord.mockReset();
  mockQuery.mockReset();
  mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue(SESSION);
  mockCheckRateLimit.mockReset();
  mockCheckRateLimit.mockResolvedValue({
    allowed: true,
    remaining: 19,
    retryAfterSeconds: 0,
  });
  mockValidateScanTarget.mockReset();
  mockValidateScanTarget.mockResolvedValue({ safe: true });
  mockCheckBrowserbaseQuota.mockReset();
  mockCheckBrowserbaseQuota.mockResolvedValue({
    allowed: true,
    usedSeconds: 0,
    limitMinutes: 90,
    periodStart: new Date("2026-08-01T00:00:00Z"),
    creditBalanceSeconds: 0,
  });
  mockRecordBrowserbaseSeconds.mockReset();
  mockRecordBrowserbaseSeconds.mockResolvedValue(undefined);
  mockAcquireConcurrencySlot.mockReset();
  mockAcquireConcurrencySlot.mockResolvedValue({
    acquired: true,
    queued: false,
  });
  mockReleaseConcurrencySlot.mockReset();
  mockReleaseConcurrencySlot.mockResolvedValue(undefined);
  mockGetUserPlan.mockReset();
  mockGetUserPlan.mockResolvedValue("free");
  mockCreateBrowserSession.mockReset();
  mockEndBrowserSession.mockReset();
  mockEndBrowserSession.mockResolvedValue(undefined);
  mockGetBrowserLiveUrls.mockReset();
  mockGetBrowserLiveUrls.mockResolvedValue({
    debuggerFullscreenUrl: "https://viewer.example/full",
    debuggerUrl: "https://viewer.example/bordered",
    wsUrl: "wss://viewer.example/ws",
  });
  mockGetBrowserSession.mockReset();
  mockNavigateBrowserSession.mockReset();
  mockNavigateBrowserSession.mockResolvedValue(undefined);
});

function postRequest(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v3/browser/sessions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function getRequest(id?: string): NextRequest {
  const url = id
    ? `http://localhost/api/v3/browser/sessions?id=${encodeURIComponent(id)}`
    : "http://localhost/api/v3/browser/sessions";
  return new NextRequest(url, { method: "GET" });
}

describe("POST /api/v3/browser/sessions", () => {
  it("returns 503 when BrowserBase is not configured", async () => {
    vi.resetModules();
    const savedKey = process.env.BROWSERBASE_API_KEY;
    delete process.env.BROWSERBASE_API_KEY;
    const { POST: PostDisabled } =
      await import("@/app/api/internal/browser/sessions/route");
    const res = await PostDisabled(postRequest({}));
    expect(res.status).toBe(503);
    const json = await res.json();
    expect(json.error).toBe("BrowserBase is not configured on this server.");
    process.env.BROWSERBASE_API_KEY = savedKey;
    vi.resetModules();
  });

  it("requires authentication", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await POST(postRequest({}));
    expect(res.status).toBe(401);
    expect(mockCreateBrowserSession).not.toHaveBeenCalled();
  });

  it("rejects when the per-user rate limit is exceeded", async () => {
    mockCheckRateLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 120,
    });
    const res = await POST(postRequest({}));
    expect(res.status).toBe(429);
    expect(mockCreateBrowserSession).not.toHaveBeenCalled();
  });

  it("rejects with 402 when the plan's Browserbase minute quota is exhausted", async () => {
    mockCheckBrowserbaseQuota.mockResolvedValue({
      allowed: false,
      usedSeconds: 5400,
      limitMinutes: 90,
      periodStart: new Date("2026-08-01T00:00:00Z"),
      creditBalanceSeconds: 0,
      message: "quota exceeded",
    });
    const res = await POST(postRequest({}));
    expect(res.status).toBe(402);
    const json = await res.json();
    expect(json.error).toBe("quota exceeded");
    expect(mockCreateBrowserSession).not.toHaveBeenCalled();
  });

  it("checks the quota before the rate-limited/validated request creates a real session", async () => {
    mockCreateBrowserSession.mockResolvedValue({
      id: "sess_quota_checked",
      status: "RUNNING",
      url: "",
    });
    await POST(postRequest({}));
    expect(mockCheckBrowserbaseQuota).toHaveBeenCalledWith(42);
  });

  describe("TTL clamping (never trusts a client-supplied duration as-is)", () => {
    beforeEach(() => {
      mockCreateBrowserSession.mockResolvedValue({
        id: "sess_ttl",
        status: "RUNNING",
        url: "",
      });
    });

    it("defaults to BROWSERBASE_DEFAULT_TTL_SECONDS (360) when no ttl is supplied", async () => {
      const res = await POST(postRequest({}));
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.expiresInSeconds).toBe(360);
      expect(mockCreateBrowserSession).toHaveBeenCalledWith(
        expect.objectContaining({ timeoutSeconds: 360 }),
      );
    });

    it("clamps a ttlSeconds far above the max down to 360", async () => {
      const res = await POST(postRequest({ ttlSeconds: 99999 }));
      const json = await res.json();
      expect(json.expiresInSeconds).toBe(360);
      expect(mockCreateBrowserSession).toHaveBeenCalledWith(
        expect.objectContaining({ timeoutSeconds: 360 }),
      );
    });

    it("clamps a ttlSeconds below the 30s floor up to 30", async () => {
      const res = await POST(postRequest({ ttlSeconds: 5 }));
      const json = await res.json();
      expect(json.expiresInSeconds).toBe(30);
      expect(mockCreateBrowserSession).toHaveBeenCalledWith(
        expect.objectContaining({ timeoutSeconds: 30 }),
      );
    });

    it("passes an in-range ttlSeconds through unchanged", async () => {
      const res = await POST(postRequest({ ttlSeconds: 120 }));
      const json = await res.json();
      expect(json.expiresInSeconds).toBe(120);
      expect(mockCreateBrowserSession).toHaveBeenCalledWith(
        expect.objectContaining({ timeoutSeconds: 120 }),
      );
    });

    it("also clamps the legacy ttl field when ttlSeconds is absent", async () => {
      const res = await POST(postRequest({ ttl: 99999 }));
      const json = await res.json();
      expect(json.expiresInSeconds).toBe(360);
      expect(mockCreateBrowserSession).toHaveBeenCalledWith(
        expect.objectContaining({ timeoutSeconds: 360 }),
      );
    });
  });

  describe("URL validation", () => {
    it("rejects a value that is neither an http(s) URL nor an IPv4 literal", async () => {
      const res = await POST(postRequest({ url: "not-a-url-and-not-an-ip" }));
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toBe(
        "url must be a public http(s) URL or a public IPv4 address",
      );
      expect(mockValidateScanTarget).not.toHaveBeenCalled();
      expect(mockCreateBrowserSession).not.toHaveBeenCalled();
    });

    it("runs SSRF validation for an http(s) URL and blocks when unsafe", async () => {
      mockValidateScanTarget.mockResolvedValue({
        safe: false,
        reason: "Refused: points at a private IP range.",
      });
      const res = await POST(postRequest({ url: "http://example.com" }));
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toBe("Refused: points at a private IP range.");
      expect(mockValidateScanTarget).toHaveBeenCalledWith("http://example.com");
      expect(mockCreateBrowserSession).not.toHaveBeenCalled();
    });

    it("accepts a bare public IPv4 literal, validating the http:// URL it will open", async () => {
      mockCreateBrowserSession.mockResolvedValue({
        id: "sess_ip",
        status: "RUNNING",
        url: "",
      });
      const res = await POST(postRequest({ url: "203.0.113.5" }));
      expect(res.status).toBe(200);
      expect(mockValidateScanTarget).toHaveBeenCalledWith("http://203.0.113.5");
    });

    // sec-outbound-7. The bare IP went to validateScanTarget as typed, which
    // parses it with new URL() and fails, so every IP the launcher advertises
    // was refused as "Invalid URL format." These run the real validator.
    describe("against the real SSRF validator", () => {
      beforeEach(async () => {
        const actual = await vi.importActual<
          typeof import("@/lib/scanner/safe-fetch")
        >("@/lib/scanner/safe-fetch");
        mockValidateScanTarget.mockImplementation(actual.validateScanTarget);
        mockCreateBrowserSession.mockResolvedValue({
          id: "sess_real",
          status: "RUNNING",
          url: "",
          connectUrl: "wss://connect.example/cdp",
        });
      });

      it("opens a bare public IPv4 address", async () => {
        const res = await POST(postRequest({ url: "8.8.8.8" }));
        expect(res.status).toBe(200);
        expect(mockNavigateBrowserSession).toHaveBeenCalledWith(
          "wss://connect.example/cdp",
          "http://8.8.8.8",
        );
      });

      it("still refuses a bare private address, with the private-address reason", async () => {
        const res = await POST(postRequest({ url: "10.0.0.1" }));
        expect(res.status).toBe(400);
        const json = await res.json();
        expect(json.error).toMatch(/internal\/private IP addresses/);
        expect(json.error).not.toMatch(/Invalid URL/);
        expect(mockCreateBrowserSession).not.toHaveBeenCalled();
      });
    });

    it("skips format check and SSRF validation entirely when no url is given", async () => {
      mockCreateBrowserSession.mockResolvedValue({
        id: "sess_nourl",
        status: "RUNNING",
        url: "",
      });
      const res = await POST(postRequest({}));
      expect(res.status).toBe(200);
      expect(mockValidateScanTarget).not.toHaveBeenCalled();
    });
  });

  it("returns 502 when BrowserBase returns a session with no id, and releases the reserved slot", async () => {
    mockCreateBrowserSession.mockResolvedValue({
      status: "RUNNING",
      url: "",
    });
    const res = await POST(postRequest({}));
    expect(res.status).toBe(502);
    const json = await res.json();
    expect(json.error).toBe("BrowserBase returned a session with no id.");
    expect(mockReleaseConcurrencySlot).toHaveBeenCalledTimes(1);
  });

  describe("concurrency queue", () => {
    it("returns 503 without ever calling createBrowserSession when the queue times out", async () => {
      mockAcquireConcurrencySlot.mockResolvedValue({
        acquired: false,
        queued: true,
      });
      const res = await POST(postRequest({}));
      expect(res.status).toBe(503);
      expect(mockCreateBrowserSession).not.toHaveBeenCalled();
      expect(mockReleaseConcurrencySlot).not.toHaveBeenCalled();
    });

    it("requests a non-priority slot for a free-plan caller", async () => {
      mockGetUserPlan.mockResolvedValue("free");
      mockCreateBrowserSession.mockResolvedValue({
        id: "sess_free",
        status: "RUNNING",
        url: "",
      });
      await POST(postRequest({}));
      expect(mockAcquireConcurrencySlot).toHaveBeenCalledWith(false);
    });

    it("requests a priority slot for a paid-plan caller", async () => {
      mockGetUserPlan.mockResolvedValue("elite_supporter");
      mockCreateBrowserSession.mockResolvedValue({
        id: "sess_elite",
        status: "RUNNING",
        url: "",
      });
      await POST(postRequest({}));
      expect(mockAcquireConcurrencySlot).toHaveBeenCalledWith(true);
    });

    it("releases the reserved slot when createBrowserSession itself throws", async () => {
      mockCreateBrowserSession.mockRejectedValue(new Error("network error"));
      const res = await POST(postRequest({}));
      expect(res.status).toBe(500);
      expect(mockReleaseConcurrencySlot).toHaveBeenCalledTimes(1);
    });

    it("does NOT release the slot on a successful creation (it stays held until the session ends)", async () => {
      mockCreateBrowserSession.mockResolvedValue({
        id: "sess_ok",
        status: "RUNNING",
        url: "",
      });
      const res = await POST(postRequest({}));
      expect(res.status).toBe(200);
      expect(mockReleaseConcurrencySlot).not.toHaveBeenCalled();
    });
  });

  it("navigates using the target URL unchanged when it already has a scheme", async () => {
    mockCreateBrowserSession.mockResolvedValue({
      id: "sess_nav1",
      status: "RUNNING",
      url: "",
      connectUrl: "wss://connect.example/cdp",
    });
    const res = await POST(postRequest({ url: "http://example.com" }));
    expect(res.status).toBe(200);
    expect(mockNavigateBrowserSession).toHaveBeenCalledWith(
      "wss://connect.example/cdp",
      "http://example.com",
    );
  });

  it("prepends http:// when navigating to a scheme-less IPv4 target", async () => {
    mockCreateBrowserSession.mockResolvedValue({
      id: "sess_nav2",
      status: "RUNNING",
      url: "",
      connectUrl: "wss://connect.example/cdp",
    });
    const res = await POST(postRequest({ url: "203.0.113.5" }));
    expect(res.status).toBe(200);
    expect(mockNavigateBrowserSession).toHaveBeenCalledWith(
      "wss://connect.example/cdp",
      "http://203.0.113.5",
    );
  });

  it("puts a started session on the audit log, with the ceiling it was given", async () => {
    mockCreateBrowserSession.mockResolvedValue({
      id: "sess_audit",
      status: "RUNNING",
      url: "",
    });
    await POST(postRequest({}));
    expect(mockRecord).toHaveBeenCalledWith({
      event: "browser.session_started",
      adminId: 42,
      ip: "127.0.0.1",
      metadata: { seconds: 360 },
    });
  });

  it("writes no started row for a session that never existed", async () => {
    mockCreateBrowserSession.mockRejectedValue(new Error("boom"));
    await POST(postRequest({}));
    expect(mockRecord).not.toHaveBeenCalled();
  });

  it("records session ownership in the database on success", async () => {
    mockCreateBrowserSession.mockResolvedValue({
      id: "sess_owner",
      status: "RUNNING",
      url: "",
    });
    await POST(postRequest({}));
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO browser_sessions"),
      expect.arrayContaining(["sess_owner", 42]),
    );
  });

  it("keeps the provider's status but answers in our own words", async () => {
    // BrowserBaseError.message is built from the provider's raw response body
    // and used to be returned verbatim, so a third party's error text (and
    // whatever it happened to name) was rendered in the browser and the
    // extension. The status is ours to keep; the sentence is not theirs to
    // write.
    mockCreateBrowserSession.mockRejectedValue(
      new BrowserBaseError(
        'BrowserBase create session failed (402): {"error":"quota exceeded for project prj_abc123"}',
        402,
      ),
    );
    const res = await POST(postRequest({}));
    expect(res.status).toBe(402);
    const json = await res.json();
    expect(json.error).not.toContain("prj_abc123");
    expect(json.error).not.toContain("BrowserBase create session failed");
    expect(json.error.length).toBeGreaterThan(20);
  });

  // Browserbase bills by session-seconds. If the ownership INSERT fails and
  // the session is not torn down, it keeps running (and billing) with nothing
  // in the database that could ever release it. Nothing else in the product
  // notices: the caller sees a normal 500 and the cost only shows up on the
  // operator's monthly invoice (AUDIT-013#cov-12).
  it("tears the remote session down when recording ownership fails", async () => {
    mockCreateBrowserSession.mockResolvedValue({
      id: "sess_orphan",
      status: "RUNNING",
      url: "",
    });
    mockQuery.mockRejectedValueOnce(new Error("deadlock detected"));
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await POST(postRequest({}));

    expect(res.status).toBe(500);
    expect(mockEndBrowserSession).toHaveBeenCalledWith("sess_orphan");
    expect(mockReleaseConcurrencySlot).toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it("still fails the request when the teardown itself throws, and never leaves the slot held", async () => {
    mockCreateBrowserSession.mockResolvedValue({
      id: "sess_orphan_2",
      status: "RUNNING",
      url: "",
    });
    mockQuery.mockRejectedValueOnce(new Error("deadlock detected"));
    mockEndBrowserSession.mockRejectedValue(new Error("browserbase down"));
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await POST(postRequest({}));

    expect(res.status).toBe(500);
    expect(mockEndBrowserSession).toHaveBeenCalledWith("sess_orphan_2");
    expect(mockReleaseConcurrencySlot).toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it("never tears the session down on the ordinary success path", async () => {
    mockCreateBrowserSession.mockResolvedValue({
      id: "sess_ok",
      status: "RUNNING",
      url: "",
    });
    const res = await POST(postRequest({}));
    expect(res.status).toBe(200);
    expect(mockEndBrowserSession).not.toHaveBeenCalled();
  });

  it("still returns 200 with a null liveViewerUrl when fetching live URLs fails", async () => {
    mockCreateBrowserSession.mockResolvedValue({
      id: "sess_livefail",
      status: "RUNNING",
      url: "",
    });
    mockGetBrowserLiveUrls.mockRejectedValue(new Error("debug endpoint down"));
    const res = await POST(postRequest({}));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.session.liveViewerUrl).toBeNull();
  });
});

describe("GET /api/v3/browser/sessions", () => {
  it("returns 503 when BrowserBase is not configured", async () => {
    vi.resetModules();
    const savedKey = process.env.BROWSERBASE_API_KEY;
    delete process.env.BROWSERBASE_API_KEY;
    const { GET: GetDisabled } =
      await import("@/app/api/internal/browser/sessions/route");
    const res = await GetDisabled(getRequest("sess_1"));
    expect(res.status).toBe(503);
    process.env.BROWSERBASE_API_KEY = savedKey;
    vi.resetModules();
  });

  it("requires authentication", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await GET(getRequest("sess_1"));
    expect(res.status).toBe(401);
  });

  it("requires a session id", async () => {
    const res = await GET(getRequest());
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("Missing session id.");
  });

  it("denies access to a session owned by a different user", async () => {
    mockQuery.mockResolvedValue({ rows: [{ user_id: 999 }] });
    const res = await GET(getRequest("sess_other"));
    expect(res.status).toBe(403);
    expect(mockGetBrowserSession).not.toHaveBeenCalled();
    expect(mockGetBrowserLiveUrls).not.toHaveBeenCalled();
  });

  it("allows access to a session owned by the caller and merges live viewer URLs", async () => {
    mockQuery.mockResolvedValue({ rows: [{ user_id: 42 }] });
    mockGetBrowserSession.mockResolvedValue({
      id: "sess_mine",
      status: "RUNNING",
      url: "https://target.example",
      debuggerFullscreenUrl: "https://stale.example/full",
    });
    const res = await GET(getRequest("sess_mine"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.session.id).toBe("sess_mine");
    // live's debuggerFullscreenUrl overrides the stale one from data.
    expect(json.session.debuggerFullscreenUrl).toBe(
      "https://viewer.example/full",
    );
    expect(json.session.liveViewerUrl).toBe("https://viewer.example/full");
  });

  // These two used to assert the opposite, pinning a fail-open the route
  // documented as a transition-window allowance. The window closed and the
  // allowance did not: this response carries wsUrl/debuggerUrl, i.e. live CDP
  // control of the remote browser, so a session whose ownership row is missing
  // or unreadable has to be denied. Same rule the sibling logs route already
  // applies to the strictly weaker network-log payload.
  it("fails closed (403) when no ownership row exists for the session id", async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    mockGetBrowserSession.mockResolvedValue({
      id: "sess_legacy",
      status: "RUNNING",
      url: "",
    });
    const res = await GET(getRequest("sess_legacy"));
    expect(res.status).toBe(403);
    expect(mockGetBrowserSession).not.toHaveBeenCalled();
    expect(mockGetBrowserLiveUrls).not.toHaveBeenCalled();
  });

  it("fails closed (403) when the ownership lookup query itself throws", async () => {
    mockQuery.mockRejectedValue(new Error("connection reset"));
    mockGetBrowserSession.mockResolvedValue({
      id: "sess_dbfail",
      status: "RUNNING",
      url: "",
    });
    const res = await GET(getRequest("sess_dbfail"));
    expect(res.status).toBe(403);
    expect(mockGetBrowserSession).not.toHaveBeenCalled();
  });

  it("logs a failed ownership lookup, so a database error is not indistinguishable from a real denial", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const boom = new Error("connection reset");
    mockQuery.mockRejectedValue(boom);

    const res = await GET(getRequest("sess_dbfail"));

    expect(res.status).toBe(403);
    const row = errSpy.mock.calls.find((c) => c.includes(boom));
    expect(row?.[0]).toBe("[browser-sessions] ownership lookup failed");
    expect(row?.[1]).toEqual({ sessionId: "sess_dbfail", userId: 42 });
    errSpy.mockRestore();
  });

  it("keeps the provider's status but answers in our own words", async () => {
    mockQuery.mockResolvedValue({ rows: [{ user_id: 42 }] });
    mockGetBrowserSession.mockRejectedValue(
      new BrowserBaseError(
        "BrowserBase read session failed (404): session sess_internal_9f not found",
        404,
      ),
    );
    const res = await GET(getRequest("sess_missing"));
    expect(res.status).toBe(404);
    const json = await res.json();
    expect(json.error).not.toContain("sess_internal_9f");
    expect(json.error).toMatch(/no longer exists/i);
  });
});

describe("DELETE /api/v3/browser/sessions", () => {
  it("returns 503 when BrowserBase is not configured", async () => {
    vi.resetModules();
    const savedKey = process.env.BROWSERBASE_API_KEY;
    delete process.env.BROWSERBASE_API_KEY;
    const { DELETE: DeleteDisabled } =
      await import("@/app/api/internal/browser/sessions/route");
    const res = await DeleteDisabled(getRequest("sess_1"));
    expect(res.status).toBe(503);
    process.env.BROWSERBASE_API_KEY = savedKey;
    vi.resetModules();
  });

  it("requires authentication", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await DELETE(getRequest("sess_1"));
    expect(res.status).toBe(401);
  });

  it("requires a session id", async () => {
    const res = await DELETE(getRequest());
    expect(res.status).toBe(400);
  });

  it("denies ending a session owned by a different user", async () => {
    mockQuery.mockResolvedValue({ rows: [{ user_id: 999 }] });
    const res = await DELETE(getRequest("sess_other"));
    expect(res.status).toBe(403);
    expect(mockEndBrowserSession).not.toHaveBeenCalled();
  });

  it("ends a session owned by the caller, cleans up the ownership row, and releases its concurrency slot", async () => {
    mockQuery.mockResolvedValue({ rows: [{ user_id: 42 }] });
    const res = await DELETE(getRequest("sess_mine"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({ ended: true, id: "sess_mine" });
    expect(mockEndBrowserSession).toHaveBeenCalledWith("sess_mine");
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining("DELETE FROM browser_sessions"),
      ["sess_mine"],
    );
    expect(mockReleaseConcurrencySlot).toHaveBeenCalledTimes(1);
  });

  // Also inverted from a fail-open. A row-less DELETE could be issued by any
  // signed-in caller who knew the id, and had nothing legitimate left to do
  // anyway: the row is gone because the retention sweep reaped it past
  // expires_at, and both the slot release and the usage true-up read that row.
  it("fails closed (403) when no ownership row exists, and never releases a slot it never held", async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    const res = await DELETE(getRequest("sess_legacy"));
    expect(res.status).toBe(403);
    expect(mockEndBrowserSession).not.toHaveBeenCalled();
    expect(mockReleaseConcurrencySlot).not.toHaveBeenCalled();
  });

  it("fails closed (403) when the ownership lookup query itself throws", async () => {
    mockQuery.mockRejectedValue(new Error("connection reset"));
    const res = await DELETE(getRequest("sess_dbfail"));
    expect(res.status).toBe(403);
    expect(mockEndBrowserSession).not.toHaveBeenCalled();
  });

  it("charges a late DELETE only up to expires_at, never for minutes the session did not run", async () => {
    // sec-money-9. Created 8 minutes ago with a 2 minute timeout, so it
    // expired 6 minutes ago and Browserbase ended it then. The DELETE used to
    // bill creation-to-now, 480 seconds; the session ran for 120.
    const now = Date.now();
    mockQuery.mockResolvedValue({
      rows: [
        {
          user_id: 42,
          created_at: new Date(now - 8 * 60_000).toISOString(),
          expires_at: new Date(now - 6 * 60_000).toISOString(),
        },
      ],
    });

    const res = await DELETE(getRequest("sess_late"));

    expect(res.status).toBe(200);
    expect(mockRecordBrowserbaseSeconds).toHaveBeenCalledWith(42, 120);
  });

  it("reads expires_at back from the row it deletes", async () => {
    mockQuery.mockResolvedValue({
      rows: [{ user_id: 42, created_at: new Date().toISOString() }],
    });
    await DELETE(getRequest("sess_mine"));
    const deleteCall = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("DELETE FROM browser_sessions"),
    );
    expect(deleteCall?.[0]).toMatch(/RETURNING[^;]*\bexpires_at\b/);
  });

  it("records the session's real elapsed duration as plan usage on end", async () => {
    const createdAt = new Date(Date.now() - 90_000).toISOString(); // 90s ago
    mockQuery.mockResolvedValue({
      rows: [{ user_id: 42, created_at: createdAt }],
    });
    const res = await DELETE(getRequest("sess_mine"));
    expect(res.status).toBe(200);
    expect(mockRecordBrowserbaseSeconds).toHaveBeenCalledTimes(1);
    const [userId, seconds] = mockRecordBrowserbaseSeconds.mock.calls[0];
    expect(userId).toBe(42);
    expect(seconds).toBeGreaterThanOrEqual(89);
    expect(seconds).toBeLessThanOrEqual(92);
  });

  it("puts an ended session on the audit log, with the seconds it was charged", async () => {
    const createdAt = new Date(Date.now() - 90_000).toISOString();
    mockQuery.mockResolvedValue({
      rows: [{ user_id: 42, created_at: createdAt }],
    });
    await DELETE(getRequest("sess_mine"));
    expect(mockRecord).toHaveBeenCalledTimes(1);
    const [input] = mockRecord.mock.calls[0];
    expect(input).toMatchObject({
      event: "browser.session_ended",
      adminId: 42,
      metadata: { reason: "closed" },
    });
    expect(input.metadata.seconds).toBeGreaterThanOrEqual(89);
  });

  it("writes no ended row when the caller does not own the session", async () => {
    mockQuery.mockResolvedValue({ rows: [{ user_id: 7, created_at: "x" }] });
    await DELETE(getRequest("sess_theirs"));
    expect(mockRecord).not.toHaveBeenCalled();
  });

  it("logs a failed ownership lookup with the session and user before failing closed", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const boom = new Error("connection reset");
    mockQuery.mockRejectedValue(boom);

    const res = await DELETE(getRequest("sess_dbfail"));

    expect(res.status).toBe(403);
    const row = errSpy.mock.calls.find((c) => c.includes(boom));
    expect(row?.[0]).toBe("[browser-sessions] ownership lookup failed");
    expect(row?.[1]).toEqual({ sessionId: "sess_dbfail", userId: 42 });
    errSpy.mockRestore();
  });

  it("logs a failed row delete, which skips the usage write and the slot release, instead of returning ended with no trace", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const boom = new Error("could not serialize access");
    const createdAt = new Date(Date.now() - 90_000).toISOString();
    mockQuery.mockImplementation(async (sql: string) => {
      if (String(sql).includes("DELETE FROM browser_sessions")) throw boom;
      return { rows: [{ user_id: 42, created_at: createdAt }] };
    });

    const res = await DELETE(getRequest("sess_mine"));

    expect(res.status).toBe(200);
    expect(mockEndBrowserSession).toHaveBeenCalledWith("sess_mine");
    expect(mockRecordBrowserbaseSeconds).not.toHaveBeenCalled();
    expect(mockReleaseConcurrencySlot).not.toHaveBeenCalled();
    const row = errSpy.mock.calls.find((c) => c.includes(boom));
    expect(row?.[0]).toBe(
      "[browser-sessions] could not delete the session row",
    );
    expect(row?.[1]).toEqual({ sessionId: "sess_mine", userId: 42 });
    errSpy.mockRestore();
  });

  it("logs a failed usage write with the user, session and seconds, and still ends the session", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const boom = new Error("deadlock detected");
    const createdAt = new Date(Date.now() - 90_000).toISOString();
    mockQuery.mockResolvedValue({
      rows: [{ user_id: 42, created_at: createdAt }],
    });
    mockRecordBrowserbaseSeconds.mockRejectedValue(boom);

    const res = await DELETE(getRequest("sess_mine"));

    expect(res.status).toBe(200);
    await vi.waitFor(() =>
      expect(errSpy.mock.calls.some((c) => c.includes(boom))).toBe(true),
    );
    const row = errSpy.mock.calls.find((c) => c.includes(boom));
    expect(row?.[0]).toBe("[browser-sessions] could not record usage");
    expect(row?.[1]).toEqual({
      userId: 42,
      sessionId: "sess_mine",
      elapsedSeconds: expect.any(Number),
    });
    errSpy.mockRestore();
  });

  it("never records usage when no ownership row exists to compute a duration from", async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    const res = await DELETE(getRequest("sess_legacy"));
    // 403 now, per the fail-closed guard above; the assertion that matters
    // here is unchanged: nothing is billed for a session with no owner row.
    expect(res.status).toBe(403);
    expect(mockRecordBrowserbaseSeconds).not.toHaveBeenCalled();
  });
});
