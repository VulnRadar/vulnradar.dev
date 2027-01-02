/**
 * Route-level tests for GET /api/v3/shared/[token].
 *
 * This is the fuller data endpoint behind the public /shared/[token] page:
 * it returns findings, notes, and the scanning user's badges. Same token
 * validation and hashed-lookup rules as app/api/badge/[token]/route.ts
 * apply here, so a not-found token must fail cleanly with no partial data.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { createHash } from "node:crypto";
import { invalidateSettingsCache } from "@/lib/config/runtime-config";
import {
  getDangerScore,
  getEngineConfidence,
} from "@/lib/scanner/safety-rating";
import { getSiteGrade } from "@/lib/scanner/site-grade";
import type { Vulnerability } from "@/lib/scanner/types";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const { GET } = await import("@/app/api/internal/shared/[token]/route");

function makeRequest() {
  return new NextRequest("http://localhost/api/v3/shared/token");
}

function callGet(token: string) {
  return GET(makeRequest(), { params: Promise.resolve({ token }) });
}

beforeEach(() => {
  mockQuery.mockReset();
  // getCachedSubdomainSnapshot() (lib/scanner/subdomain-cache.ts) reads its
  // cache-TTL setting via getSetting(), which caches the system_settings
  // table for 30s at module scope (lib/config/runtime-config.ts). That
  // module-level cache survives across `it()` blocks in this file, so
  // whichever test first reaches the Promise.all in the route would "warm"
  // it and silently change how many pool.query calls -- and in what order
  // -- every later test makes. Forcing a cold cache before each test keeps
  // that call sequence deterministic and independent of test order.
  invalidateSettingsCache();
});

describe("GET /api/v3/shared/[token]", () => {
  it("rejects an empty token with 400 before querying the database", async () => {
    const res = await callGet("");

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json).toEqual({ error: "Invalid share link" });
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a short, malformed token with 400", async () => {
    const res = await callGet("short-token");

    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a token one character short of 64", async () => {
    const res = await callGet("a".repeat(63));

    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a token one character over 64", async () => {
    const res = await callGet("a".repeat(65));

    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("looks up by the SHA-256 hash of the token, never the plaintext", async () => {
    const token = "b".repeat(64);
    // Miss on the per-scan share_token_hash lookup falls through to the
    // host_badges lookup -- mock both.
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await callGet(token);

    expect(mockQuery).toHaveBeenCalledTimes(2);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("share_token_hash = $1");
    const expectedHash = createHash("sha256").update(token).digest("hex");
    expect(params).toEqual([expectedHash]);
    expect(params[0]).not.toBe(token);
  });

  it("shows a staff sharer as staff, never as their exact role", async () => {
    mockQuery
      .mockResolvedValueOnce({
        rows: [
          {
            id: 9,
            url: "https://example.com",
            scanned_at: "2026-02-01T00:00:00.000Z",
            duration: 800,
            summary: {},
            findings: [],
            findings_count: 0,
            response_headers: null,
            notes: null,
            user_id: 1,
            scanned_by: "Owner",
            scanned_by_avatar: null,
            limited: false,
            scanned_by_role: "super_admin",
          },
        ],
      })
      .mockResolvedValue({ rows: [] });

    const res = await callGet("c".repeat(64));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.scannedByRole).toBe("staff");
    expect(JSON.stringify(json)).not.toContain("super_admin");
  });

  it("adds the owner's published note, and asks for nothing private", async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("finding_remediation"))
        return {
          rows: [{ finding_id: "f1", status: "wont_fix", note: "On purpose" }],
        };
      if (sql.includes("FROM scan_history sh"))
        return {
          rows: [
            {
              id: 9,
              url: "https://example.com",
              summary: {},
              findings: [{ id: "f1" }, { id: "f2" }],
              user_id: 1,
              limited: false,
              scanned_by: "Owner",
            },
          ],
        };
      return { rows: [] };
    });

    const json = await (await callGet("d".repeat(64))).json();

    expect(json.findings).toEqual([
      { id: "f1", ownerNote: { status: "wont_fix", note: "On purpose" } },
      { id: "f2" },
    ]);
    const [sql, params] = mockQuery.mock.calls.find(([q]) =>
      String(q).includes("finding_remediation"),
    )!;
    expect(sql).toContain("AND note_public");
    expect(sql).not.toMatch(/assignee|due_at/);
    expect(params).toEqual([1, "https://example.com"]);
  });

  it("excludes an expired share link in SQL, so it 404s the same as a revoked one", async () => {
    const token = "1".repeat(64);
    // The WHERE clause itself filters out an expired row -- simulated here
    // by the mock returning no rows, exactly like a revoked/never-existed
    // token would.
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // host_badges fallback miss

    const res = await callGet(token);
    const json = await res.json();

    expect(res.status).toBe(404);
    expect(json).toEqual({
      error: "Shared scan not found or link has been revoked",
    });
    const [sql] = mockQuery.mock.calls[0];
    expect(sql).toContain(
      "AND (sh.share_expires_at IS NULL OR sh.share_expires_at > NOW())",
    );
  });

  it("returns a clean 404 with no partial data when the token matches neither a share link nor a site badge", async () => {
    const token = "c".repeat(64);
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // host_badges fallback miss

    const res = await callGet(token);

    expect(res.status).toBe(404);
    const json = await res.json();
    expect(json).toEqual({
      error: "Shared scan not found or link has been revoked",
    });
    // The badges lookup must not fire once the scan itself was not found.
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it("falls back to the host_badges lookup when no per-scan share token matches", async () => {
    const token = "6".repeat(64);
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // share_token_hash miss
      .mockResolvedValueOnce({
        rows: [
          {
            id: 55,
            public_id: "5".repeat(32),
            url: "https://example.com",
            scanned_at: "2026-02-01T00:00:00.000Z",
            duration: 800,
            summary: {},
            findings: [],
            findings_count: 0,
            response_headers: null,
            notes: null,
            user_id: 42,
            scanned_by: "Alice",
            scanned_by_avatar: null,
            limited: false,
            scanned_by_role: "user",
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }) // badges
      .mockResolvedValueOnce({ rows: [] }) // getSetting()'s system_settings read
      .mockResolvedValueOnce({ rows: [] }) // tags
      .mockResolvedValueOnce({ rows: [] }); // subdomain_cache

    const res = await callGet(token);

    expect(res.status).toBe(200);
    const [hostBadgeSql, hostBadgeParams] = mockQuery.mock.calls[1];
    expect(hostBadgeSql).toContain("FROM host_badges hb");
    expect(hostBadgeSql).toContain("badge_token_hash = $1");
    expect(hostBadgeSql).toContain("sh.status = 'completed'");
    expect(hostBadgeSql).toContain(
      "(sh.user_id = hb.user_id OR (hb.scope = 'global' AND sh.target_type_source IS DISTINCT FROM 'user'",
    );
    const expectedHash = createHash("sha256").update(token).digest("hex");
    expect(hostBadgeParams).toEqual([expectedHash]);
    const json = await res.json();
    expect(json.publicId).toBe("5".repeat(32));
    expect(json).not.toHaveProperty("scanId");
  });

  // The body is public to whoever holds the link. A numeric scan id in it is the
  // sequential primary key, which walks the table; the opaque public id is the
  // one a client may hold.
  it("never carries the numeric primary key under any name", async () => {
    mockQuery
      .mockResolvedValueOnce({
        rows: [
          {
            id: 4242,
            public_id: "4".repeat(32),
            url: "https://example.com",
            scanned_at: "2026-01-15T00:00:00.000Z",
            duration: 1,
            summary: {},
            findings: [],
            findings_count: 0,
            response_headers: null,
            notes: null,
            user_id: 42,
            result_meta: {
              crawl: {
                pagesDiscovered: 1,
                pagesScanned: 1,
                pages: [
                  {
                    url: "https://example.com/a",
                    scanHistoryId: 4243,
                    findings: [],
                  },
                ],
              },
            },
            scanned_by: "Alice",
            scanned_by_avatar: null,
            limited: false,
            scanned_by_role: "user",
          },
        ],
      })
      .mockResolvedValue({ rows: [] });

    const json = await (await callGet("e".repeat(64))).json();

    expect(json.publicId).toBe("4".repeat(32));
    expect(Object.keys(json)).not.toContain("scanId");
    expect(Object.keys(json)).not.toContain("id");
    expect(JSON.stringify(json)).not.toMatch(/4242|4243/);
  });

  // sec-authz-1: the fallback used to follow the badge owner's newest scan of
  // the URL whatever it was, so a later private or logged-in scan was served
  // to anyone holding the badge link. Nobody chose to publish that scan; the
  // badge only ever stands for scans that could be published on their own.
  it("follows a badge only to a public scan that did not run behind a login, the owner's own included", async () => {
    mockQuery.mockResolvedValue({ rows: [] });

    await callGet("6".repeat(64));

    const [hostBadgeSql] = mockQuery.mock.calls[1];
    expect(hostBadgeSql).toContain(
      "sh.is_public = true AND sh.authenticated IS NOT TRUE",
    );
    // The predicate is not tucked inside the global branch any more.
    expect(hostBadgeSql).not.toContain(
      "(hb.scope = 'global' AND sh.is_public = true)",
    );
  });

  // bug-api-6: a failed or unfinished scan has no findings to show, and its
  // share link used to render that emptiness as a clean report.
  it("only resolves a share link to a completed scan", async () => {
    mockQuery.mockResolvedValue({ rows: [] });

    await callGet("6".repeat(64));

    const [shareSql] = mockQuery.mock.calls[0];
    expect(shareSql).toContain("share_token_hash = $1");
    expect(shareSql).toContain("sh.status = 'completed'");
  });

  // sec-authz-7 / bug-api-4: notes were already redacted on a stranger's scan
  // pulled in by a global badge, while the tags that person typed (client
  // names, ticket references) were published next to the findings.
  it("asks only for derived tags on a foreign scan, and for every tag on the owner's own", async () => {
    const baseRow = {
      id: 61,
      url: "https://example.com",
      scanned_at: "2026-03-01T00:00:00.000Z",
      duration: 700,
      summary: {},
      findings: [],
      findings_count: 0,
      response_headers: null,
      notes: null,
      authenticated: false,
      result_meta: {},
      scanned_by: "Someone",
      scanned_by_avatar: null,
      limited: false,
      scanned_by_role: "user",
    };
    const tagsCall = () =>
      mockQuery.mock.calls.find(([sql]) => String(sql).includes("scan_tags"));

    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{ ...baseRow, user_id: 99, badge_owner_id: 42 }],
      })
      .mockResolvedValue({ rows: [] });
    await callGet("7".repeat(64));
    const [foreignSql, foreignParams] = tagsCall()!;
    expect(foreignSql).toContain("($2::boolean OR source IN ('auto', 'ai'))");
    expect(foreignParams).toEqual([61, false]);

    mockQuery.mockReset();
    invalidateSettingsCache();
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{ ...baseRow, user_id: 42, badge_owner_id: 42 }],
      })
      .mockResolvedValue({ rows: [] });
    await callGet("7".repeat(64));
    expect(tagsCall()![1]).toEqual([61, true]);
  });

  it("redacts notes and identity for a scan resolved via a global-scope badge that belongs to someone else", async () => {
    const token = "7".repeat(64);
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // share_token_hash miss
      .mockResolvedValueOnce({
        rows: [
          {
            id: 61,
            url: "https://example.com",
            scanned_at: "2026-03-01T00:00:00.000Z",
            duration: 700,
            summary: {},
            findings: [{ severity: "high", title: "y" }],
            findings_count: 1,
            response_headers: null,
            notes: "internal note about our client",
            user_id: 99, // the scan belongs to user 99...
            authenticated: false,
            result_meta: {},
            scanned_by: "Stranger",
            scanned_by_avatar: "https://example.com/s.png",
            limited: false,
            scanned_by_role: "user",
            badge_owner_id: 42, // ...but the badge belongs to user 42
          },
        ],
      })
      // Platform-badges lookup must be skipped entirely for a foreign scan.
      .mockResolvedValueOnce({ rows: [] }) // getSetting()'s system_settings read
      .mockResolvedValueOnce({ rows: [] }) // tags
      .mockResolvedValueOnce({ rows: [] }); // subdomain_cache

    const res = await callGet(token);

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.notes).toBe("");
    expect(json.scannedBy).toBe("Community scan");
    expect(json.scannedByAvatar).toBeNull();
    expect(json.scannedByRole).toBe("user");
    expect(json.scannedByBadges).toEqual([]);
    // The findings themselves -- the actual point of the badge -- still show.
    expect(json.findings).toEqual([{ severity: "high", title: "y" }]);
    // 5 real queries (share_token_hash miss, host_badges hit, settings,
    // tags, subdomain_cache): the platform-badges query is skipped
    // entirely for a foreign scan, not just ignored -- there's no extra
    // pool.query call to account for it.
    expect(mockQuery).toHaveBeenCalledTimes(5);
  });

  it("counts a foreign scan's summary and danger score from its findings, not its owner's verdicts", async () => {
    const token = "6".repeat(64);
    const findings = [
      { id: "a", severity: "critical", title: "SQL Injection" },
      { id: "b", severity: "medium", title: "z" },
    ];
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // share_token_hash miss
      .mockResolvedValueOnce({
        rows: [
          {
            id: 63,
            url: "https://example.com",
            scanned_at: "2026-03-01T00:00:00.000Z",
            duration: 700,
            // The scan's owner marked both findings false positive, which
            // rewrote their own summary and score to zero.
            summary: {
              critical: 0,
              high: 0,
              medium: 0,
              low: 0,
              info: 0,
              total: 0,
            },
            findings,
            findings_count: 0,
            response_headers: null,
            notes: "",
            user_id: 99,
            authenticated: false,
            result_meta: { dangerScore: 0 },
            scanned_by: "Stranger",
            scanned_by_avatar: null,
            limited: false,
            scanned_by_role: "user",
            badge_owner_id: 42,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }) // getSetting()'s system_settings read
      .mockResolvedValueOnce({ rows: [] }) // tags
      .mockResolvedValueOnce({ rows: [] }); // subdomain_cache

    const json = await (await callGet(token)).json();

    expect(json.summary).toEqual({
      critical: 1,
      high: 0,
      medium: 1,
      low: 0,
      info: 0,
      total: 2,
    });
    expect(json.dangerScore).toBe(
      getDangerScore(findings as unknown as Vulnerability[]),
    );
    expect(json.dangerScore).toBeGreaterThan(0);
  });

  it("grades a foreign scan from its findings too, so the report matches the badge that links to it", async () => {
    const token = "7".repeat(64);
    const findings = [
      {
        id: "sql-injection-error-based--a",
        severity: "critical",
        title: "SQL Injection",
      },
      { id: "b", severity: "high", title: "y" },
    ] as unknown as Vulnerability[];
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // share_token_hash miss
      .mockResolvedValueOnce({
        rows: [
          {
            id: 65,
            url: "https://example.com",
            scanned_at: "2026-03-01T00:00:00.000Z",
            duration: 700,
            summary: { total: 0 },
            findings,
            findings_count: 0,
            response_headers: null,
            notes: "",
            user_id: 99,
            authenticated: false,
            // Their false-positive marks rewrote the stored grade and
            // confidence to a clean scan's.
            result_meta: {
              dangerScore: 0,
              siteGrade: "A+",
              gradeRules: { version: "1.0", broken: [], unchecked: [] },
              engineConfidence: 100,
              incomplete: ["dns"],
            },
            scanned_by: "Stranger",
            scanned_by_avatar: null,
            limited: false,
            scanned_by_role: "user",
            badge_owner_id: 42,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }) // getSetting()'s system_settings read
      .mockResolvedValueOnce({ rows: [] }) // tags
      .mockResolvedValueOnce({ rows: [] }); // subdomain_cache

    const json = await (await callGet(token)).json();

    // The SQL injection breaks a rule no other answer can outweigh, so the
    // unchecked DNS does not matter: F, never their A+.
    expect(json.siteGrade).toBe("F");
    expect(json.gradeRules.broken).not.toEqual([]);
    expect(json.engineConfidence).toBe(getEngineConfidence(findings, true));
    expect(json.engineConfidence).not.toBe(100);
  });

  it("sends no letter for a scan that was not graded", async () => {
    const gradeRules = { version: "1.0", broken: [], unchecked: ["F2"] };
    mockQuery
      .mockResolvedValueOnce({
        rows: [
          {
            id: 66,
            url: "https://example.com",
            scanned_at: "2026-03-01T00:00:00.000Z",
            duration: 700,
            summary: { total: 0 },
            findings: [],
            findings_count: 0,
            response_headers: null,
            notes: "",
            user_id: 42,
            authenticated: false,
            result_meta: { siteGrade: null, gradeRules },
            scanned_by: "Alice",
            scanned_by_avatar: null,
            limited: false,
            scanned_by_role: "user",
          },
        ],
      })
      .mockResolvedValue({ rows: [] });

    const json = await (await callGet("4".repeat(64))).json();

    expect(json).not.toHaveProperty("siteGrade");
    expect(json.gradeRules).toEqual(gradeRules);
  });

  it("keeps the owner's own summary and danger score on their own badge", async () => {
    const token = "5".repeat(64);
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // share_token_hash miss
      .mockResolvedValueOnce({
        rows: [
          {
            id: 64,
            url: "https://example.com",
            scanned_at: "2026-03-01T00:00:00.000Z",
            duration: 700,
            summary: {
              critical: 0,
              high: 0,
              medium: 0,
              low: 0,
              info: 0,
              total: 0,
            },
            findings: [{ id: "a", severity: "high", title: "y" }],
            findings_count: 0,
            response_headers: null,
            notes: "",
            user_id: 42,
            authenticated: false,
            result_meta: { dangerScore: 0 },
            scanned_by: "Alice",
            scanned_by_avatar: null,
            limited: false,
            scanned_by_role: "user",
            badge_owner_id: 42,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }) // badges
      .mockResolvedValueOnce({ rows: [] }) // getSetting()'s system_settings read
      .mockResolvedValueOnce({ rows: [] }) // tags
      .mockResolvedValueOnce({ rows: [] }); // subdomain_cache

    const json = await (await callGet(token)).json();

    expect(json.summary.total).toBe(0);
    expect(json.dangerScore).toBe(0);
  });

  it("does not redact when the resolved scan belongs to the badge owner themselves", async () => {
    const token = "8".repeat(64);
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // share_token_hash miss
      .mockResolvedValueOnce({
        rows: [
          {
            id: 62,
            url: "https://example.com",
            scanned_at: "2026-03-01T00:00:00.000Z",
            duration: 700,
            summary: {},
            findings: [],
            findings_count: 0,
            response_headers: null,
            notes: "my own note",
            user_id: 42,
            authenticated: false,
            result_meta: {},
            scanned_by: "Alice",
            scanned_by_avatar: null,
            limited: false,
            scanned_by_role: "user",
            badge_owner_id: 42, // same as user_id -- not a foreign scan
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }) // badges
      .mockResolvedValueOnce({ rows: [] }) // getSetting()'s system_settings read
      .mockResolvedValueOnce({ rows: [] }) // tags
      .mockResolvedValueOnce({ rows: [] }); // subdomain_cache

    const res = await callGet(token);

    const json = await res.json();
    expect(json.notes).toBe("my own note");
    expect(json.scannedBy).toBe("Alice");
  });

  it("returns the full shared scan payload, including badges and tags", async () => {
    const token = "d".repeat(64);
    mockQuery
      .mockResolvedValueOnce({
        rows: [
          {
            id: 99,
            public_id: "9".repeat(32),
            url: "https://example.com",
            scanned_at: "2026-01-15T00:00:00.000Z",
            duration: 1200,
            summary: { total: 1 },
            findings: [{ severity: "low", title: "x" }],
            findings_count: 1,
            response_headers: { "x-frame-options": "DENY" },
            notes: "looks fine",
            user_id: 42,
            authenticated: true,
            result_meta: { checksRun: 42, dangerScore: 7 },
            scanned_by: "Alice",
            scanned_by_avatar: "https://example.com/a.png",
            limited: false,
            scanned_by_role: "admin",
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: 1,
            name: "verified",
            display_name: "Verified",
            icon: "check",
            color: "#22c55e",
            priority: 10,
          },
        ],
      })
      // Cold-cache system_settings read inside getCachedSubdomainSnapshot's
      // getSetting("SUBDOMAIN_CACHE_TTL_HOURS") call -- no override row, so
      // it falls back to the registry default.
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          { tag: "XSS Risk", source: "auto" },
          { tag: "client-corp", source: "user" },
        ],
      })
      // No subdomain_cache row for this host.
      .mockResolvedValueOnce({ rows: [] });

    const res = await callGet(token);

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({
      publicId: "9".repeat(32),
      url: "https://example.com",
      scannedAt: "2026-01-15T00:00:00.000Z",
      duration: 1200,
      summary: { total: 1 },
      findings: [{ severity: "low", title: "x" }],
      responseHeaders: { "x-frame-options": "DENY" },
      notes: "looks fine",
      authenticated: true,
      scannedBy: "Alice",
      scannedByAvatar: "https://example.com/a.png",
      // publicRole: an admin sharer is "staff" publicly.
      scannedByRole: "staff",
      scannedByBadges: [
        {
          id: 1,
          name: "verified",
          display_name: "Verified",
          icon: "check",
          color: "#22c55e",
          priority: 10,
        },
      ],
      subdomainCache: null,
      tags: [
        { tag: "XSS Risk", source: "auto" },
        { tag: "client-corp", source: "user" },
      ],
      checksRun: 42,
      dangerScore: 7,
    });

    // 5 calls: scan lookup, badges, the getSetting() system_settings read
    // inside getCachedSubdomainSnapshot, tags, then the subdomain_cache
    // lookup itself (that last query only fires once getSetting's own
    // await chain resolves, so it lands after the tags call, not before).
    // The sixth is the notes the owner published.
    expect(mockQuery).toHaveBeenCalledTimes(6);
    expect(mockQuery.mock.calls[5][0]).toContain("AND note_public");
    const [badgeSql, badgeParams] = mockQuery.mock.calls[1];
    expect(badgeSql).toContain("WHERE ub.user_id = $1");
    expect(badgeParams).toEqual([42]);
    const [settingsSql] = mockQuery.mock.calls[2];
    expect(settingsSql).toContain("FROM system_settings");
    const [tagsSql, tagsParams] = mockQuery.mock.calls[3];
    expect(tagsSql).toContain("FROM scan_tags WHERE scan_id = $1");
    expect(tagsParams).toEqual([99, true]);
    const [cacheSql, cacheParams] = mockQuery.mock.calls[4];
    expect(cacheSql).toContain("FROM subdomain_cache");
    expect(cacheParams[0]).toBe("example.com");
  });

  it("includes a cached subdomain snapshot when one exists for the scan's host", async () => {
    const token = "d1".padEnd(64, "0");
    mockQuery
      .mockResolvedValueOnce({
        rows: [
          {
            id: 21,
            url: "https://shop.example.com",
            scanned_at: "2026-01-15T00:00:00.000Z",
            duration: 900,
            summary: {},
            findings: [],
            findings_count: 0,
            response_headers: null,
            notes: null,
            user_id: 5,
            scanned_by: "Bob",
            scanned_by_avatar: null,
            limited: false,
            scanned_by_role: "user",
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }) // badges
      .mockResolvedValueOnce({ rows: [] }) // getSetting()'s system_settings read
      .mockResolvedValueOnce({ rows: [] }) // tags
      .mockResolvedValueOnce({
        rows: [
          {
            subdomains: [
              {
                subdomain: "api.example.com",
                url: "https://api.example.com",
                reachable: true,
                statusCode: 200,
                sources: ["crt.sh"],
              },
              {
                subdomain: "old.example.com",
                url: "https://old.example.com",
                reachable: false,
                sources: ["crt.sh"],
              },
            ],
            cached_at: "2026-08-08T00:00:00.000Z",
            expires_at: "2026-08-08T04:00:00.000Z",
          },
        ],
      });

    const res = await callGet(token);

    expect(res.status).toBe(200);
    const json = await res.json();
    // The cache row is keyed off the scan's root domain, not the exact
    // scanned subdomain. It's the last of the 5 calls: it only fires once
    // getSetting()'s own await chain resolves, after badges/settings/tags.
    const [, cacheParams] = mockQuery.mock.calls[4];
    expect(cacheParams[0]).toBe("example.com");
    expect(json.subdomainCache).toEqual({
      domain: "example.com",
      total: 2,
      reachable: 1,
      cached: true,
      cachedAt: "2026-08-08T00:00:00.000Z",
      expiresAt: "2026-08-08T04:00:00.000Z",
      subdomains: [
        {
          subdomain: "api.example.com",
          url: "https://api.example.com",
          reachable: true,
          statusCode: 200,
          sources: ["crt.sh"],
        },
        {
          subdomain: "old.example.com",
          url: "https://old.example.com",
          reachable: false,
          sources: ["crt.sh"],
        },
      ],
    });
  });

  it("falls back to defaults for missing optional fields", async () => {
    const token = "e".repeat(64);
    mockQuery
      .mockResolvedValueOnce({
        rows: [
          {
            id: 3,
            url: "https://example.com",
            scanned_at: "2026-01-15T00:00:00.000Z",
            duration: 500,
            summary: {},
            findings: null,
            findings_count: 0,
            response_headers: null,
            notes: null,
            user_id: 7,
            scanned_by: null,
            scanned_by_avatar: null,
            limited: false,
            scanned_by_role: null,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }) // badges
      .mockResolvedValueOnce({ rows: [] }) // getSetting()'s system_settings read
      .mockResolvedValueOnce({ rows: [] }) // tags
      .mockResolvedValueOnce({ rows: [] }); // subdomain_cache -- no row

    const res = await callGet(token);

    const json = await res.json();
    expect(json.findings).toEqual([]);
    expect(json.responseHeaders).toBeUndefined();
    expect(json.notes).toBe("");
    expect(json.scannedBy).toBe("Anonymous");
    expect(json.scannedByAvatar).toBeNull();
    expect(json.scannedByRole).toBe("user");
    expect(json.scannedByBadges).toEqual([]);
    expect(json.subdomainCache).toBeNull();
    expect(json.authenticated).toBe(false);
    expect(json.tags).toEqual([]);
  });

  it("publishes result_meta by name, dropping the keys the report does not render", async () => {
    // The response used to be `...meta`, which is not an allowlist: whatever
    // result_meta happened to carry reached anyone holding the link.
    const token = "a1".padEnd(64, "0");
    mockQuery
      .mockResolvedValueOnce({
        rows: [
          {
            id: 120,
            url: "https://example.com/login",
            scanned_at: "2026-04-01T00:00:00.000Z",
            duration: 400,
            summary: {},
            findings: [],
            findings_count: 0,
            response_headers: null,
            notes: null,
            user_id: 8,
            authenticated: false,
            result_meta: {
              checksRun: 310,
              dangerScore: 4,
              sslGrade: "A",
              // Not part of the report: an operator signal, the login
              // outcome of an authenticated run, and a live-progress
              // leftover.
              checksErrored: 2,
              authReport: { status: "lost", method: "form", reason: "why" },
              partialFindings: [{ severity: "high", title: "mid-scan" }],
            },
            scanned_by: "Alice",
            scanned_by_avatar: null,
            limited: false,
            scanned_by_role: "user",
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }) // badges
      .mockResolvedValueOnce({ rows: [] }) // getSetting()'s system_settings read
      .mockResolvedValueOnce({ rows: [] }) // tags
      .mockResolvedValueOnce({ rows: [] }); // subdomain_cache

    const res = await callGet(token);
    const json = await res.json();

    expect(json.checksRun).toBe(310);
    expect(json.dangerScore).toBe(4);
    expect(json.sslGrade).toBe("A");
    expect(json).not.toHaveProperty("checksErrored");
    expect(json).not.toHaveProperty("authReport");
    expect(json).not.toHaveProperty("partialFindings");
  });

  // A shared report of an API used to show the better grade with its CSP and
  // framing findings gone and nothing saying why.
  it("publishes the target type and the set-aside list, projected as v4 sends them", async () => {
    const token = "a2".padEnd(64, "0");
    const csp = {
      id: "csp-missing--abc",
      title: "Missing Content-Security-Policy",
      severity: "medium",
      description: "long text",
      evidence: "no header",
    };
    mockQuery
      .mockResolvedValueOnce({
        rows: [
          {
            id: 121,
            url: "https://api.example.com/",
            scanned_at: "2026-04-01T00:00:00.000Z",
            duration: 400,
            summary: {},
            findings: [],
            findings_count: 0,
            response_headers: null,
            notes: null,
            user_id: 8,
            authenticated: false,
            result_meta: {
              target: {
                type: "rest-api",
                confidence: 95,
                evidenceClass: "observed",
                label: "high",
                source: "detected",
                evidence: [{ signal: "JSON", detail: "application/json" }],
                runnerUp: { type: "website", confidence: 40 },
                note: "engine context",
              },
              notApplicable: [
                { finding: csp, reason: "This response is JSON" },
              ],
              apiQuality: { version: 1, grade: null, score: null, items: [] },
            },
            scanned_by: "Alice",
            scanned_by_avatar: null,
            limited: false,
            scanned_by_role: "user",
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }) // badges
      .mockResolvedValueOnce({ rows: [] }) // getSetting()'s system_settings read
      .mockResolvedValueOnce({ rows: [] }) // tags
      .mockResolvedValueOnce({ rows: [] }); // subdomain_cache

    const json = await (await callGet(token)).json();

    expect(json.target).toEqual({
      type: "rest-api",
      confidence: 95,
      label: "high",
      source: "detected",
      evidence: [{ signal: "JSON", detail: "application/json" }],
    });
    expect(json.notApplicable).toEqual([
      {
        id: "csp-missing--abc",
        title: "Missing Content-Security-Policy",
        reason: "This response is JSON",
      },
    ]);
    expect(json.apiQuality).toEqual({
      version: 1,
      grade: null,
      score: null,
      items: [],
    });
  });

  it("strips the internal per-page scan ids out of a shared crawl result", async () => {
    // crawl.pages[].scanHistoryId is the primary key of the owner's other
    // scan_history rows. components/scanner/crawl-pages-info.tsx never reads
    // it; it only ever reached the response because the object was spread.
    const token = "a2".padEnd(64, "0");
    mockQuery
      .mockResolvedValueOnce({
        rows: [
          {
            id: 130,
            url: "https://example.com",
            scanned_at: "2026-04-02T00:00:00.000Z",
            duration: 9000,
            summary: {},
            findings: [],
            findings_count: 0,
            response_headers: null,
            notes: null,
            user_id: 8,
            authenticated: false,
            result_meta: {
              crawl: {
                pagesDiscovered: 2,
                pagesScanned: 2,
                pagesSkipped: 0,
                pages: [
                  {
                    url: "https://example.com/",
                    scanHistoryId: 4411,
                    findings: [],
                    findings_count: 0,
                    summary: { total: 0 },
                    duration: 500,
                  },
                  {
                    url: "https://example.com/about",
                    scanHistoryId: 4412,
                    findings: [{ severity: "low", title: "z" }],
                    findings_count: 1,
                    summary: { total: 1 },
                    duration: 600,
                  },
                ],
              },
            },
            scanned_by: "Alice",
            scanned_by_avatar: null,
            limited: false,
            scanned_by_role: "user",
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }) // badges
      .mockResolvedValueOnce({ rows: [] }) // getSetting()'s system_settings read
      .mockResolvedValueOnce({ rows: [] }) // tags
      .mockResolvedValueOnce({ rows: [] }); // subdomain_cache

    const res = await callGet(token);
    const json = await res.json();

    expect(json.crawl.pagesDiscovered).toBe(2);
    expect(json.crawl.pages).toHaveLength(2);
    for (const page of json.crawl.pages) {
      expect(page).not.toHaveProperty("scanHistoryId");
    }
    // The fields the panel actually renders survive intact.
    expect(json.crawl.pages[1]).toEqual({
      url: "https://example.com/about",
      findings: [{ severity: "low", title: "z" }],
      findings_count: 1,
      summary: { total: 1 },
      duration: 600,
    });
  });

  it("publishes the pages a shared crawl could not read, and nothing else about them", async () => {
    // The crawl panel lists these as "not read". Rebuilt by name like the
    // pages beside them, so a field added to the record later is not
    // published by default.
    const token = "a2b".padEnd(64, "0");
    mockQuery
      .mockResolvedValueOnce({
        rows: [
          {
            id: 131,
            url: "https://example.com",
            scanned_at: "2026-04-02T00:00:00.000Z",
            duration: 9000,
            summary: {},
            findings: [],
            findings_count: 0,
            response_headers: null,
            notes: null,
            user_id: 8,
            authenticated: false,
            result_meta: {
              crawl: {
                pagesDiscovered: 3,
                pagesScanned: 1,
                pagesSkipped: 1,
                pagesUnreachable: [
                  {
                    url: "https://example.com/gone",
                    reason: "Could not connect",
                    internal: "not for the public",
                  },
                ],
                pages: [
                  {
                    url: "https://example.com/",
                    findings: [],
                    findings_count: 0,
                    summary: { total: 0 },
                    duration: 500,
                  },
                ],
              },
            },
            scanned_by: "Alice",
            scanned_by_avatar: null,
            limited: false,
            scanned_by_role: "user",
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }) // badges
      .mockResolvedValueOnce({ rows: [] }) // getSetting()'s system_settings read
      .mockResolvedValueOnce({ rows: [] }) // tags
      .mockResolvedValueOnce({ rows: [] }); // subdomain_cache

    const res = await callGet(token);
    const json = await res.json();

    expect(json.crawl.pagesUnreachable).toEqual([
      { url: "https://example.com/gone", reason: "Could not connect" },
    ]);
    expect(json.crawl.pagesSkipped).toBe(1);
  });

  it("leaves pagesUnreachable out of a shared crawl saved before the field existed", async () => {
    const token = "a2c".padEnd(64, "0");
    mockQuery
      .mockResolvedValueOnce({
        rows: [
          {
            id: 132,
            url: "https://example.com",
            scanned_at: "2026-04-02T00:00:00.000Z",
            duration: 9000,
            summary: {},
            findings: [],
            findings_count: 0,
            response_headers: null,
            notes: null,
            user_id: 8,
            authenticated: false,
            result_meta: {
              crawl: {
                pagesDiscovered: 1,
                pagesScanned: 1,
                pagesSkipped: 0,
                pages: [],
              },
            },
            scanned_by: "Alice",
            scanned_by_avatar: null,
            limited: false,
            scanned_by_role: "user",
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }) // badges
      .mockResolvedValueOnce({ rows: [] }) // getSetting()'s system_settings read
      .mockResolvedValueOnce({ rows: [] }) // tags
      .mockResolvedValueOnce({ rows: [] }); // subdomain_cache

    const res = await callGet(token);
    const json = await res.json();

    expect(json.crawl).not.toHaveProperty("pagesUnreachable");
  });

  it("keeps the redirect warning on the owner's own share link", async () => {
    // scan-result-detail.tsx renders this banner, and the owner saw it on
    // their own report before choosing to share the scan.
    const token = "a3".padEnd(64, "0");
    mockQuery
      .mockResolvedValueOnce({
        rows: [
          {
            id: 140,
            url: "https://app.example.com/login",
            scanned_at: "2026-04-03T00:00:00.000Z",
            duration: 400,
            summary: {},
            findings: [],
            findings_count: 0,
            response_headers: null,
            notes: null,
            user_id: 8,
            authenticated: false,
            result_meta: {
              redirect: {
                requestedUrl: "https://app.example.com/invite?token=SECRET",
                finalUrl: "https://app.example.com/login",
                kind: "login",
                reason: "redirected to a login page",
              },
            },
            scanned_by: "Alice",
            scanned_by_avatar: null,
            limited: false,
            scanned_by_role: "user",
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }) // badges
      .mockResolvedValueOnce({ rows: [] }) // getSetting()'s system_settings read
      .mockResolvedValueOnce({ rows: [] }) // tags
      .mockResolvedValueOnce({ rows: [] }); // subdomain_cache

    const res = await callGet(token);
    const json = await res.json();

    expect(json.redirect.requestedUrl).toBe(
      "https://app.example.com/invite?token=SECRET",
    );
  });

  it("drops the redirect warning for a foreign scan pulled in by a global badge", async () => {
    // scan_history.url is rewritten to the redirect target, so
    // redirect.requestedUrl is the only surviving copy of what that other
    // user typed -- an invite or password-reset link with its token still
    // attached. They never consented to a stranger's badge republishing it.
    const token = "a4".padEnd(64, "0");
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // share_token_hash miss
      .mockResolvedValueOnce({
        rows: [
          {
            id: 150,
            url: "https://app.example.com/login",
            scanned_at: "2026-04-04T00:00:00.000Z",
            duration: 400,
            summary: {},
            findings: [{ severity: "high", title: "y" }],
            findings_count: 1,
            response_headers: null,
            notes: "internal",
            user_id: 99, // the scan belongs to user 99...
            authenticated: false,
            result_meta: {
              checksRun: 310,
              redirect: {
                requestedUrl: "https://app.example.com/invite?token=SECRET",
                finalUrl: "https://app.example.com/login",
                kind: "login",
                reason: "redirected to a login page",
              },
            },
            scanned_by: "Stranger",
            scanned_by_avatar: null,
            limited: false,
            scanned_by_role: "user",
            badge_owner_id: 42, // ...but the badge belongs to user 42
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }) // getSetting()'s system_settings read
      .mockResolvedValueOnce({ rows: [] }) // tags
      .mockResolvedValueOnce({ rows: [] }); // subdomain_cache

    const res = await callGet(token);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).not.toHaveProperty("redirect");
    expect(JSON.stringify(json)).not.toContain("SECRET");
    // The findings, which are the whole point of the badge, still show.
    expect(json.checksRun).toBe(310);
    expect(json.findings).toEqual([{ severity: "high", title: "y" }]);
  });

  it("returns a 500 through withErrorHandling when the database query throws", async () => {
    const token = "f".repeat(64);
    mockQuery.mockRejectedValueOnce(new Error("db down"));

    const res = await callGet(token);

    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json).toMatchObject({
      error: "An unexpected error occurred",
      status: 500,
    });
  });
});
