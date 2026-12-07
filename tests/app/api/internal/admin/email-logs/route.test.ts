/**
 * Route-level tests for GET/DELETE /api/v3/admin/email-logs (Admin >
 * System > Email Logs, the admin-visible view over the outbound email
 * record lib/email/email.ts's sendEmail() writes to on every send).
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

vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: vi.fn(async () => "127.0.0.1"),
}));

const { GET, DELETE } =
  await import("@/app/api/internal/admin/email-logs/route");

function withAdmin(userId = 7, role = "admin") {
  mockGetSession.mockResolvedValue({ userId });
  // totp_enabled: true so requireAdmin's 2FA-enforcement check
  // short-circuits before calling getSetting("ENFORCE_STAFF_2FA") -- this
  // file doesn't mock @/lib/config/runtime-config, so an unmocked call
  // would hit the real resolver against this same mocked pool.
  mockQuery.mockResolvedValueOnce({
    rows: [{ id: userId, role, totp_enabled: true }],
  });
}

function getRequest(query = ""): NextRequest {
  return new NextRequest(`http://localhost/api/v3/admin/email-logs${query}`);
}

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSession.mockReset();
  mockLogAction.mockReset();
});

describe("GET /api/v3/admin/email-logs", () => {
  it("requires a session", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await GET(getRequest());
    expect(res.status).toBe(403);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a caller below admin (e.g. support)", async () => {
    mockGetSession.mockResolvedValue({ userId: 3 });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 3, role: "support" }] });
    const res = await GET(getRequest());
    expect(res.status).toBe(403);
  });

  it("returns a paginated, most-recent-first page of logs with default page size", async () => {
    withAdmin();
    mockQuery.mockResolvedValueOnce({ rows: [{ count: "2" }] });
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 2,
          recipient: "b@example.com",
          subject: "Second",
          status: "sent",
          error_message: null,
          redacted_preview: "hi",
          created_at: "2026-08-10T00:00:00Z",
        },
        {
          id: 1,
          recipient: "a@example.com",
          subject: "First",
          status: "failed",
          error_message: "SMTP timeout",
          redacted_preview: "hi",
          created_at: "2026-08-09T00:00:00Z",
        },
      ],
    });

    const res = await GET(getRequest());
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.logs).toHaveLength(2);
    expect(json.total).toBe(2);
    expect(json.totalPages).toBe(1);
    expect(json.page).toBe(1);

    const selectCall = mockQuery.mock.calls[2] as [string, unknown[]];
    // id breaks ties: rows logged in the same instant would otherwise land
    // on either side of an OFFSET boundary, so a page drops or repeats one.
    expect(selectCall[0]).toContain("ORDER BY created_at DESC, id DESC");
    expect(selectCall[1]).toEqual([20, 0]);
  });

  it("applies a search filter via ILIKE against recipient, subject, template and the error", async () => {
    withAdmin();
    mockQuery.mockResolvedValueOnce({ rows: [{ count: "1" }] });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await GET(getRequest("?search=alice"));

    const countCall = mockQuery.mock.calls[1] as [string, unknown[]];
    // ESCAPE '\' is required, not cosmetic: without it a literal "_" in the
    // search matches any character and a bare "%" degrades to a full scan of
    // email_logs. The bound value is escaped to match.
    // error_message is searched because a delivery problem is found by what
    // the relay said ("SpamAssassin"), which is in neither the subject nor the
    // recipient; template, because it is found by which message it was.
    expect(countCall[0]).toContain(
      "(recipient ILIKE $1 ESCAPE '\\' OR subject ILIKE $1 ESCAPE '\\' OR template ILIKE $1 ESCAPE '\\' OR error_message ILIKE $1 ESCAPE '\\')",
    );
    expect(countCall[1]).toEqual(["%alice%"]);

    const selectCall = mockQuery.mock.calls[2] as [string, unknown[]];
    expect(selectCall[1]).toEqual(["%alice%", 20, 0]);
  });

  it("applies a status filter", async () => {
    withAdmin();
    mockQuery.mockResolvedValueOnce({ rows: [{ count: "1" }] });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await GET(getRequest("?status=failed"));

    const countCall = mockQuery.mock.calls[1] as [string, unknown[]];
    expect(countCall[0]).toContain("status = $1");
    expect(countCall[1]).toEqual(["failed"]);
  });

  it("ignores an invalid status value instead of erroring", async () => {
    withAdmin();
    mockQuery.mockResolvedValueOnce({ rows: [{ count: "0" }] });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await GET(getRequest("?status=not-a-real-status"));

    const countCall = mockQuery.mock.calls[1] as [string, unknown[]];
    expect(countCall[0]).not.toContain("WHERE");
    expect(countCall[1]).toEqual([]);
  });

  it("combines search and status filters", async () => {
    withAdmin();
    mockQuery.mockResolvedValueOnce({ rows: [{ count: "0" }] });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await GET(getRequest("?search=alice&status=sent"));

    const countCall = mockQuery.mock.calls[1] as [string, unknown[]];
    expect(countCall[0]).toContain(
      "error_message ILIKE $1 ESCAPE '\\') AND status = $2",
    );
    expect(countCall[1]).toEqual(["%alice%", "sent"]);
  });

  it("computes the correct OFFSET for page 2", async () => {
    withAdmin();
    mockQuery.mockResolvedValueOnce({ rows: [{ count: "50" }] });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await GET(getRequest("?page=2&limit=20"));

    const selectCall = mockQuery.mock.calls[2] as [string, unknown[]];
    expect(selectCall[1]).toEqual([20, 20]);
  });

  it("clamps an oversized limit to the configured max page size", async () => {
    withAdmin();
    mockQuery.mockResolvedValueOnce({ rows: [{ count: "0" }] });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await GET(getRequest("?limit=99999"));

    const selectCall = mockQuery.mock.calls[2] as [string, unknown[]];
    expect(selectCall[1][0]).toBe(100);
  });

  it("returns a graceful 500 when the query fails", async () => {
    withAdmin();
    mockQuery.mockRejectedValueOnce(new Error("db exploded"));
    const res = await GET(getRequest());
    expect(res.status).toBe(500);
  });

  it("returns the template and the error text on each row, so a failure reads without opening it", async () => {
    withAdmin();
    mockQuery.mockResolvedValueOnce({ rows: [{ count: "0" }] });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await GET(getRequest());

    const selectCall = mockQuery.mock.calls[2] as [string, unknown[]];
    expect(selectCall[0]).toContain("error_message");
    expect(selectCall[0]).toContain("template");
  });

  it("keeps the rendered copy off the list payload", async () => {
    withAdmin();
    mockQuery.mockResolvedValueOnce({ rows: [{ count: "1" }] });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await GET(getRequest());

    // Twenty rendered emails is a few hundred kilobytes, and the search box
    // refetches this on every keystroke. The body is fetched per row instead.
    const selectCall = mockQuery.mock.calls[2] as [string, unknown[]];
    expect(selectCall[0]).not.toContain("redacted_html");
  });
});

describe("GET /api/v3/admin/email-logs?reasons=1", () => {
  it("requires an admin", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await GET(getRequest("?reasons=1"));
    expect(res.status).toBe(403);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("returns the last day's failures grouped by what refused them", async () => {
    withAdmin();
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          smtp_code: 550,
          smtp_command: "DATA",
          error_code: "EMESSAGE",
          sample: "Message failed: 550 5.7.0 Blocked by SpamAssassin",
          count: 14,
          templates: ["broadcast", "contactConfirmation"],
        },
        {
          smtp_code: null,
          smtp_command: null,
          error_code: null,
          sample: "connect ETIMEDOUT",
          count: 2,
          templates: null,
        },
      ],
    });

    const res = await GET(getRequest("?reasons=1"));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.windowHours).toBe(24);
    expect(json.reasons).toEqual([
      {
        smtpCode: 550,
        smtpCommand: "DATA",
        errorCode: "EMESSAGE",
        sample: "Message failed: 550 5.7.0 Blocked by SpamAssassin",
        count: 14,
        templates: ["broadcast", "contactConfirmation"],
      },
      {
        smtpCode: null,
        smtpCommand: null,
        errorCode: null,
        sample: "connect ETIMEDOUT",
        count: 2,
        templates: [],
      },
    ]);
    const sql = String(mockQuery.mock.calls[1][0]);
    expect(sql).toContain("status = 'failed'");
    expect(sql).toContain("INTERVAL '24 hours'");
  });

  it("does not run the list queries for it", async () => {
    withAdmin();
    mockQuery.mockResolvedValueOnce({ rows: [] });
    await GET(getRequest("?reasons=1"));
    // requireAdmin's role lookup, and the one summary query.
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it("returns a graceful 500 when the summary query fails", async () => {
    withAdmin();
    mockQuery.mockRejectedValueOnce(new Error("db exploded"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await GET(getRequest("?reasons=1"));
    expect(res.status).toBe(500);
    spy.mockRestore();
  });
});

describe("GET /api/v3/admin/email-logs?id=", () => {
  it("requires a session", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await GET(getRequest("?id=4"));
    expect(res.status).toBe(403);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a caller below admin", async () => {
    mockGetSession.mockResolvedValue({ userId: 3 });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 3, role: "support" }] });
    const res = await GET(getRequest("?id=4"));
    expect(res.status).toBe(403);
  });

  it("returns the single row with the rendered copy", async () => {
    withAdmin();
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 4,
          recipient: "a@example.com",
          subject: "Verify your email",
          status: "sent",
          error_message: null,
          redacted_preview: "hi",
          redacted_html: "<!DOCTYPE html><html><body>hi</body></html>",
          created_at: "2026-08-10T00:00:00Z",
        },
      ],
    });

    const res = await GET(getRequest("?id=4"));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.log.id).toBe(4);
    expect(json.log.redacted_html).toContain("<!DOCTYPE html>");

    const selectCall = mockQuery.mock.calls[1] as [string, unknown[]];
    expect(selectCall[0]).toContain("redacted_html");
    // The delivery detail that ties a rejection to a template and a stage.
    for (const column of [
      "template",
      "from_address",
      "smtp_host",
      "smtp_code",
      "smtp_command",
      "smtp_response",
      "error_code",
      "message_id",
    ]) {
      expect(selectCall[0]).toContain(column);
    }
    // Parameterised, not interpolated.
    expect(selectCall[0]).toContain("WHERE id = $1");
    expect(selectCall[1]).toEqual([4]);
  });

  it("rejects a non-numeric id before touching the database", async () => {
    withAdmin();
    const res = await GET(getRequest("?id=notanumber"));
    expect(res.status).toBe(400);
    // Only requireAdmin's own role lookup ran.
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("404s an id that does not exist", async () => {
    withAdmin();
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await GET(getRequest("?id=999"));
    expect(res.status).toBe(404);
  });

  it("returns a graceful 500 when the lookup fails", async () => {
    withAdmin();
    mockQuery.mockRejectedValueOnce(new Error("db exploded"));
    const res = await GET(getRequest("?id=4"));
    expect(res.status).toBe(500);
  });
});

describe("DELETE /api/v3/admin/email-logs", () => {
  it("requires a session", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await DELETE();
    expect(res.status).toBe(403);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a caller below admin", async () => {
    mockGetSession.mockResolvedValue({ userId: 3 });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 3, role: "support" }] });
    const res = await DELETE();
    expect(res.status).toBe(403);
  });

  it("clears every row and records the action to admin_audit_log", async () => {
    withAdmin(7, "admin");
    mockQuery.mockResolvedValueOnce({ rowCount: 42, rows: [] });

    const res = await DELETE();
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.deletedCount).toBe(42);
    expect(mockQuery.mock.calls[1][0]).toContain("DELETE FROM email_logs");
    expect(mockLogAction).toHaveBeenCalledWith(
      7,
      null,
      "email_logs_cleared",
      expect.stringContaining("42"),
      "127.0.0.1",
    );
  });

  it("returns a graceful 500 when the delete fails", async () => {
    withAdmin();
    mockQuery.mockRejectedValueOnce(new Error("db exploded"));
    const res = await DELETE();
    expect(res.status).toBe(500);
  });
});
