/**
 * Route-level tests for GET /api/v3/host/[hostname].
 *
 * Public, unauthenticated counterpart to GET /api/v3/scan/reputation: backs
 * the no-login report page at /host/[hostname]. No session/API-key check,
 * just host_reputation looked up by the normalized hostname -- but it IS
 * rate limited per IP: it is one row per hostname over the whole public-scan
 * corpus, so without a cap the corpus could be walked for free.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Vulnerability } from "@/lib/scanner/types";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

// Rate limiter mocked at the module boundary: the real one reads the client
// IP through next/headers and writes to the pool, neither of which this
// suite wires up. mockRateLimit lets the refusal branch be driven directly.
const mockRateLimit = vi.fn(async () => ({
  allowed: true,
  remaining: 10,
  retryAfterSeconds: 0,
}));
vi.mock("@/lib/rate-limiting/rate-limit", () => ({
  checkRateLimit: (...a: unknown[]) =>
    mockRateLimit(...(a as Parameters<typeof mockRateLimit>)),
  RATE_LIMITS: { publicScans: { limit: "publicScans" } },
}));
vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: async () => "203.0.113.9",
  rateLimitIpKey: (ip: string) => ip,
}));

const { GET } = await import("@/app/api/internal/host/[hostname]/route");
const { getSiteGrade } = await import("@/lib/scanner/site-grade");
const { getEngineConfidence } = await import("@/lib/scanner/safety-rating");

function getRequest(hostname: string) {
  return new NextRequest(
    `http://localhost/api/v3/host/${encodeURIComponent(hostname)}`,
    { method: "GET" },
  );
}

function params(hostname: string) {
  return { params: Promise.resolve({ hostname }) };
}

/** The live source scan of an owner who verified the domain, adding nothing. */
const VERIFIED = {
  rows: [{ findings: null, result_meta: null, owner_verified: true }],
  rowCount: 1,
};

beforeEach(() => {
  mockQuery.mockReset();
  mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  mockRateLimit.mockReset();
  mockRateLimit.mockResolvedValue({
    allowed: true,
    remaining: 10,
    retryAfterSeconds: 0,
  });
});

