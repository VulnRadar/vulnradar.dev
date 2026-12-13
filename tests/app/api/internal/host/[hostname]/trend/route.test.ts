/**
 * Route-level tests for GET /api/v3/host/[hostname]/trend.
 *
 * Public, unauthenticated: backs the risk-score history chart on
 * /host/[hostname] (components/host/danger-score-trend.tsx). Reads
 * scan_history directly (host_reputation only ever keeps the latest scan),
 * scoped to is_public = true AND status = 'completed', same privacy
 * boundary as getExactUrlReputation.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

// Rate limiter mocked at the module boundary, same arrangement as the
// sibling suite for GET /api/v3/host/[hostname]: the real one reads the
// client IP through next/headers and writes to the pool, neither of which
// this suite wires up.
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

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({
  getSession: (...a: unknown[]) => mockGetSession(...a),
}));

const { GET } = await import("@/app/api/internal/host/[hostname]/trend/route");
const { PUBLIC_HOST_SQL } = await import("@/lib/database/sql-fragments");

function getRequest(hostname: string, query = "") {
  return new NextRequest(
    `http://localhost/api/v3/host/${encodeURIComponent(hostname)}/trend${query}`,
    { method: "GET" },
  );
}

function params(hostname: string) {
  return { params: Promise.resolve({ hostname }) };
}

function findingRow(overrides: {
  id: number;
  scanned_at: string;
  severity?: string | null;
}) {
  return {
    id: overrides.id,
    scanned_at: overrides.scanned_at,
    findings:
      overrides.severity === null
        ? []
        : [
            {
              severity: overrides.severity ?? "critical",
              title: "Some finding",
            },
          ],
  };
}

beforeEach(() => {
  mockQuery.mockReset();
  mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue(null);
  mockRateLimit.mockReset();
  mockRateLimit.mockResolvedValue({
    allowed: true,
    remaining: 10,
    retryAfterSeconds: 0,
  });
});

describe("GET /api/v3/host/[hostname]/trend", () => {
  it("requires no auth at all -- no session or API key mock is even wired up", async () => {
    const res = await GET(getRequest("example.com"), params("example.com"));
    expect(res.status).toBe(200);
    expect(mockGetSession).not.toHaveBeenCalled();
  });

  it("rate limits per IP and runs no query when the cap is hit", async () => {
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

  it("spends its own rate-limit budget, not the host report's", async () => {
    // The public host page fetches this route and its parent together, so a
    // shared key would charge a single page view twice against one bucket.
    await GET(getRequest("example.com"), params("example.com"));

    expect(mockRateLimit).toHaveBeenCalledTimes(1);
    const [args] = mockRateLimit.mock.calls[0] as unknown as [
      { key: string; limit: string },
    ];
    expect(args.key).toBe("host-trend:203.0.113.9");
    expect(args.limit).toBe("publicScans");
  });

  it("400s for a raw-IP hostname", async () => {
    const res = await GET(getRequest("192.168.1.1"), params("192.168.1.1"));
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("normalizes the hostname the same way host_reputation does before querying", async () => {
    await GET(getRequest("www.Example.com"), params("www.Example.com"));
    const [, queryParams] = mockQuery.mock.calls[0];
    expect((queryParams as unknown[])[0]).toBe("example.com");
  });

  it("scopes the query to public, completed scans only", async () => {
    await GET(getRequest("example.com"), params("example.com"));
    const [sql] = mockQuery.mock.calls[0];
    expect(sql).toContain("FROM scan_history");
    expect(sql).toContain("is_public = true");
    expect(sql).toContain("status = 'completed'");
  });

  it("filters on the exact expression the partial index is built on", async () => {
    // Any other spelling still returns the right rows and silently goes back
    // to walking every public completed scan. Which rows it matches is proven
    // in tests/integration/read-perf.test.ts.
    await GET(getRequest("example.com"), params("example.com"));
    const [sql] = mockQuery.mock.calls[0];
    expect(sql).toContain(`${PUBLIC_HOST_SQL} = $1`);
    expect(sql).not.toContain("~*");
  });

  it("caps the query at the 30-scan LIMIT", async () => {
    await GET(getRequest("example.com"), params("example.com"));
    const [, queryParams] = mockQuery.mock.calls[0];
    expect((queryParams as unknown[])[1]).toBe(30);
  });

  it("returns an empty points array when the host has no matching scan history", async () => {
    const res = await GET(getRequest("neverseen.com"), params("neverseen.com"));
    const body = await res.json();
    expect(body).toEqual({ host: "neverseen.com", points: [] });
  });

  it("computes a danger score per row and returns points oldest-first", async () => {
    // Query orders DESC (newest first) for an efficient LIMIT; the route
    // must reverse this back to chronological order for the chart.
    mockQuery.mockResolvedValue({
      rows: [
        findingRow({ id: 3, scanned_at: "2026-01-03T00:00:00.000Z" }),
        findingRow({
          id: 2,
          scanned_at: "2026-01-02T00:00:00.000Z",
          severity: null,
        }),
        findingRow({ id: 1, scanned_at: "2026-01-01T00:00:00.000Z" }),
      ],
      rowCount: 3,
    });

    const res = await GET(getRequest("bad-site.com"), params("bad-site.com"));
    const body = await res.json();

    expect(body.host).toBe("bad-site.com");
    expect(body.points).toHaveLength(3);
    expect(body.points.map((p: { scanId: number }) => p.scanId)).toEqual([
      1, 2, 3,
    ]);
    expect(body.points[0].scannedAt).toBe("2026-01-01T00:00:00.000Z");
    // Row 2 has no findings at all -> danger score 0.
    expect(body.points[1].dangerScore).toBe(0);
    // Rows with a critical finding score above 0.
    expect(body.points[0].dangerScore).toBeGreaterThan(0);
    expect(body.points[2].dangerScore).toBeGreaterThan(0);
  });

  it("parses a JSON-string findings column the same way getExactUrlReputation does", async () => {
    mockQuery.mockResolvedValue({
      rows: [
        // Real Postgres returns these ORDER BY scanned_at DESC (newest
        // first) -- the route reverses them back to chronological order,
        // so this mock must supply DESC order for that reversal to land
        // the older, non-empty-findings row at points[0].
        {
          id: 2,
          scanned_at: "2026-01-02T00:00:00.000Z",
          findings: JSON.stringify([]),
        },
        {
          id: 1,
          scanned_at: "2026-01-01T00:00:00.000Z",
          findings: JSON.stringify([
            { severity: "critical", title: "Exposed .env file" },
          ]),
        },
      ],
      rowCount: 2,
    });

    const res = await GET(getRequest("bad-site.com"), params("bad-site.com"));
    const body = await res.json();
    expect(body.points[0].dangerScore).toBeGreaterThan(0);
    expect(body.points[1].dangerScore).toBe(0);
  });

  it("500s and does not leak the raw error when the query throws", async () => {
    mockQuery.mockRejectedValue(new Error("db exploded"));
    const res = await GET(getRequest("example.com"), params("example.com"));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).not.toContain("db exploded");
  });

  it("leaves a crawl's per-page rows out, so one crawl is one point", async () => {
    await GET(getRequest("example.com"), params("example.com"));
    const [sql] = mockQuery.mock.calls[0];
    expect(sql).toContain("crawl_parent_id IS NULL");
  });

  it("breaks a scanned_at tie on id so the order is stable", async () => {
    await GET(getRequest("example.com"), params("example.com"));
    const [sql] = mockQuery.mock.calls[0];
    expect(sql).toContain("ORDER BY scanned_at DESC, id DESC");
  });

  describe("scope=mine", () => {
    it("401s without a session and runs no query", async () => {
      const res = await GET(
        getRequest("example.com", "?scope=mine"),
        params("example.com"),
      );
      expect(res.status).toBe(401);
      expect(mockQuery).not.toHaveBeenCalled();
    });

    it("reads the signed-in owner's scans, private ones included", async () => {
      mockGetSession.mockResolvedValue({ userId: 77 });
      const res = await GET(
        getRequest("example.com", "?scope=mine"),
        params("example.com"),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("Cache-Control")).toBe("private, no-store");

      const [sql, queryParams] = mockQuery.mock.calls[0];
      expect(sql).toContain("user_id = $3");
      expect(sql).not.toContain("is_public");
      expect(sql).toContain("status = 'completed'");
      expect(sql).toContain("crawl_parent_id IS NULL");
      expect(sql).toContain(`${PUBLIC_HOST_SQL} = $1`);
      expect(queryParams).toEqual(["example.com", 30, 77]);
    });

    it("does not widen the public series for any other scope value", async () => {
      mockGetSession.mockResolvedValue({ userId: 77 });
      await GET(
        getRequest("example.com", "?scope=everyone"),
        params("example.com"),
      );
      const [sql, queryParams] = mockQuery.mock.calls[0];
      expect(sql).toContain("is_public = true");
      expect(sql).not.toContain("user_id");
      expect(queryParams).toEqual(["example.com", 30]);
      expect(mockGetSession).not.toHaveBeenCalled();
    });
  });
});
