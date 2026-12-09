/**
 * GET /api/internal/admin/audit-log/[id]: one entry for a deep link to a row
 * outside the loaded page.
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

const { GET } = await import("@/app/api/internal/admin/audit-log/[id]/route");

function as(role: string) {
  mockGetSession.mockResolvedValue({ userId: 7 });
  mockQuery.mockResolvedValueOnce({ rows: [{ id: 7, role }] });
}

const get = (id: string) =>
  GET(new NextRequest(`http://localhost/api/internal/admin/audit-log/${id}`), {
    params: Promise.resolve({ id }),
  });

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSession.mockReset();
});

describe("GET /api/internal/admin/audit-log/[id]", () => {
  it.each(["support", "billing", "content_manager", "user"])(
    "refuses %s, which holds neither VIEW_AUDIT_LOG nor VIEW_SYSTEM_EVENTS, before reading the row",
    async (role) => {
      as(role);
      expect((await get("5")).status).toBe(403);
      expect(mockQuery).toHaveBeenCalledTimes(1);
    },
  );

  describe("for ops, which reads system events only (owner decision D4)", () => {
    // Answers the way Postgres would: the row comes back only when its name
    // is in the list the statement bound.
    function rowNamed(action: string) {
      mockQuery.mockImplementationOnce(
        async (_sql: string, params: unknown[]) => ({
          rows:
            Array.isArray(params[1]) && params[1].includes(action)
              ? [{ id: 5, action, same_request_count: 0 }]
              : [],
        }),
      );
    }

    it("answers a system event", async () => {
      as("ops");
      rowNamed("worker.failing");
      const res = await get("5");
      expect(res.status).toBe(200);
      expect((await res.json()).entry).toMatchObject({
        action: "worker.failing",
      });
      const [sql] = mockQuery.mock.calls[1] as [string];
      expect(sql).toContain("WHERE al.id = $1 AND al.action = ANY($2::text[])");
      expect(sql).toContain("r.action = ANY($2::text[])");
    });

    it("shows the account a system event names by masked address only", async () => {
      as("ops");
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: 5,
            action: "security.login_locked",
            target_email: "alice.smith@example.com",
            target_name: "Alice Smith",
            same_request_count: 0,
          },
        ],
      });
      const res = await get("5");
      expect((await res.json()).entry).toMatchObject({
        target_email: "a*********h@example.com",
        target_name: null,
      });
    });

    it("answers 404 for a staff action on an account, the same as a missing row", async () => {
      as("ops");
      rowNamed("set_role");
      const res = await get("5");
      expect(res.status).toBe(404);
      expect((await res.json()).error).toBe("Audit entry not found.");
    });
  });

  it("answers the entry with the rows that share its request id", async () => {
    as("security_analyst");
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 5,
          action: "set_role",
          request_id: "req_12345678",
          metadata: null,
          same_request_count: 2,
        },
      ],
    });
    const res = await get("5");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      entry: {
        id: 5,
        action: "set_role",
        request_id: "req_12345678",
        metadata: null,
        sameRequestCount: 2,
      },
    });
    const [sql, params] = mockQuery.mock.calls[1] as [string, unknown[]];
    expect(sql).toContain("WHERE al.id = $1");
    expect(params).toEqual([5]);
  });

  it("answers 404 for a missing row", async () => {
    as("admin");
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await get("5");
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("Audit entry not found.");
  });

  it.each(["0", "-1", "abc", "1e3", "99999999999", "5;DROP"])(
    "answers 404 for an id the column could not hold (%s) without a query",
    async (id) => {
      as("admin");
      expect((await get(encodeURIComponent(id))).status).toBe(404);
      expect(mockQuery).toHaveBeenCalledTimes(1);
    },
  );

  it("writes no audit row for a read", async () => {
    as("admin");
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 5 }] });
    await get("5");
    expect(
      mockQuery.mock.calls.some((c) =>
        String(c[0]).includes("INSERT INTO admin_audit_log"),
      ),
    ).toBe(false);
  });
});
