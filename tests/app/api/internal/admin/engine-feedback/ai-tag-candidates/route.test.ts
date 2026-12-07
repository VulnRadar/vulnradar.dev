/**
 * Route-level tests for /api/v3/admin/engine-feedback/ai-tag-candidates:
 * GET aggregates scan_tags rows with source = 'ai' into candidates an
 * admin can promote; POST ("Promote") inserts a permanent row into
 * promoted_auto_tag_rules.
 *
 * Auth mocking mirrors tests/app/api/v3/admin/engine-feedback/tags/route.test.ts.
 * @/lib/tags/auto-tags is NOT mocked -- invalidatePromotedRulesCache is a
 * pure in-memory reset with no I/O, so the real implementation runs.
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

// Promoting a tag rewrites what the scanner labels every future scan with,
// so the route audit-logs it. logAction is mocked rather than left to write
// through the pool fake, which would otherwise consume a slot in the
// call-sequence assertions below.
const mockLogAction = vi.fn();
vi.mock("@/lib/auth/authorization", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/auth/authorization")>();
  return {
    ...actual,
    logAction: (...args: unknown[]) => mockLogAction(...args),
  };
});

vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: vi.fn(async () => "127.0.0.1"),
}));

const { GET, POST } =
  await import("@/app/api/internal/admin/engine-feedback/ai-tag-candidates/route");

function withAdmin(userId = 7, role = "admin") {
  mockGetSession.mockResolvedValue({ userId });
  // totp_enabled: true so requireAdmin's 2FA-enforcement check
  // (lib/auth/authorization.ts) short-circuits before ever calling
  // getSetting("ENFORCE_STAFF_2FA") -- this file doesn't mock
  // @/lib/config/runtime-config, so an unmocked call would hit the real
  // resolver against this same mocked pool, consuming a query slot this
  // suite's call-count/sequence assertions don't expect.
  mockQuery.mockResolvedValueOnce({
    rows: [{ id: userId, role, totp_enabled: true }],
  });
}

function postRequest(body: unknown): NextRequest {
  return new NextRequest(
    "http://localhost/api/v3/admin/engine-feedback/ai-tag-candidates",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );
}

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSession.mockReset();
  mockLogAction.mockReset();
});

describe("GET /api/v3/admin/engine-feedback/ai-tag-candidates", () => {
  it("requires a session", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await GET();
    expect(res.status).toBe(403);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a caller below admin", async () => {
    mockGetSession.mockResolvedValue({ userId: 3 });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 3, role: "support" }] });
    const res = await GET();
    expect(res.status).toBe(403);
  });

  it("only surfaces a tag once it clears the minimum distinct-scan floor (enforced by the SQL HAVING clause)", async () => {
    withAdmin();
    // The route's own SQL filters via HAVING COUNT(DISTINCT scan_id) >= $1
    // -- this test just verifies the query shape asks for that, since the
    // mock can't itself execute a HAVING clause.
    mockQuery.mockResolvedValueOnce({ rows: [] }); // counts query
    await GET();

    const [sql, params] = mockQuery.mock.calls[1];
    expect(sql).toContain("st.source = 'ai'");
    expect(sql).toContain("HAVING COUNT(DISTINCT st.scan_id) >= $1");
    expect(params[0]).toBeGreaterThanOrEqual(1);
  });

  it("returns scanCount/userCount, examples, and a frequency-based suggestion per candidate", async () => {
    withAdmin();
    mockQuery.mockResolvedValueOnce({
      rows: [{ tag: "DNS Email Hygiene Gaps", scan_count: 5, user_count: 3 }],
    }); // counts query
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          tag: "DNS Email Hygiene Gaps",
          scan_id: 101,
          url: "https://a.example.com",
          scanned_at: "2026-01-01",
        },
        {
          tag: "DNS Email Hygiene Gaps",
          scan_id: 102,
          url: "https://b.example.com",
          scanned_at: "2026-01-02",
        },
      ],
    }); // examples query
    mockQuery.mockResolvedValueOnce({
      rows: [
        { tag: "DNS Email Hygiene Gaps", facet: "cwe", val: "CWE-350" },
        { tag: "DNS Email Hygiene Gaps", facet: "category", val: "dns" },
        { tag: "DNS Email Hygiene Gaps", facet: "category", val: "email" },
        { tag: "DNS Email Hygiene Gaps", facet: "severity", val: "high" },
      ],
    }); // finding-counts query

    const res = await GET();
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.minCandidateScans).toBeGreaterThanOrEqual(1);
    // The panel needs the cap to say when the list was cut short.
    expect(json.maxCandidates).toBe(25);
    expect(json.candidates).toHaveLength(1);
    const candidate = json.candidates[0];
    expect(candidate.tag).toBe("DNS Email Hygiene Gaps");
    expect(candidate.scanCount).toBe(5);
    expect(candidate.userCount).toBe(3);
    expect(candidate.examples).toEqual([
      { scanId: 101, url: "https://a.example.com", scannedAt: "2026-01-01" },
      { scanId: 102, url: "https://b.example.com", scannedAt: "2026-01-02" },
    ]);
    expect(candidate.suggested).toEqual({
      cwes: ["CWE-350"],
      categories: ["dns", "email"],
      minSeverity: "high",
    });
  });

  it("runs the same three queries for a long candidate list as for a short one", async () => {
    withAdmin();
    mockQuery.mockResolvedValueOnce({
      rows: Array.from({ length: 25 }, (_, i) => ({
        tag: `Tag ${i}`,
        scan_count: 40 - i,
        user_count: 2,
      })),
    });
    mockQuery.mockResolvedValue({ rows: [] });

    const res = await GET();

    expect(res.status).toBe(200);
    // One for the session's role check, then candidates, examples, counts.
    expect(mockQuery).toHaveBeenCalledTimes(4);
  });

  it("returns a graceful 500 when the aggregation query fails", async () => {
    withAdmin();
    mockQuery.mockRejectedValueOnce(new Error("db exploded"));
    const res = await GET();
    expect(res.status).toBe(500);
  });
});

describe("POST /api/v3/admin/engine-feedback/ai-tag-candidates (promote)", () => {
  it("requires a session", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await POST(postRequest({ tag: "Some Tag" }));
    expect(res.status).toBe(403);
  });

  it("rejects a missing or empty tag", async () => {
    withAdmin();
    const res = await POST(
      postRequest({ tag: "", cwes: ["CWE-79"], minSeverity: "high" }),
    );
    expect(res.status).toBe(400);
  });

  it("rejects a promotion with neither cwes nor categories", async () => {
    withAdmin();
    const res = await POST(
      postRequest({
        tag: "Some Tag",
        cwes: [],
        categories: [],
        minSeverity: "high",
      }),
    );
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/CWE or category/i);
  });

  it("rejects an invalid minSeverity", async () => {
    withAdmin();
    const res = await POST(
      postRequest({
        tag: "Some Tag",
        cwes: ["CWE-79"],
        minSeverity: "extreme",
      }),
    );
    expect(res.status).toBe(400);
  });

  it("filters out a malformed CWE id and an unknown category before saving", async () => {
    withAdmin();
    mockQuery.mockResolvedValueOnce({ rows: [] }); // INSERT

    await POST(
      postRequest({
        tag: "Some Tag",
        cwes: ["CWE-79", "not-a-cwe", "DROP TABLE users;"],
        categories: ["dns", "not-a-real-category"],
        minSeverity: "medium",
      }),
    );

    const insertCall = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO promoted_auto_tag_rules"),
    );
    expect(insertCall).toBeDefined();
    const [, params] = insertCall!;
    expect(JSON.parse(params[1])).toEqual(["CWE-79"]);
    expect(JSON.parse(params[2])).toEqual(["dns"]);
  });

  // findingQualifies ANDs the two lists under requireBoth, and an absent list
  // never matches, so these rules would save cleanly and never tag anything.
  it.each([
    ["only CWEs", { cwes: ["CWE-79"] }],
    ["only categories", { categories: ["dns"] }],
    // The check has to run on what survives filtering, not on what was sent.
    ["CWEs that are all invalid", { cwes: ["nope"], categories: ["dns"] }],
  ])("400s requireBoth with %s", async (_name, signal) => {
    withAdmin();

    const res = await POST(
      postRequest({
        tag: "Half A Rule",
        requireBoth: true,
        minSeverity: "high",
        ...signal,
      }),
    );

    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/at least one of each/i);
    expect(
      mockQuery.mock.calls.some(([sql]) =>
        String(sql).includes("INSERT INTO promoted_auto_tag_rules"),
      ),
    ).toBe(false);
  });

  it("still saves a requireBoth rule that has one of each", async () => {
    withAdmin();
    mockQuery.mockResolvedValueOnce({ rows: [] }); // INSERT

    const res = await POST(
      postRequest({
        tag: "Whole Rule",
        cwes: ["CWE-79"],
        categories: ["dns"],
        requireBoth: true,
        minSeverity: "high",
      }),
    );

    expect(res.status).toBe(200);
  });

  it("saves a valid promotion with source_ai_tag and created_by set, and upserts on a repeat promotion", async () => {
    withAdmin(9);
    mockQuery.mockResolvedValueOnce({ rows: [] }); // INSERT

    const res = await POST(
      postRequest({
        tag: "DNS Email Hygiene Gaps",
        cwes: ["CWE-350"],
        categories: ["dns"],
        requireBoth: false,
        minSeverity: "high",
        minCount: 2,
      }),
    );

    expect(res.status).toBe(200);
    const insertCall = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO promoted_auto_tag_rules"),
    );
    const [sql, params] = insertCall!;
    expect(sql).toContain("ON CONFLICT (tag) DO UPDATE");
    expect(params).toEqual([
      "DNS Email Hygiene Gaps",
      JSON.stringify(["CWE-350"]),
      JSON.stringify(["dns"]),
      false,
      "high",
      2,
      "DNS Email Hygiene Gaps",
      9,
    ]);
  });

  it("defaults minCount to 1 when omitted or invalid", async () => {
    withAdmin();
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await POST(
      postRequest({
        tag: "Some Tag",
        cwes: ["CWE-79"],
        minSeverity: "medium",
        minCount: -5,
      }),
    );

    const insertCall = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO promoted_auto_tag_rules"),
    );
    const [, params] = insertCall!;
    expect(params[5]).toBe(1);
  });

  it("returns a graceful 500 when the INSERT fails", async () => {
    withAdmin();
    mockQuery.mockRejectedValueOnce(new Error("unique violation"));
    const res = await POST(
      postRequest({ tag: "Some Tag", cwes: ["CWE-79"], minSeverity: "high" }),
    );
    expect(res.status).toBe(500);
  });

  it("audit-logs the promotion, naming the promoter and the rule", async () => {
    withAdmin(9);
    mockQuery.mockResolvedValueOnce({ rows: [] }); // INSERT

    await POST(
      postRequest({
        tag: "DNS Email Hygiene Gaps",
        cwes: ["CWE-350"],
        categories: ["dns"],
        minSeverity: "high",
        minCount: 2,
      }),
    );

    expect(mockLogAction).toHaveBeenCalledTimes(1);
    const [adminId, targetUserId, action, details, ip] =
      mockLogAction.mock.calls[0];
    expect(adminId).toBe(9);
    // Site-wide: this rule applies to everyone's scans, not one account's.
    expect(targetUserId).toBeNull();
    expect(action).toBe("promote_ai_tag");
    expect(details).toContain("DNS Email Hygiene Gaps");
    expect(details).toContain("CWE-350");
    expect(details).toContain("high");
    expect(ip).toBe("127.0.0.1");
  });

  it("still reports success when the audit write fails, since the rule is already saved", async () => {
    withAdmin();
    mockQuery.mockResolvedValueOnce({ rows: [] }); // INSERT
    mockLogAction.mockRejectedValueOnce(new Error("audit table missing"));

    const res = await POST(
      postRequest({ tag: "Some Tag", cwes: ["CWE-79"], minSeverity: "high" }),
    );
    expect(res.status).toBe(200);
  });

  it("rejects an unparseable request body", async () => {
    withAdmin();
    const req = new NextRequest(
      "http://localhost/api/v3/admin/engine-feedback/ai-tag-candidates",
      { method: "POST", body: "{not json" },
    );
    const res = await POST(req);
    expect(res.status).toBe(400);
  });
});
