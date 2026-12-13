/**
 * Route-level tests for GET /api/v3/admin/audit-log/export (AUDIT-010
 * admin-feature-gap: audit log export, CSV/JSON).
 *
 * Auth goes through the shared requireAdmin() (lib/auth/authorization.ts),
 * which itself calls getSession() and a pool.query role lookup -- both
 * mocked here, the same "mock at the getSession/db boundary" approach
 * tests/app/api/v3/admin/error-logs/route.test.ts uses.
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

const mockLogAction = vi.fn();
vi.mock("@/lib/auth/authorization", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/auth/authorization")>();
  return {
    ...actual,
    logAuditAction: (...args: unknown[]) => mockLogAction(...args),
    logAction: (...args: unknown[]) => mockLogAction(...args),
  };
});

// A cap of five rows, so the stop at the cap can be seen without a million.
vi.mock("@/lib/audit/csv", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/audit/csv")>()),
  AUDIT_EXPORT_MAX_ROWS: 5,
}));

vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: vi.fn(async () => "127.0.0.1"),
}));

// requireAdmin() (lib/auth/authorization.ts) also enforces ENFORCE_STAFF_2FA
// via lib/config/runtime-config's getSetting -- mocked off here (same
// pattern tests/lib/auth/authorization.test.ts uses) so this file's own
// pool.query mocks stay scoped to the role check and the export SELECT.
vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: vi.fn(async (key: string) =>
    key === "ENFORCE_STAFF_2FA" ? false : undefined,
  ),
}));

const { GET } = await import("@/app/api/internal/admin/audit-log/export/route");

function withAdmin(userId = 7, role = "admin") {
  mockGetSession.mockResolvedValue({ userId });
  mockQuery.mockResolvedValueOnce({ rows: [{ id: userId, role }] });
}

/**
 * With no filters the route refuses unless asked for everything, so the
 * whole-table cases below say scope=all; the filtered ones pass their own.
 */
function getRequest(query = "", scopeAll = true): NextRequest {
  const qs = new URLSearchParams(query.replace(/^\?/, ""));
  if (scopeAll && !qs.has("scope")) qs.set("scope", "all");
  const tail = qs.toString();
  return new NextRequest(
    `http://localhost/api/internal/admin/audit-log/export${tail ? `?${tail}` : ""}`,
  );
}

const sampleRows = [
  {
    id: 2,
    created_at: "2026-08-10T00:00:00Z",
    action: "set_role",
    admin_id: 7,
    admin_email: "admin@example.com",
    admin_name: "Admin",
    target_user_id: 3,
    target_email: "user@example.com",
    target_name: "User",
    ip_address: "127.0.0.1",
    details: 'role changed, "quoted" text',
  },
  {
    id: 1,
    created_at: "2026-08-09T00:00:00Z",
    action: "reset_password",
    admin_id: 7,
    admin_email: "admin@example.com",
    admin_name: "Admin",
    target_user_id: null,
    target_email: null,
    target_name: null,
    ip_address: null,
    details: null,
  },
];

/**
 * Queue the export's paged reads.
 *
 * The route used to issue one unbounded SELECT; it now walks the table in
 * keyset pages and stops on the first empty one, because a year of admin
 * history materialised in a single-process server's heap (twice: rows, then
 * the serialised string) is how an admin pressing Export takes the site down.
 * So a test supplies pages and a terminating empty page, and "the export is
 * the whole table" is proved by the walk continuing rather than by the absence
 * of a LIMIT.
 */
function queuePages(...pages: (typeof sampleRows)[]) {
  for (const rows of pages) mockQuery.mockResolvedValueOnce({ rows });
  mockQuery.mockResolvedValueOnce({ rows: [] });
}

/** The body, which only exists once the stream has been drained. */
const body = (res: Response) => res.text();

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSession.mockReset();
  mockLogAction.mockReset();
});

