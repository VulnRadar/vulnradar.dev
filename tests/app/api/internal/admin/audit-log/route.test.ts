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

  it.each(["support", "billing", "ops", "content_manager", "user"])(
    "refuses %s, which does not hold VIEW_AUDIT_LOG",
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
