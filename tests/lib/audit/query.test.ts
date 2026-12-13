import { beforeEach, describe, expect, it, vi } from "vitest";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const {
  AUDIT_MAX_DEPTH,
  _resetAuditStatsCacheForTests,
  fetchAuditEntry,
  getAuditStats,
  listAuditLog,
} = await import("@/lib/audit/query");
const { AUDIT_CSV_HEADER, auditCsvCell, auditCsvRow } =
  await import("@/lib/audit/csv");

beforeEach(() => {
  mockQuery.mockReset();
  _resetAuditStatsCacheForTests();
});

/** Page rows, a capped count, and the tiles, in the order the reads start. */
function queuePage(rows: unknown[], count: number) {
  mockQuery.mockResolvedValueOnce({ rows });
  mockQuery.mockResolvedValueOnce({ rows: [{ count }] });
  mockQuery.mockResolvedValueOnce({ rows: [{ last_24h: 1 }] });
}

const list = (query: string) => listAuditLog(new URLSearchParams(query));

describe("listAuditLog", () => {
  it("answers with the page, the bounded total and the window it applied", async () => {
    queuePage([{ id: 1 }], 3);
    const result = await list("q=ops&limit=2");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.body).toMatchObject({
      logs: [{ id: 1 }],
      total: 3,
      totalCapped: false,
      page: 1,
      totalPages: 2,
      stats: { last24h: 1 },
    });
    expect(result.body.appliedFrom).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("says the total is capped past ten thousand, and offers no page past the cap", async () => {
    queuePage([], AUDIT_MAX_DEPTH + 1);
    const result = await list("limit=100");
    if (!result.ok) throw new Error(result.error);
    expect(result.body.total).toBe(10_001);
    expect(result.body.totalCapped).toBe(true);
    expect(result.body.totalPages).toBe(100);
    const countCall = mockQuery.mock.calls[1] as [string, unknown[]];
    expect(countCall[0]).toContain("LIMIT $1");
    expect(countCall[1]).toEqual([10_001]);
  });

  it("offers only pages the depth check allows when the limit does not divide the cap", async () => {
    queuePage([], 9_995);
    const result = await list("limit=30");
    if (!result.ok) throw new Error(result.error);
    expect(result.body.totalPages).toBe(333);
    expect((await list("page=334&limit=30")).ok).toBe(false);
    queuePage([], 9_995);
    expect((await list("page=333&limit=30")).ok).toBe(true);
  });

  it("refuses a page past the read depth before it queries anything", async () => {
    expect(await list("page=101&limit=100")).toEqual({
      ok: false,
      error: "Narrow the filters to read further back, or export.",
    });
    expect(await list("page=1001")).toMatchObject({ ok: false });
    expect(mockQuery).not.toHaveBeenCalled();
    queuePage([], 0);
    expect((await list("page=100&limit=100")).ok).toBe(true);
  });

  it("answers a filter error without querying", async () => {
    expect(await list("severity=loud")).toEqual({
      ok: false,
      error: "Unknown severity.",
    });
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("selects the event columns with every row", async () => {
    queuePage([], 0);
    await list("");
    const [sql] = mockQuery.mock.calls[0] as [string];
    for (const column of [
      "al.actor_kind",
      "al.subsystem",
      "al.severity",
      "al.actor_label",
      "al.target_type",
      "al.target_ref",
      "al.request_id",
      "al.metadata",
    ]) {
      expect(sql).toContain(column);
    }
  });
});

describe("getAuditStats", () => {
  it("counts once per thirty seconds per process", async () => {
    mockQuery.mockResolvedValue({ rows: [{ last_24h: 5 }] });
    const t = 1_000_000;
    expect((await getAuditStats(t)).last24h).toBe(5);
    await getAuditStats(t + 29_000);
    expect(mockQuery).toHaveBeenCalledTimes(1);
    await getAuditStats(t + 30_001);
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it("does not keep a failed count", async () => {
    mockQuery.mockRejectedValueOnce(new Error("down"));
    await expect(getAuditStats(1)).rejects.toThrow("down");
    mockQuery.mockResolvedValueOnce({ rows: [{ last_24h: 2 }] });
    expect((await getAuditStats(2)).last24h).toBe(2);
  });
});

describe("fetchAuditEntry", () => {
  it("returns null for a missing row", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    expect(await fetchAuditEntry(9)).toBeNull();
    expect(mockQuery.mock.calls[0][1]).toEqual([9]);
  });

  it("returns the row with how many rows share its request id", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 9, request_id: "req_12345678", same_request_count: "3" }],
    });
    expect(await fetchAuditEntry(9)).toEqual({
      id: 9,
      request_id: "req_12345678",
      sameRequestCount: 3,
    });
  });
});

describe("the export's CSV cells", () => {
  // The F5 table: what a display name could hold when an admin opens the file.
  it.each([
    ['=HYPERLINK("http://evil.example/x","y")', true],
    ["+cmd|' /C calc'!A0", true],
    ["@SUM(1+1)", true],
    ["-2+3", true],
    ["\tcmd", true],
    ["-3", false],
    ["plain name", false],
  ])("neutralises %j: %s", (value, neutralised) => {
    const cell = auditCsvCell(value);
    const unquoted = cell.startsWith('"') ? cell.slice(1) : cell;
    expect(unquoted.startsWith("'")).toBe(neutralised);
  });

  it("writes metadata as one JSON cell, a date as ISO, and null as empty", () => {
    expect(auditCsvCell({ count: 3 })).toBe('"{""count"":3}"');
    expect(auditCsvCell(new Date("2026-01-02T03:04:05Z"))).toBe(
      "2026-01-02T03:04:05.000Z",
    );
    expect(auditCsvCell(null)).toBe("");
  });

  it("keeps the eleven original columns first and in order", () => {
    expect(AUDIT_CSV_HEADER.split(",").slice(0, 11)).toEqual([
      "id",
      "created_at",
      "action",
      "admin_id",
      "admin_email",
      "admin_name",
      "target_user_id",
      "target_email",
      "target_name",
      "ip_address",
      "details",
    ]);
    expect(auditCsvRow({ id: 1 }).split(",")).toHaveLength(19);
  });
});