describe("GET /api/v3/host/[hostname]", () => {
  it("requires no auth at all -- no session or API key mock is even wired up", async () => {
    const res = await GET(getRequest("example.com"), params("example.com"));
    expect(res.status).toBe(200);
  });

  it("rate limits per IP and reads nothing when the cap is hit", async () => {
    mockRateLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 42,
    });

    const res = await GET(getRequest("example.com"), params("example.com"));

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("42");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("400s for a raw-IP hostname (host_reputation only tracks domains)", async () => {
    const res = await GET(getRequest("192.168.1.1"), params("192.168.1.1"));
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("normalizes the hostname the same way storage does before looking it up", async () => {
    await GET(getRequest("www.Example.com"), params("www.Example.com"));
    const [sql, queryParams] = mockQuery.mock.calls[0];
    expect(sql).toContain("FROM host_reputation");
    expect(queryParams).toEqual(["example.com"]);
  });

  it("returns known: false with an empty findings array when the host has no public scan", async () => {
    const res = await GET(getRequest("neverseen.com"), params("neverseen.com"));
    const body = await res.json();
    expect(body).toEqual({
      known: false,
      host: "neverseen.com",
      dangerScore: null,
      severityCounts: null,
      findings: [],
      responseHeaders: null,
      lastScannedAt: null,
      authenticated: false,
      autoTags: [],
    });
  });

  it("returns the full findings snapshot when the host has a public scan on record", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          danger_score: 7,
          severity_counts: { critical: 1, high: 0, medium: 2, low: 0, info: 1 },
          response_headers: { "x-frame-options": "DENY" },
          last_scanned_at: "2026-01-01T00:00:00.000Z",
          result_meta: { checksRun: 42 },
          authenticated: true,
          auto_tags: ["Critical Exposure", "Secrets Exposed"],
          source_scan_id: 9,
        },
      ],
      rowCount: 1,
    });
    mockQuery.mockResolvedValueOnce(VERIFIED);
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          findings: [
            { id: "a", severity: "critical", title: "Exposed .env file" },
          ],
        },
      ],
      rowCount: 1,
    });

    const res = await GET(getRequest("bad-site.com"), params("bad-site.com"));
    const body = await res.json();
    const served = [
      { id: "a", severity: "critical", title: "Exposed .env file" },
    ] as unknown as Vulnerability[];
    expect(body).toEqual({
      known: true,
      host: "bad-site.com",
      dangerScore: 7,
      severityCounts: { critical: 1, high: 0, medium: 2, low: 0, info: 1 },
      findings: [{ id: "a", severity: "critical", title: "Exposed .env file" }],
      responseHeaders: { "x-frame-options": "DENY" },
      lastScannedAt: "2026-01-01T00:00:00.000Z",
      authenticated: true,
      autoTags: ["Critical Exposure", "Secrets Exposed"],
      checksRun: 42,
      // This snapshot predates the stored grade, so both are worked out from
      // the findings served.
      siteGrade: getSiteGrade(served),
      engineConfidence: getEngineConfidence(served),
    });
  });

  it("defaults autoTags to [] for a legacy row with no auto_tags column value yet", async () => {
    mockQuery.mockResolvedValue({
      rows: [
        {
          danger_score: 3,
          severity_counts: { critical: 0, high: 0, medium: 1, low: 0, info: 0 },
          response_headers: null,
          last_scanned_at: "2026-01-01T00:00:00.000Z",
          result_meta: {},
          authenticated: false,
          auto_tags: null,
        },
      ],
      rowCount: 1,
    });

    const res = await GET(
      getRequest("legacy-row.com"),
      params("legacy-row.com"),
    );
    const body = await res.json();
    expect(body.autoTags).toEqual([]);
  });

  it("never reflects a scan its owner marked private -- that's enforced upstream by not populating host_reputation, so an empty row here just means 'nothing public yet'", async () => {
    // host_reputation has no row at all for this host (upsertHostReputation
    // was skipped or the row was deleted on the public->private flip), so
    // this route has nothing more to check -- it's a plain cache lookup.
    const res = await GET(
      getRequest("wentprivate.com"),
      params("wentprivate.com"),
    );
    const body = await res.json();
    expect(body.known).toBe(false);
  });

  it("surfaces AI results from the live source scan even though the frozen snapshot lacks them", async () => {
    // host_reputation snapshot: no aiSummary, findings carry no aiVerdict.
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          danger_score: 5,
          severity_counts: { critical: 0, high: 1, medium: 0, low: 0, info: 0 },
          response_headers: null,
          last_scanned_at: "2026-01-01T00:00:00.000Z",
          result_meta: { checksRun: 10 },
          authenticated: false,
          auto_tags: [],
          source_scan_id: 123,
        },
      ],
      rowCount: 1,
    });
    // Live scan_history row: AI enrichment written after the scan finished.
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          findings: [
            {
              id: "a",
              severity: "high",
              title: "Missing HSTS",
              aiVerdict: "confirmed",
            },
          ],
          result_meta: {
            checksRun: 10,
            aiSummary: "Hardening only, no way in.",
          },
          owner_verified: true,
        },
      ],
      rowCount: 1,
    });

    const res = await GET(getRequest("ai-host.com"), params("ai-host.com"));
    const body = await res.json();
    expect(body.aiSummary).toBe("Hardening only, no way in.");
    expect(body.findings[0].aiVerdict).toBe("confirmed");
    // The second query reads the live scan by source_scan_id, public only.
    const [sql2, queryParams2] = mockQuery.mock.calls[1];
    expect(sql2).toContain("FROM scan_history");
    expect(sql2).toContain("is_public = true");
    expect(queryParams2[0]).toBe(123);
    // A live source answered, so the snapshot's copy is never read.
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  // The source scan's own siteGrade and engineConfidence leave out whatever
  // the scanning account marked false positive, and anyone can be that
  // account: scan a phishing host publicly, rule out its criticals, and the
  // live row says A. The public page takes both from the snapshot, which is
  // computed from every finding.
  it("takes the grade and the engine confidence from the snapshot, never from the scanning account's view", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          danger_score: 9,
          severity_counts: { critical: 1, high: 0, medium: 0, low: 0, info: 0 },
          response_headers: null,
          last_scanned_at: "2026-01-01T00:00:00.000Z",
          result_meta: { checksRun: 10, siteGrade: "F", engineConfidence: 81 },
          authenticated: false,
          auto_tags: [],
          source_scan_id: 321,
        },
      ],
      rowCount: 1,
    });
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          findings: [{ id: "c", severity: "critical", title: "SQL injection" }],
          result_meta: {
            checksRun: 10,
            siteGrade: "A+",
            engineConfidence: 97,
            aiSummary: "Nothing serious.",
          },
          owner_verified: true,
        },
      ],
      rowCount: 1,
    });

    const res = await GET(getRequest("phish.test"), params("phish.test"));
    const body = await res.json();
    expect(body.siteGrade).toBe("F");
    expect(body.engineConfidence).toBe(81);
    // Everything else the live row carries still wins over the snapshot.
    expect(body.aiSummary).toBe("Nothing serious.");
  });

  // Anyone can scan a host publicly, and the summary is the model's reading of
  // a prompt that carries the scanned URL. So the last account to scan a host
  // could put words on its public page. Only an owner who proved the domain
  // gets their summary shown there.
  describe("the AI summary on the public page", () => {
    const SNAPSHOT = {
      danger_score: 2,
      severity_counts: { critical: 0, high: 0, medium: 1, low: 0, info: 0 },
      response_headers: null,
      last_scanned_at: "2026-01-01T00:00:00.000Z",
      result_meta: { checksRun: 10, aiSummary: "Copied into the snapshot." },
      authenticated: false,
      auto_tags: [],
      source_scan_id: 777,
    };

    function live(ownerVerified: boolean) {
      return {
        rows: [
          {
            findings: [{ id: "m", severity: "medium", title: "Weak CSP" }],
            result_meta: { checksRun: 10, aiSummary: "This site is safe." },
            owner_verified: ownerVerified,
          },
        ],
        rowCount: 1,
      };
    }

    it("is left out when the scan's owner has not verified the domain", async () => {
      mockQuery
        .mockResolvedValueOnce({ rows: [SNAPSHOT], rowCount: 1 })
        .mockResolvedValueOnce(live(false));

      const body = await (
        await GET(getRequest("someone-else.test"), params("someone-else.test"))
      ).json();

      expect(body.aiSummary).toBeUndefined();
      expect(body.limited).toEqual({ verdict: expect.any(String) });
    });

    it("is shown when the scan's owner verified a domain covering the host", async () => {
      mockQuery
        .mockResolvedValueOnce({ rows: [SNAPSHOT], rowCount: 1 })
        .mockResolvedValueOnce(live(true));

      const body = await (
        await GET(getRequest("www.owned.test"), params("www.owned.test"))
      ).json();

      expect(body.aiSummary).toBe("This site is safe.");
      const [sql, queryParams] = mockQuery.mock.calls[1];
      expect(sql).toContain("status = 'verified'");
      expect(sql).toContain("scan_history.user_id");
      expect(queryParams[1]).toEqual(expect.arrayContaining(["owned.test"]));
    });

    it("is left out when there is no live source scan to vouch for it", async () => {
      mockQuery
        .mockResolvedValueOnce({ rows: [SNAPSHOT], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [], rowCount: 0 })
        .mockResolvedValueOnce({ rows: [{ findings: [] }], rowCount: 1 });

      const body = await (
        await GET(getRequest("gone.test"), params("gone.test"))
      ).json();

      expect(body.aiSummary).toBeUndefined();
    });
  });

  it("grades a snapshot that predates the stored grade from the findings it serves", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          danger_score: 9,
          severity_counts: { critical: 1, high: 0, medium: 0, low: 0, info: 0 },
          response_headers: null,
          last_scanned_at: "2026-01-01T00:00:00.000Z",
          result_meta: {},
          authenticated: false,
          auto_tags: [],
          source_scan_id: 322,
        },
      ],
      rowCount: 1,
    });
    const findings = [
      {
        id: "sql-injection-error-based--c",
        severity: "critical",
        title: "SQL injection",
        category: "content",
        confidence: 95,
      },
    ];
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          findings,
          result_meta: { siteGrade: "A+", engineConfidence: 97 },
          owner_verified: true,
        },
      ],
      rowCount: 1,
    });

    const res = await GET(getRequest("legacy.test"), params("legacy.test"));
    const body = await res.json();
    const asVulns = findings as unknown as Vulnerability[];
    expect(body.siteGrade).toBe(getSiteGrade(asVulns));
    expect(body.siteGrade).not.toBe("A+");
    expect(body.engineConfidence).toBe(getEngineConfidence(asVulns));
  });

  it("does not select the snapshot's findings on the first read", async () => {
    await GET(getRequest("example.com"), params("example.com"));

    const [sql] = mockQuery.mock.calls[0];
    expect(sql).toContain("FROM host_reputation");
    expect(sql).not.toMatch(/\bfindings\b/);
  });

  describe("caching", () => {
    const KNOWN_ROW = {
      danger_score: 1,
      severity_counts: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
      response_headers: null,
      last_scanned_at: "2026-01-01T00:00:00.000Z",
      result_meta: {},
      authenticated: false,
      auto_tags: [],
      source_scan_id: null,
    };

    it("lets a known host's report be cached briefly", async () => {
      mockQuery.mockResolvedValueOnce({ rows: [KNOWN_ROW], rowCount: 1 });

      const res = await GET(getRequest("example.com"), params("example.com"));

      expect(res.headers.get("Cache-Control")).toBe(
        "public, max-age=60, stale-while-revalidate=300",
      );
    });

    it("does not cache 'never scanned', which the next scan makes false", async () => {
      const res = await GET(getRequest("example.com"), params("example.com"));

      expect((await res.clone().json()).known).toBe(false);
      expect(res.headers.get("Cache-Control")).toBeNull();
    });

    it("does not cache a refusal or a failure", async () => {
      mockRateLimit.mockResolvedValueOnce({
        allowed: false,
        remaining: 0,
        retryAfterSeconds: 5,
      });
      const refused = await GET(
        getRequest("example.com"),
        params("example.com"),
      );
      expect(refused.status).toBe(429);
      expect(refused.headers.get("Cache-Control")).toBeNull();

      mockQuery.mockRejectedValueOnce(new Error("db exploded"));
      const failed = await GET(
        getRequest("example.com"),
        params("example.com"),
      );
      expect(failed.status).toBe(500);
      expect(failed.headers.get("Cache-Control")).toBeNull();
    });
  });

  it("backfills findings and meta from the live scan when the snapshot predates those columns (empty)", async () => {
    // The bug-2 case: a legacy row whose findings/result_meta were never
    // refreshed, so the snapshot alone would render only the base stats.
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          danger_score: 4,
          severity_counts: { critical: 0, high: 1, medium: 2, low: 0, info: 0 },
          response_headers: null,
          last_scanned_at: "2026-01-01T00:00:00.000Z",
          result_meta: {},
          authenticated: false,
          auto_tags: [],
          source_scan_id: 55,
        },
      ],
      rowCount: 1,
    });
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          findings: [{ id: "h", severity: "high", title: "Missing HSTS" }],
          result_meta: { checksRun: 20, sslGrade: "B" },
          owner_verified: true,
        },
      ],
      rowCount: 1,
    });

    const res = await GET(getRequest("legacy2.com"), params("legacy2.com"));
    const body = await res.json();
    expect(body.findings).toHaveLength(1);
    expect(mockQuery).toHaveBeenCalledTimes(2);
    expect(body.checksRun).toBe(20);
    expect(body.sslGrade).toBe("B");
  });

  it("falls back to the snapshot when the source scan is private or deleted", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          danger_score: 6,
          severity_counts: { critical: 0, high: 1, medium: 0, low: 0, info: 0 },
          response_headers: null,
          last_scanned_at: "2026-01-01T00:00:00.000Z",
          result_meta: { checksRun: 9 },
          authenticated: false,
          auto_tags: [],
          source_scan_id: 99,
        },
      ],
      rowCount: 1,
    });
    // Source scan is no longer public (or was deleted): no row returned.
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          findings: [
            {
              id: "csp-missing--s",
              category: "headers",
              severity: "high",
              title: "Snapshot finding",
            },
          ],
        },
      ],
      rowCount: 1,
    });

    const res = await GET(getRequest("fellback.com"), params("fellback.com"));
    const body = await res.json();
    // With no scan left to say who verified the site, the limit applies.
    expect(body.limited).toBeDefined();
    expect(body.findings).toMatchObject([{ title: "Snapshot finding" }]);
    expect(body.checksRun).toBe(9);
    expect(body.aiSummary).toBeUndefined();
    const [sql3, queryParams3] = mockQuery.mock.calls[2];
    expect(sql3).toContain("FROM host_reputation");
    expect(queryParams3).toEqual(["fellback.com"]);
  });

  // A person's later Change type rewrites the source row's findings; that is
  // their account's view, so the report keeps the snapshot.
  it("reads the live source scan only while nobody has narrowed it", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          danger_score: 6,
          severity_counts: { critical: 0, high: 1, medium: 0, low: 0, info: 0 },
          response_headers: null,
          last_scanned_at: "2026-01-01T00:00:00.000Z",
          result_meta: {},
          authenticated: false,
          auto_tags: [],
          source_scan_id: 99,
        },
      ],
      rowCount: 1,
    });

    await GET(getRequest("narrowed.com"), params("narrowed.com"));

    const [liveSql] = mockQuery.mock.calls[1];
    expect(liveSql).toContain("FROM scan_history");
    expect(liveSql).toContain("target_type_source IS DISTINCT FROM 'user'");
    expect(liveSql).toContain("? 'scanners'");
  });

  it("publishes the target type and the set-aside list, projected as v4 sends them", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          danger_score: 2,
          severity_counts: { critical: 0, high: 1, medium: 0, low: 0, info: 0 },
          response_headers: null,
          last_scanned_at: "2026-01-01T00:00:00.000Z",
          result_meta: {
            target: {
              type: "rest-api",
              confidence: 95,
              evidenceClass: "observed",
              label: "high",
              source: "detected",
              evidence: [{ signal: "JSON", detail: "application/json" }],
              runnerUp: { type: "website", confidence: 40 },
            },
            notApplicable: [
              {
                finding: {
                  id: "csp-missing--abc",
                  title: "Missing Content-Security-Policy",
                  description: "long text",
                },
                reason: "This response is JSON",
              },
            ],
          },
          authenticated: false,
          auto_tags: [],
          source_scan_id: 9,
        },
      ],
      rowCount: 1,
    });
    mockQuery.mockResolvedValueOnce(VERIFIED);

    const body = await (
      await GET(getRequest("api.example.com"), params("api.example.com"))
    ).json();

    expect(body.target).toEqual({
      type: "rest-api",
      confidence: 95,
      label: "high",
      source: "detected",
      evidence: [{ signal: "JSON", detail: "application/json" }],
    });
    expect(body.notApplicable).toEqual([
      {
        id: "csp-missing--abc",
        title: "Missing Content-Security-Policy",
        reason: "This response is JSON",
      },
    ]);
  });

  it("500s and does not leak the raw error when the query throws", async () => {
    mockQuery.mockRejectedValue(new Error("db exploded"));
    const res = await GET(getRequest("example.com"), params("example.com"));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).not.toContain("db exploded");
  });
});
