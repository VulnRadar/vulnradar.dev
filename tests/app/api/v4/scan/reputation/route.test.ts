/**
 * Route-level tests for GET /api/v3/scan/reputation.
 *
 * Extension-facing endpoint: dual auth (API key or session cookie, same
 * pattern as POST /api/v3/scan), rate-limited via
 * lib/rate-limiting/rate-limit.ts, backed by a mocked database pool. The
 * response shape is a contract another agent (the extension) codes
 * against directly, so several assertions pin the exact field names.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { expectSchema, inSpace } from "../../_contract";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

const mockValidateApiKey = vi.fn();
vi.mock("@/lib/api/api-keys", () => ({
  validateApiKey: (...args: unknown[]) => mockValidateApiKey(...args),
}));

const mockCheckRateLimit = vi.fn();
vi.mock("@/lib/rate-limiting/rate-limit", () => ({
  checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
  RATE_LIMITS: {
    api: { limit: "api", maxAttempts: 100, windowSeconds: 3600 },
    reputation: { limit: "reputation", maxAttempts: 600, windowSeconds: 3600 },
  },
}));

const { GET } = await import("@/app/api/v4/scan/reputation/route");

function getRequest(host?: string, headers: Record<string, string> = {}) {
  const url = host
    ? `http://localhost/api/v3/scan/reputation?host=${encodeURIComponent(host)}`
    : "http://localhost/api/v3/scan/reputation";
  return new NextRequest(url, { method: "GET", headers });
}

beforeEach(() => {
  mockQuery.mockReset();
  mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({ userId: 7 });
  mockValidateApiKey.mockReset();
  mockCheckRateLimit.mockReset();
  mockCheckRateLimit.mockResolvedValue({
    allowed: true,
    remaining: 99,
    retryAfterSeconds: 0,
  });
});

describe("GET /api/v3/scan/reputation", () => {
  it("401s with no API key and no session", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await GET(getRequest("example.com"));
    expect(res.status).toBe(401);
  });

  it("401s on an invalid API key", async () => {
    mockValidateApiKey.mockResolvedValue(null);
    const res = await GET(
      getRequest("example.com", { authorization: "Bearer bad-key" }),
    );
    expect(res.status).toBe(401);
    expect(mockGetSession).not.toHaveBeenCalled();
  });

  it("403s when the API key holder needs to accept updated terms", async () => {
    mockValidateApiKey.mockResolvedValue({
      userId: 7,
      needsTermsAcceptance: true,
    });
    const res = await GET(
      getRequest("example.com", { authorization: "Bearer good-key" }),
    );
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("TERMS_ACCEPTANCE_REQUIRED");
    expect(mockCheckRateLimit).not.toHaveBeenCalled();
  });

  it("403s a key without scan:read", async () => {
    mockValidateApiKey.mockResolvedValue({ userId: 7, scopes: ["scan:write"] });
    const res = await GET(
      getRequest("example.com", { authorization: "Bearer write-only" }),
    );
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("SCOPE_MISSING");
  });

  it("authenticates via a valid API key", async () => {
    mockValidateApiKey.mockResolvedValue({ userId: 9 });
    const res = await GET(
      getRequest("example.com", { authorization: "Bearer good-key" }),
    );
    expect(res.status).toBe(200);
    expect(mockCheckRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({ key: "scan-reputation:9" }),
    );
  });

  it("429s when the rate limit is exceeded", async () => {
    mockCheckRateLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 120,
    });
    const res = await GET(getRequest("example.com"));
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("120");
    expect((await res.json()).code).toBe("RATE_LIMITED");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  // The extension looks up every site its user visits, so this route has its
  // own, much higher, named limit rather than the general API cap.
  it("counts against the reputation limit, not the general API one", async () => {
    await GET(getRequest("example.com"));
    expect(mockCheckRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({
        key: "scan-reputation:7",
        limit: "reputation",
      }),
    );
  });

  // Validated before the limiter: a tab on an IP address or a browser page
  // must not spend the caller's window.
  it("400s when host is missing, without spending the rate limit", async () => {
    const res = await GET(getRequest());
    expect(res.status).toBe(400);
    expect(mockCheckRateLimit).not.toHaveBeenCalled();
  });

  it("400s for a raw-IP host (host_reputation only tracks domains), without spending the rate limit", async () => {
    const res = await GET(getRequest("192.168.1.1"));
    expect(res.status).toBe(400);
    expect(mockCheckRateLimit).not.toHaveBeenCalled();
  });

  it("answers an exact page match by origin and path, with the public id and without the stored query", async () => {
    const publicId = "fedcba9876543210fedcba9876543210";
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 77,
          public_id: publicId,
          origin_path: "https://example.com/account",
          findings: [{ severity: "high", id: "csp-missing--t" }],
          scanned_at: "2026-02-01T00:00:00.000Z",
        },
      ],
      rowCount: 1,
    });
    const url = "https://example.com/account";
    const res = await GET(
      new NextRequest(
        `http://localhost/api/v3/scan/reputation?host=example.com&url=${encodeURIComponent(url)}`,
      ),
    );
    const body = await res.json();
    expect(body).toMatchObject({
      known: true,
      matchType: "exact",
      scanId: 77,
      scanPublicId: publicId,
      scannedUrl: "https://example.com/account",
    });
    const [, params] = mockQuery.mock.calls[0];
    expect(params).toEqual([
      ["https://example.com/account", "https://example.com/account/"],
      7,
    ]);
  });

  it("normalizes the host the same way storage does before looking it up", async () => {
    await GET(getRequest("https://www.Example.com:8443/some/path"));
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("FROM host_reputation");
    // The host, and the caller, who sees the full counts of their own scan.
    expect(params).toEqual(["example.com", 7]);
  });

  it("returns known: false with all-null fields when the host has never been scanned", async () => {
    const res = await GET(getRequest("neverseen.com"));
    const body = await res.json();
    expect(body).toEqual({
      known: false,
      host: "neverseen.com",
      dangerScore: null,
      verdict: null,
      severityCounts: null,
      lastScannedAt: null,
      scanId: null,
      scanPublicId: null,
      matchType: null,
      scannedUrl: null,
    });
  });

  it("returns the cached reputation with the exact contract shape when known, verdict computed from the canonical safety-rating scorer (not re-derived from severityCounts)", async () => {
    mockQuery.mockResolvedValue({
      rows: [
        {
          danger_score: 8,
          severity_counts: { critical: 1, high: 2, medium: 0, low: 3, info: 5 },
          last_scanned_at: "2026-01-01T00:00:00.000Z",
          full_view: true,
          source_scan_id: 42,
          source_scan_public_id: "0123456789abcdef0123456789abcdef",
          scanned_url: "https://bad-site.com/some/page",
          findings: [
            { severity: "critical", id: "sql-injection-error-based--t" },
            { severity: "high", id: "csp-missing--t" },
            { severity: "high", id: "csp-missing--t" },
          ],
        },
      ],
      rowCount: 1,
    });
    const res = await GET(getRequest("bad-site.com"));
    const body = await res.json();
    expect(body).toEqual({
      known: true,
      host: "bad-site.com",
      dangerScore: 8,
      verdict: "unsafe",
      severityCounts: { critical: 1, high: 2, medium: 0, low: 3, info: 5 },
      lastScannedAt: "2026-01-01T00:00:00.000Z",
      scanId: 42,
      scanPublicId: "0123456789abcdef0123456789abcdef",
      matchType: "host",
      // Never the row's real scanned_url on a host-level fallback match --
      // that would leak an unrelated user's scanned URL (and its query
      // string) to any caller who only knows the hostname
      // (AUDIT-009#reputation-01).
      scannedUrl: null,
    });
  });

  it("computes verdict as safe (not caution) for a host whose only high-severity finding is hardening, not exploitable -- the exact bug this field was added to fix", async () => {
    mockQuery.mockResolvedValue({
      rows: [
        {
          danger_score: 1,
          severity_counts: { critical: 0, high: 1, medium: 0, low: 0, info: 0 },
          last_scanned_at: "2026-01-01T00:00:00.000Z",
          full_view: true,
          source_scan_id: 55,
          scanned_url: null,
          findings: [{ severity: "high", id: "csp-missing--t" }],
        },
      ],
      rowCount: 1,
    });
    const res = await GET(getRequest("clean-site.com"));
    const body = await res.json();
    expect(body.verdict).toBe("safe");
    expect(body.dangerScore).toBe(1);
  });

  it("reports scanId: null when source_scan_id has been auto-nulled (source scan deleted)", async () => {
    mockQuery.mockResolvedValue({
      rows: [
        {
          danger_score: 3,
          severity_counts: { critical: 0, high: 0, medium: 1, low: 0, info: 0 },
          last_scanned_at: "2026-01-01T00:00:00.000Z",
          full_view: true,
          source_scan_id: null,
        },
      ],
      rowCount: 1,
    });
    const res = await GET(getRequest("dangling.com"));
    const body = await res.json();
    expect(body.known).toBe(true);
    expect(body.scanId).toBeNull();
    expect(body.scanPublicId).toBeNull();
  });

  it("500s and does not leak the raw error when the query throws", async () => {
    mockQuery.mockRejectedValue(new Error("db exploded"));
    const res = await GET(getRequest("example.com"));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).not.toContain("db exploded");
  });
});

describe("GET /api/v4/scan/reputation - the v4 contract", () => {
  const PUBLIC_ID = "0123456789abcdef0123456789abcdef";

  function known() {
    mockQuery.mockResolvedValue({
      rows: [
        {
          danger_score: 8,
          severity_counts: { critical: 1, high: 2, medium: 0, low: 3, info: 5 },
          last_scanned_at: "2026-01-01T00:00:00.000Z",
          full_view: true,
          source_scan_id: 42,
          source_scan_public_id: PUBLIC_ID,
          scanned_url: "https://bad-site.com/some/page",
          findings: [
            { severity: "critical", id: "sql-injection-error-based--t" },
          ],
        },
      ],
      rowCount: 1,
    });
  }

  it("names the source scan by its public id, under scanId", async () => {
    known();
    const res = await GET(await inSpace(getRequest("bad-site.com"), "v4"));
    expect(res.status).toBe(200);
    const json = await expectSchema(res, "Reputation");
    expect(json.scanId).toBe(PUBLIC_ID);
    expect(json).not.toHaveProperty("scanPublicId");
  });

  it("answers a host never scanned", async () => {
    const res = await GET(
      await inSpace(getRequest("never.example"), "v4 without marker"),
    );
    expect((await expectSchema(res, "Reputation")).known).toBe(false);
  });

  it("answers the v3 alias with both ids, as v3 always did", async () => {
    known();
    const res = await GET(
      await inSpace(getRequest("bad-site.com"), "v3 alias"),
    );
    const json = await res.json();
    expect(json.scanId).toBe(42);
    expect(json.scanPublicId).toBe(PUBLIC_ID);
  });

  it("answers a missing host in the envelope", async () => {
    const res = await GET(await inSpace(getRequest(), "v4"));
    expect(res.status).toBe(400);
    expect((await expectSchema(res, "Error")).code).toBe("INVALID_REQUEST");
  });
});
