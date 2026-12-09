/**
 * GET /api/internal/admin/audit-log: the filtered list, and the role gate.
 * The parser and the SQL shapes have their own tests
 * (tests/lib/admin/audit-query.test.ts, tests/lib/audit/query.test.ts); what
 * rows a filter selects is proved against Postgres in
 * tests/integration/audit-read.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({ getSession: () => mockGetSession() }));

vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: vi.fn(async (key: string) =>
    key === "ENFORCE_STAFF_2FA" ? false : undefined,
  ),
}));

const { GET } = await import("@/app/api/internal/admin/audit-log/route");
const { _resetAuditStatsCacheForTests } = await import("@/lib/audit/query");
const { UNARCHIVED_AUDIT_EVENTS } =
  await import("@/lib/database/audit-log-archive");

function as(role: string) {
  mockGetSession.mockResolvedValue({ userId: 7 });
  mockQuery.mockResolvedValueOnce({ rows: [{ id: 7, role }] });
}

const get = (query = "") =>
  GET(new NextRequest(`http://localhost/api/internal/admin/audit-log${query}`));

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSession.mockReset();
  _resetAuditStatsCacheForTests();
});

describe("GET /api/internal/admin/audit-log", () => {
  it("refuses an anonymous caller", async () => {
    mockGetSession.mockResolvedValue(null);
    expect((await get()).status).toBe(403);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it.each(["support", "billing", "content_manager", "user"])(
    "refuses %s, which holds neither VIEW_AUDIT_LOG nor VIEW_SYSTEM_EVENTS",
    async (role) => {
      as(role);
      expect((await get()).status).toBe(403);
      expect(mockQuery).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["security_analyst", "moderator", "admin", "super_admin"])(
    "answers %s with the page, the bounded total and the tiles",
    async (role) => {
      as(role);
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 5, action: "worker.failing", actor_kind: "system" }],
      });
      mockQuery.mockResolvedValueOnce({ rows: [{ count: 1 }] });
      mockQuery.mockResolvedValueOnce({
        rows: [{ last_24h: 1, system_events_7d: 1 }],
      });
      const res = await get("?actor=system&range=7d");
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json).toMatchObject({
        logs: [{ id: 5, actor_kind: "system" }],
        total: 1,
        totalCapped: false,
        page: 1,
        totalPages: 1,
        stats: { last24h: 1, systemEvents7d: 1 },
      });
      expect(typeof json.appliedFrom).toBe("string");
      const [sql, params] = mockQuery.mock.calls[1] as [string, unknown[]];
      expect(sql).toContain("al.actor_kind = ANY($1::text[])");
      expect(params[0]).toEqual(["system"]);
    },
  );

  it.each([
    ["?event=not_an_event", "Unknown audit event."],
    ["?subsystem=nope", "Unknown audit subsystem."],
    ["?actor=robot", "Unknown actor kind."],
    ["?severity=loud", "Unknown severity."],
    ["?ip=nope", "Invalid ip."],
    [
      "?page=200&limit=100",
      "Narrow the filters to read further back, or export.",
    ],
  ])("answers 400 for %s without reading the log", async (query, error) => {
    as("admin");
    const res = await get(query);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(error);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  // Owner decision D4: the ops role reads what the system did, not what staff
  // did to accounts. The narrowing is in the SQL, on the rows, the count and
  // the tiles alike, so a filter cannot widen it.
  it("answers ops with system events only, in the rows, the count and the tiles", async () => {
    as("ops");
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 5, action: "worker.failing", actor_kind: "system" }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 1 }] });
    mockQuery.mockResolvedValueOnce({ rows: [{ last_24h: 1 }] });
    const res = await get("?event=set_role");
    expect(res.status).toBe(200);

    const reads = mockQuery.mock.calls.slice(1) as [string, unknown[]][];
    expect(reads).toHaveLength(3);
    for (const [sql, params] of reads) {
      const names = params.find(Array.isArray) as string[];
      expect(sql).toMatch(/action = ANY\(\$\d+::text\[\]\)/);
      expect(names).toEqual(UNARCHIVED_AUDIT_EVENTS);
      expect(names).not.toContain("set_role");
    }
    // The page and the count AND the caller's own filter with the scope.
    expect(reads[0][0]).toContain(
      "al.action = $1 AND al.action = ANY($2::text[])",
    );
  });

  // Ops has no VIEW_USERS. The rows it reads (a lockout, a payment, a key)
  // name accounts, so it sees the address masked and no name or picture, and
  // its search cannot find an account by address.
  it("shows ops no unmasked address or name, and does not search by them", async () => {
    as("ops");
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 5,
          action: "security.login_locked",
          admin_email: null,
          target_email: "alice.smith@example.com",
          target_name: "Alice Smith",
          target_avatar_url: "/avatars/alice.png",
        },
      ],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 1 }] });
    mockQuery.mockResolvedValueOnce({ rows: [{}] });
    const res = await get("?q=alice.smith%40example.com");
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).not.toContain("alice.smith@example.com");
    expect(body).not.toContain("Alice Smith");
    expect(body).not.toContain("/avatars/alice.png");
    expect(JSON.parse(body).logs[0]).toMatchObject({
      target_email: "a*********h@example.com",
      target_name: null,
      target_avatar_url: null,
      admin_email: null,
    });

    const [pageSql] = mockQuery.mock.calls[1] as [string];
    const [countSql] = mockQuery.mock.calls[2] as [string];
    expect(pageSql).toContain("al.details ILIKE");
    for (const column of ["au.email", "au.name", "tu.email", "tu.name"]) {
      expect(pageSql).not.toContain(`${column} ILIKE`);
    }
    expect(countSql).not.toContain("LEFT JOIN users");
  });

  it("still searches and shows people in full for a role with VIEW_AUDIT_LOG", async () => {
    as("moderator");
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 5, target_email: "alice.smith@example.com" }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 1 }] });
    mockQuery.mockResolvedValueOnce({ rows: [{}] });
    const res = await get("?q=alice.smith%40example.com");
    expect((await res.json()).logs[0].target_email).toBe(
      "alice.smith@example.com",
    );
    expect(mockQuery.mock.calls[1][0]).toContain("tu.email ILIKE");
  });

  it("leaves the list unnarrowed for a role with VIEW_AUDIT_LOG", async () => {
    as("moderator");
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 0 }] });
    mockQuery.mockResolvedValueOnce({ rows: [{}] });
    expect((await get()).status).toBe(200);
    const [pageSql, pageParams] = mockQuery.mock.calls[1] as [
      string,
      unknown[],
    ];
    expect(pageSql).not.toContain("ANY(");
    expect(pageParams).toEqual([10, 0]);
    expect(mockQuery.mock.calls[3][1]).toBeUndefined();
  });

  it("writes no audit row for a read", async () => {
    as("admin");
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce({ rows: [{ count: 0 }] });
    mockQuery.mockResolvedValueOnce({ rows: [{}] });
    await get();
    expect(
      mockQuery.mock.calls.some((c) =>
        String(c[0]).includes("INSERT INTO admin_audit_log"),
      ),
    ).toBe(false);
  });
});
