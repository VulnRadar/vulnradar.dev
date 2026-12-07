/**
 * Route-level tests for DELETE /api/v3/history/[id]/delete, the alternate
 * delete endpoint (session auth only, no Bearer support).
 *
 * Unlike its sibling history/[id]/route.ts (whose DELETE is scoped in SQL
 * with `WHERE id = $1 AND user_id = $2`), this route checks ownership as a
 * separate SELECT followed by a JS-level `if (scan.user_id !== userId)
 * return 404`, and the DELETE re-checks `user_id` in its own WHERE. The
 * tests below prove the JS gate keeps the DELETE from ever running for a
 * non-owner, and that the refusal reads exactly like a missing id.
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

const { DELETE } = await import("@/app/api/internal/history/[id]/delete/route");

function params(id = "55") {
  return { params: Promise.resolve({ id }) };
}

function deleteRequest() {
  return new NextRequest("http://localhost/api/v3/history/55/delete", {
    method: "DELETE",
  });
}

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({ userId: 7 });
});

describe("DELETE /api/v3/history/[id]/delete", () => {
  it("rejects an unauthenticated request before touching the database", async () => {
    mockGetSession.mockResolvedValue(null);

    const res = await DELETE(deleteRequest(), params());

    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("returns 404 when the scan doesn't exist", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await DELETE(deleteRequest(), params());
    const json = await res.json();

    expect(res.status).toBe(404);
    expect(json.error).toBe("Scan not found");
  });

  // bug-api-11: a 403 here and a 404 for a missing id told anyone walking
  // the sequential legacy ids which of them were real scans.
  it("answers a non-owner exactly as it answers a missing id, and never issues the DELETE", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 55, user_id: 99 }], // owned by someone else
    });

    const res = await DELETE(deleteRequest(), params());
    const json = await res.json();

    expect(res.status).toBe(404);
    expect(json).toEqual({ error: "Scan not found" });
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(
      mockQuery.mock.calls.some(([sql]) =>
        String(sql).includes("DELETE FROM scan_history"),
      ),
    ).toBe(false);
  });

  it("deletes the scan for its actual owner", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 55, user_id: 7 }] }); // SELECT
    mockQuery.mockResolvedValueOnce({ rows: [] }); // host_reputation purge
    mockQuery.mockResolvedValueOnce({ rows: [] }); // scan_history DELETE

    const res = await DELETE(deleteRequest(), params());
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);

    // The reputation cache is purged first, then the scan row is deleted.
    const [repSql] = mockQuery.mock.calls[1];
    expect(repSql).toContain("DELETE FROM host_reputation");
    const [sql, sqlParams] = mockQuery.mock.calls[2];
    expect(sql).toContain(
      "DELETE FROM scan_history WHERE id = $1 AND user_id = $2",
    );
    // Resolved to the numeric primary key (55), not the raw param.
    expect(sqlParams).toEqual([55, 7]);
  });

  it("returns 500 when the DELETE itself fails", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 55, user_id: 7 }] });
    mockQuery.mockRejectedValueOnce(new Error("db down"));

    const res = await DELETE(deleteRequest(), params());
    const json = await res.json();

    expect(res.status).toBe(500);
    expect(json.error).toBe("Failed to delete scan");
    consoleSpy.mockRestore();
  });
});