describe("GET /api/v3/admin/audit-log/export", () => {
  it("requires a session", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await GET(getRequest());
    expect(res.status).toBe(403);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a caller below admin (e.g. moderator)", async () => {
    mockGetSession.mockResolvedValue({ userId: 3 });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 3, role: "moderator" }] });
    const res = await GET(getRequest());
    expect(res.status).toBe(403);
  });

  // The stale comment in the admin route said security_analyst could export
  // because this route was "already permission-gated". It was gated on admin,
  // so the Export menu was drawn for a role that got a silent 403. Both halves
  // now check EXPORT_AUDIT_LOG, which neither of the two roles that can READ
  // the log holds.
  it.each(["security_analyst", "moderator"])(
    "refuses %s, which can read the log but does not hold EXPORT_AUDIT_LOG",
    async (role) => {
      mockGetSession.mockResolvedValue({ userId: 3 });
      mockQuery.mockResolvedValueOnce({ rows: [{ id: 3, role }] });
      const res = await GET(getRequest());
      expect(res.status).toBe(403);
      expect((await res.json()).error).toContain("export the audit log");
      expect(mockLogAction).not.toHaveBeenCalled();
    },
  );

  it("lets a super_admin export", async () => {
    withAdmin(1, "super_admin");
    queuePages(sampleRows);
    const res = await GET(getRequest());
    expect(res.status).toBe(200);
    await body(res);
  });

  it("defaults to JSON, returns every row, and sets a download header", async () => {
    withAdmin();
    queuePages(sampleRows);

    const res = await GET(getRequest());
    const text = await body(res);

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("application/json");
    expect(res.headers.get("Content-Disposition")).toContain("attachment");
    expect(res.headers.get("Content-Disposition")).toContain(
      "vulnradar-audit-log-",
    );
    expect(res.headers.get("Content-Disposition")).toContain(".json");
    expect(JSON.parse(text)).toEqual(sampleRows);

    const selectCall = mockQuery.mock.calls[1] as [string, unknown[]?];
    expect(selectCall[0]).toContain("FROM admin_audit_log al");
  });

  it("keeps walking until a page comes back empty, so the export is the whole table", async () => {
    // The guarantee the old "no LIMIT" assertion was standing in for. Three
    // pages of rows, one empty; every row from all three has to appear.
    withAdmin();
    const pageA = [{ ...sampleRows[0], id: 30 }];
    const pageB = [{ ...sampleRows[0], id: 20 }];
    const pageC = [{ ...sampleRows[0], id: 10 }];
    queuePages(pageA, pageB, pageC);

    const rows = JSON.parse(await body(await GET(getRequest())));
    expect(rows.map((r: { id: number }) => r.id)).toEqual([30, 20, 10]);
  });

  it("pages by keyset, carrying the last row of each page forward", async () => {
    // Not OFFSET: it re-scans everything already sent, so the last page of a
    // large export is the most expensive. And the cursor is the (created_at,
    // id) PAIR, because created_at is not unique and two actions recorded in
    // the same millisecond would otherwise straddle a boundary and be emitted
    // twice or not at all.
    withAdmin();
    queuePages([sampleRows[0]], [sampleRows[1]]);

    await body(await GET(getRequest()));

    const selects = mockQuery.mock.calls.slice(1) as [string, unknown[]][];
    expect(selects[0][0]).not.toContain("OFFSET");
    // First page asks from the top: no cursor.
    expect(selects[0][1][0]).toBeNull();
    expect(selects[0][1][1]).toBeNull();
    // Second page resumes at the last row of the first.
    expect(selects[1][1][0]).toBe(sampleRows[0].created_at);
    expect(selects[1][1][1]).toBe(sampleRows[0].id);
  });

  it("emits a valid, complete JSON document across page boundaries", async () => {
    // The rows are serialised one at a time so no array of all of them ever
    // exists, which is the whole point; the join has to still produce one
    // parseable document.
    withAdmin();
    queuePages([sampleRows[0]], [sampleRows[1]]);
    const text = await body(await GET(getRequest()));
    expect(() => JSON.parse(text)).not.toThrow();
    expect(JSON.parse(text)).toEqual(sampleRows);
  });

  it("emits an empty array, not a broken one, when there is nothing to export", async () => {
    withAdmin();
    queuePages();
    expect(JSON.parse(await body(await GET(getRequest())))).toEqual([]);
  });

  it("emits only the header row for an empty CSV export", async () => {
    withAdmin();
    queuePages();
    const text = await body(await GET(getRequest("?format=csv")));
    expect(text.trim().split("\r\n")).toHaveLength(1);
    expect(text).toContain("id,created_at,action");
  });

  it("returns CSV with a header row, RFC 4180 quoting for embedded quotes/commas, and empty cells for null fields", async () => {
    withAdmin();
    queuePages(sampleRows);

    const res = await GET(getRequest("?format=csv"));
    const text = await body(res);
    const lines = text.split("\r\n");

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/csv");
    expect(res.headers.get("Content-Disposition")).toContain(".csv");
    // The eleven columns parsers already key on come first, in their order.
    expect(lines[0]).toBe(
      "id,created_at,action,admin_id,admin_email,admin_name,target_user_id,target_email,target_name,ip_address,details,actor_kind,subsystem,severity,actor_label,target_type,target_ref,request_id,metadata",
    );
    // Embedded quote/comma in details gets quoted and doubled per RFC 4180.
    expect(lines[1]).toContain('"role changed, ""quoted"" text"');
    // Null fields render as empty cells, not the string "null".
    expect(lines[2]).toContain(",,,");
    expect(lines[2]).not.toContain("null");
  });

  // A display name is typed by the account holder, and the export is opened
  // by an admin in a spreadsheet. Quoting alone does not stop a formula: the
  // spreadsheet strips the quotes and evaluates what is inside.
  it("neutralises a cell a spreadsheet would run as a formula", async () => {
    withAdmin();
    queuePages([
      {
        ...sampleRows[0],
        target_name: "=1+1",
        target_email: "@SUM(A1)",
        details: '=HYPERLINK("http://evil.example","x")',
      },
    ] as typeof sampleRows);

    const text = await body(await GET(getRequest("?format=csv")));
    const row = text.split("\r\n")[1];

    expect(row).toContain(",'@SUM(A1),'=1+1,");
    expect(row).toContain('"\'=HYPERLINK(""http://evil.example"",""x"")"');
    expect(row).not.toMatch(/(^|,)=/);
    expect(row).not.toMatch(/(^|,)@/);
  });

  it("quotes a value that holds a bare carriage return", async () => {
    withAdmin();
    queuePages([
      { ...sampleRows[0], details: "first\rsecond" },
    ] as typeof sampleRows);
    const text = await body(await GET(getRequest("?format=csv")));
    expect(text).toContain('"first\rsecond"');
  });

  it("records the export itself to admin_audit_log with the row count and format", async () => {
    withAdmin(7, "admin");
    queuePages(sampleRows);

    // Drained, not just started: the entry is written when the stream ends,
    // because until it does nobody knows how much actually left the building,
    // and the count is the point of the entry.
    await body(await GET(getRequest("?format=csv")));

    expect(mockLogAction).toHaveBeenCalledWith(
      7,
      null,
      "audit_log_exported",
      expect.stringContaining("2"),
      "127.0.0.1",
    );
    expect(mockLogAction).toHaveBeenCalledWith(
      7,
      null,
      "audit_log_exported",
      expect.stringContaining("CSV"),
      "127.0.0.1",
    );
  });

  describe("filters", () => {
    it("refuses an export with no filters unless it asks for everything", async () => {
      withAdmin();
      const res = await GET(getRequest("?format=csv", false));
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe(
        "Choose filters or ask for everything.",
      );
      // Only the role lookup ran: nothing was read from the log.
      expect(mockQuery).toHaveBeenCalledTimes(1);
      expect(mockLogAction).not.toHaveBeenCalled();
    });

    it("refuses a filter the list would refuse, with the same message", async () => {
      withAdmin();
      const res = await GET(getRequest("?severity=loud", false));
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("Unknown severity.");
    });

    it("reads only the rows the filters leave, with the keyset after them", async () => {
      withAdmin();
      queuePages([sampleRows[0]], [sampleRows[1]]);
      await body(
        await GET(
          getRequest(
            "?userId=3&from=2026-08-01T00:00:00Z&to=2026-08-31T00:00:00Z",
            false,
          ),
        ),
      );
      const selects = mockQuery.mock.calls.slice(1) as [string, unknown[]][];
      const [sql, params] = selects[0];
      expect(sql).toContain(
        "WHERE (al.admin_id = $1 OR al.target_user_id = $1) AND al.created_at >= $2::timestamptz AND al.created_at <= $3::timestamptz AND ($4::timestamptz IS NULL",
      );
      expect(sql).toContain("LIMIT $6");
      expect(params).toEqual([
        3,
        "2026-08-01T00:00:00.000Z",
        "2026-08-31T00:00:00.000Z",
        null,
        null,
        500,
      ]);
      // The next page keeps the filters and moves the cursor.
      expect(selects[1][1].slice(0, 5)).toEqual([
        3,
        "2026-08-01T00:00:00.000Z",
        "2026-08-31T00:00:00.000Z",
        sampleRows[0].created_at,
        sampleRows[0].id,
      ]);
    });

    it("records the filters with the export", async () => {
      withAdmin();
      queuePages(sampleRows);
      await body(
        await GET(getRequest("?format=csv&actor=system&range=7d", false)),
      );
      expect(mockLogAction).toHaveBeenCalledWith(
        7,
        null,
        "audit_log_exported",
        "Exported 2 audit log entries as CSV (actor=system, range=7d).",
        "127.0.0.1",
      );
    });

    it("records an everything export as such", async () => {
      withAdmin();
      queuePages();
      await body(await GET(getRequest("?format=json")));
      expect(mockLogAction.mock.calls[0][3]).toBe(
        "Exported 0 audit log entries as JSON (everything).",
      );
    });
  });

  // The F5 table: anyone can set a display name, and the export is opened by
  // an admin in a spreadsheet.
  it.each([
    '=HYPERLINK("http://evil.example/x","y")',
    "+cmd|' /C calc'!A0",
    "@SUM(1+1)",
    "-2+3",
    "\tcmd",
  ])("neutralises a display name of %j", async (name) => {
    withAdmin();
    queuePages([{ ...sampleRows[0], target_name: name }] as typeof sampleRows);
    const text = await body(await GET(getRequest("?format=csv")));
    expect(text.split("\r\n")[0].split(",")[8]).toBe("target_name");
    const row = text.split("\r\n")[1];
    expect(row).toMatch(/(^|,)"?'/);
    expect(row).not.toMatch(/(^|,)"?[=+@\t-]/);
  });

  it("leaves a negative number a number", async () => {
    withAdmin();
    queuePages([{ ...sampleRows[0], target_name: "-3" }] as typeof sampleRows);
    const text = await body(await GET(getRequest("?format=csv")));
    expect(text.split("\r\n")[1]).toContain(",-3,");
  });

  it("writes metadata as one JSON cell in CSV and a nested object in JSON", async () => {
    const row = {
      ...sampleRows[1],
      actor_kind: "system",
      severity: "warning",
      metadata: { worker: "cleanup", consecutiveFailures: 3 },
    };
    withAdmin();
    queuePages([row] as unknown as typeof sampleRows);
    const csv = await body(await GET(getRequest("?format=csv")));
    expect(csv.split("\r\n")[1]).toMatch(
      /,system,,warning,,,,,"\{""worker"":""cleanup"",""consecutiveFailures"":3\}"$/,
    );

    withAdmin();
    queuePages([row] as unknown as typeof sampleRows);
    const json = JSON.parse(await body(await GET(getRequest())));
    expect(json[0].metadata).toEqual({
      worker: "cleanup",
      consecutiveFailures: 3,
    });
  });

  describe("the row cap (five here, a million in the app)", () => {
    const many = (count: number, start: number) =>
      Array.from({ length: count }, (_, i) => ({
        ...sampleRows[0],
        id: start - i,
      }));

    it("stops at the cap with a marker row, so a cut file cannot pass for the whole log", async () => {
      withAdmin();
      mockQuery.mockResolvedValueOnce({ rows: many(3, 100) });
      mockQuery.mockResolvedValueOnce({ rows: many(3, 97) });
      const lines = (await body(await GET(getRequest("?format=csv")))).split(
        "\r\n",
      );
      // Header, five rows, the marker. A third page was never read.
      expect(lines).toHaveLength(7);
      expect(lines[5].startsWith("96,")).toBe(true);
      expect(lines[6]).toContain("Export stopped at 5 rows");
      expect(mockQuery).toHaveBeenCalledTimes(3);
      expect(mockLogAction.mock.calls[0][3]).toContain("Exported 5 ");
    });

    it("ends a capped JSON export with a marker object and stays valid JSON", async () => {
      withAdmin();
      mockQuery.mockResolvedValueOnce({ rows: many(6, 100) });
      const rows = JSON.parse(await body(await GET(getRequest())));
      expect(rows).toHaveLength(6);
      expect(rows[5]).toMatchObject({ truncated: true, maxRows: 5 });
    });
  });

  it("reads past the first page only as the client pulls", async () => {
    // Pull-based: the response is returned after one page, and every further
    // page is read because the body is being consumed, never ahead of it.
    withAdmin();
    queuePages([sampleRows[0]], [sampleRows[1]]);
    const res = await GET(getRequest());
    expect(mockQuery).toHaveBeenCalledTimes(2);
    await body(res);
    expect(mockQuery).toHaveBeenCalledTimes(4);
  });

  it("returns a graceful 500 when the query fails", async () => {
    withAdmin();
    mockQuery.mockRejectedValueOnce(new Error("db exploded"));
    const res = await GET(getRequest());
    expect(res.status).toBe(500);
  });
});
