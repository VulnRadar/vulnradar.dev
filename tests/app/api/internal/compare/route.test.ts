/**
 * Route-level tests for GET /api/v3/compare.
 *
 * Mocks the database pool and session; the route's own auth-gating,
 * ownership scoping, and diff computation run for real.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

const { GET } = await import("@/app/api/internal/compare/route");

function compareRequest(a?: string, b?: string): NextRequest {
  const params = new URLSearchParams();
  if (a !== undefined) params.set("a", a);
  if (b !== undefined) params.set("b", b);
  return new NextRequest(
    `http://localhost/api/v3/compare?${params.toString()}`,
  );
}

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({ userId: 42 });
});

describe("GET /api/v3/compare", () => {
  it("requires authentication before touching the database", async () => {
    mockGetSession.mockResolvedValue(null);

    const res = await GET(compareRequest("1", "2"));

    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("requires both scan IDs", async () => {
    const res = await GET(compareRequest("1"));

    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("scopes the lookup query to the session's own user_id", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await GET(compareRequest("1", "2"));

    const [sql, params] = mockQuery.mock.calls[0];
    // Scoped to the caller. This is the assertion that matters: without it
    // the route would read another user's scans.
    expect(sql).toContain("user_id = $5");
    // Both id shapes resolve, because the history list hands the client
    // public_id while older bookmarks still carry the numeric id.
    expect(sql).toContain("public_id = $1");
    expect(sql).toContain("public_id = $2");
    expect(sql).toContain("id = $3");
    expect(sql).toContain("id = $4");
    // "1" and "2" are legacy numeric ids, so they resolve on both arms.
    expect(params).toEqual(["1", "2", 1, 2, 42]);
  });

  it("rejects comparing a scan owned by another user instead of silently allowing it", async () => {
    // The caller owns scan "1". Scan "99" belongs to a different user, so
    // the route's "AND user_id = $3" clause excludes it from the result
    // set entirely: the query comes back with only 1 row instead of 2.
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: "1",
          public_id: "a1b2c3d4e5f60718293a4b5c6d7e8f90",
          url: "https://example.com",
          summary: { critical: 0 },
          findings: [],
          findings_count: 0,
          duration: 100,
          scanned_at: "2024-01-01T00:00:00Z",
          source: "web",
          status: "completed",
        },
      ],
    });

    const res = await GET(compareRequest("1", "99"));

    expect(res.status).toBe(404);
    const json = await res.json();
    expect(json.error).toBe("One or both scans not found");
  });

  it("looks scans up by public_id, the id shape the history list returns", async () => {
    // Regression: this route matched `id IN ($1,$2)` against the SERIAL
    // primary key, but app/api/v3/history/route.ts projects
    // `sh.public_id AS id`, so every id the compare page holds is a 32-char
    // hex. A public_id beginning with a digit was coerced to a different
    // scan of the caller's own by getQueryParamInt's parseInt; one beginning
    // with a letter became null.
    const publicA = "7a3f0000000000000000000000000001";
    const publicB = "7a3f0000000000000000000000000002";
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await GET(compareRequest(publicA, publicB));

    const [, params] = mockQuery.mock.calls[0];
    // Both resolve as public_ids; neither is a legacy numeric id, so the
    // numeric arms are null and cannot collide with an unrelated row.
    expect(params).toEqual([publicA, publicB, null, null, 42]);
  });

  it("returns 404 when neither scan ID belongs to the caller", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await GET(compareRequest("1", "2"));

    expect(res.status).toBe(404);
  });

  it("computes added/removed/unchanged findings between two owned scans, parsing findings stored as a JSON string", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: "1",
          url: "https://example.com",
          summary: { critical: 1 },
          findings: JSON.stringify([
            { title: "Missing CSP", severity: "medium" },
            { title: "Weak SPF", severity: "low" },
          ]),
          findings_count: 2,
          scanned_at: "2024-01-01T00:00:00Z",
          source: "web",
          status: "completed",
        },
        {
          id: "2",
          url: "https://example.com",
          summary: { critical: 0 },
          // findings already deserialized (jsonb driver behavior) — the
          // route must handle both shapes.
          findings: [
            { title: "Weak SPF", severity: "low" },
            { title: "Expired TLS Certificate", severity: "critical" },
          ],
          findings_count: 2,
          scanned_at: "2024-01-02T00:00:00Z",
          source: "web",
          status: "completed",
        },
      ],
    });

    const res = await GET(compareRequest("1", "2"));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.diff.added).toEqual([
      { title: "Expired TLS Certificate", severity: "critical" },
    ]);
    expect(json.diff.removed).toEqual([
      { title: "Missing CSP", severity: "medium" },
    ]);
    expect(json.diff.unchanged).toEqual([
      { title: "Weak SPF", severity: "low" },
    ]);
    expect(json.diff.summary).toEqual({
      added: 1,
      removed: 1,
      unchanged: 1,
      changed: 0,
    });
    expect(json.scanA.id).toBe("1");
    expect(json.scanB.id).toBe("2");
    expect(json.scanA.findings).toBeUndefined();
    expect(json.scanB.findings).toBeUndefined();
  });
});

function scanRow(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    public_id: `pub${id}`,
    url: "https://example.com/",
    summary: {},
    findings: [],
    findings_count: 0,
    duration: 100,
    scanned_at: `2024-01-0${id}T00:00:00Z`,
    source: "web",
    status: "completed",
    ...overrides,
  };
}

function hostsRequest(): NextRequest {
  return new NextRequest("http://localhost/api/v3/compare?hosts=1");
}

describe("GET /api/v3/compare on scans that did not finish", () => {
  it.each(["pending", "running", "failed", "cancelled"])(
    "answers 409 for a %s scan instead of diffing its empty findings",
    async (status) => {
      // A row that never finished is stored with no findings, so against a
      // completed scan every finding read as fixed.
      mockQuery.mockResolvedValueOnce({
        rows: [
          scanRow(1, {
            findings: [{ title: "Missing CSP", severity: "high" }],
          }),
          scanRow(2, { status }),
        ],
      });

      const res = await GET(compareRequest("pub1", "pub2"));

      expect(res.status).toBe(409);
      const json = await res.json();
      expect(json.error).toBe("That scan did not finish");
      expect(json.status).toBe(status);
      expect(json.diff).toBeUndefined();
    },
  );

  it("still answers 404 for a scan that is not the caller's, whatever state it is in", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [scanRow(1)] });

    const res = await GET(compareRequest("pub1", "someone-elses-pending"));

    expect(res.status).toBe(404);
  });

  it("still diffs two completed scans", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [scanRow(1), scanRow(2)] });

    const res = await GET(compareRequest("pub1", "pub2"));

    expect(res.status).toBe(200);
  });
});

describe("GET /api/v3/compare keyed by finding id", () => {
  const finding = (id: string, title: string, severity: string) => ({
    id,
    title,
    severity,
  });

  it("does not merge two findings that share a title but not an id", async () => {
    // The same check firing on two URLs of a crawl: one was fixed, a different
    // one is new. Keyed by title they read as one finding that never moved.
    mockQuery.mockResolvedValueOnce({
      rows: [
        scanRow(1, {
          findings: [finding("xss--aaa", "Reflected XSS", "high")],
        }),
        scanRow(2, {
          findings: [finding("xss--bbb", "Reflected XSS", "high")],
        }),
      ],
    });

    const json = await (await GET(compareRequest("pub1", "pub2"))).json();

    expect(json.diff.summary).toEqual({
      added: 1,
      removed: 1,
      unchanged: 0,
      changed: 0,
    });
    expect(json.diff.unchanged).toEqual([]);
  });

  it("reports a finding present in both at a different severity as changed, not unchanged", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        scanRow(1, { findings: [finding("hsts--a", "No HSTS", "medium")] }),
        scanRow(2, { findings: [finding("hsts--a", "No HSTS", "high")] }),
      ],
    });

    const json = await (await GET(compareRequest("pub1", "pub2"))).json();

    expect(json.diff.changed).toEqual([
      {
        id: "hsts--a",
        title: "No HSTS",
        severity: "high",
        previousSeverity: "medium",
      },
    ]);
    expect(json.diff.unchanged).toEqual([]);
    expect(json.diff.summary.changed).toBe(1);
  });

  it("matches a finding by id even when its title was reworded between scans", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        scanRow(1, { findings: [finding("hsts--a", "No HSTS", "high")] }),
        scanRow(2, {
          findings: [finding("hsts--a", "Missing HSTS header", "high")],
        }),
      ],
    });

    const json = await (await GET(compareRequest("pub1", "pub2"))).json();

    expect(json.diff.summary).toMatchObject({ added: 0, removed: 0 });
    expect(json.diff.unchanged).toHaveLength(1);
  });

  it("falls back to the title for a finding stored without an id", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        scanRow(1, { findings: [{ title: "Old finding", severity: "low" }] }),
        scanRow(2, { findings: [{ title: "Old finding", severity: "low" }] }),
      ],
    });

    const json = await (await GET(compareRequest("pub1", "pub2"))).json();

    expect(json.diff.summary).toMatchObject({ unchanged: 1, added: 0 });
  });
});

describe("GET /api/v3/compare?b= alone", () => {
  it("resolves a to the previous completed scan of the same URL", async () => {
    // 1: the scan being viewed. 2: the previous-scan lookup. 3: the diff.
    mockQuery
      .mockResolvedValueOnce({
        rows: [
          { id: 2, url: "https://example.com/", scanned_at: "2024-01-02" },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ id: 1, public_id: "pub1" }] })
      .mockResolvedValueOnce({ rows: [scanRow(1), scanRow(2)] });

    const res = await GET(compareRequest(undefined, "pub2"));

    expect(res.status).toBe(200);
    const [previousSql, previousParams] = mockQuery.mock.calls[1];
    expect(previousSql).toContain("status = 'completed'");
    expect(previousSql).toContain("user_id = $1");
    // Every stored spelling of the URL, for the same reason the regression
    // alert looks them all up.
    expect(previousParams[1]).toEqual([
      "https://example.com/",
      "https://example.com",
    ]);
    expect(previousParams[0]).toBe(42);
    // The diff ran against the scan it found.
    expect(mockQuery.mock.calls[2][1][0]).toBe("pub1");
  });

  it("answers 404 when there is no earlier finished scan to compare to", async () => {
    mockQuery
      .mockResolvedValueOnce({
        rows: [
          { id: 1, url: "https://example.com/", scanned_at: "2024-01-01" },
        ],
      })
      .mockResolvedValueOnce({ rows: [] });

    const res = await GET(compareRequest(undefined, "pub1"));

    expect(res.status).toBe(404);
  });

  it("answers 404 for a scan that is not the caller's without looking for a previous one", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await GET(compareRequest(undefined, "not-mine"));

    expect(res.status).toBe(404);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("still requires b", async () => {
    const res = await GET(compareRequest("pub1"));

    expect(res.status).toBe(400);
  });

  it("refuses an a that was sent empty rather than guessing one", async () => {
    const res = await GET(compareRequest("", "pub2"));

    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });
});

describe("GET /api/v3/compare?hosts=1", () => {
  const hostRow = (id: string, url: string, extra = {}) => ({
    id,
    url,
    findings_count: 1,
    scanned_at: "2024-01-01T00:00:00Z",
    source: "web",
    status: "completed",
    incomplete: false,
    ...extra,
  });

  it("does not offer a host with one completed scan and one failed scan", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        hostRow("a", "https://only-one-finished.test/", { status: "failed" }),
        hostRow("b", "https://only-one-finished.test/"),
        hostRow("c", "https://two-finished.test/"),
        hostRow("d", "https://two-finished.test/"),
      ],
    });

    const json = await (await GET(hostsRequest())).json();

    expect(json.hosts.map((h: { host: string }) => h.host)).toEqual([
      "two-finished.test",
    ]);
  });

  it("does not count a completed scan that skipped an area", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        hostRow("a", "https://partial.test/", { incomplete: true }),
        hostRow("b", "https://partial.test/"),
      ],
    });

    const json = await (await GET(hostsRequest())).json();

    expect(json.hosts).toEqual([]);
  });

  it("is scoped to the caller and requires a session", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    await GET(hostsRequest());
    expect(mockQuery.mock.calls[0][0]).toContain("user_id = $1");
    expect(mockQuery.mock.calls[0][1][0]).toBe(42);

    mockGetSession.mockResolvedValue(null);
    expect((await GET(hostsRequest())).status).toBe(401);
  });
});
