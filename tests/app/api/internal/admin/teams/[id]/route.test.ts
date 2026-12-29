/**
 * Route-level tests for GET /api/v3/admin/teams/[id] (team detail + member
 * list). Same VIEW_ALL_TEAMS gate (an admin-only grant, ENFORCE_STAFF_2FA
 * applies) as the collection route. Renaming and deleting a team go through
 * teamId in the body on the collection route; the one mutation aimed at this
 * per-id endpoint is the staff ownership transfer (POST, transfer.test.ts).
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

const routeModule = await import("@/app/api/internal/admin/teams/[id]/route");
const { GET } = routeModule;

function withRole(role: string) {
  mockGetSession.mockResolvedValue({ userId: 1 });
  // requirePermission does its own
  // SELECT role, totp_enabled FROM users WHERE id=$1 lookup. Enrolled in
  // two-factor, since ENFORCE_STAFF_2FA is on by default.
  mockQuery.mockResolvedValueOnce({ rows: [{ role, totp_enabled: true }] });
}

function ctx(id: string) {
  return { params: Promise.resolve({ id }) };
}

function getRequest(): Request {
  return new Request("http://localhost/api/v3/admin/teams/1");
}

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSession.mockReset();
});

describe("GET /api/v3/admin/teams/[id]", () => {
  it("rejects an unauthenticated caller", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await GET(getRequest(), ctx("1"));
    expect(res.status).toBe(403);
  });

  it("rejects a support-tier caller", async () => {
    withRole("support");
    const res = await GET(getRequest(), ctx("1"));
    expect(res.status).toBe(403);
  });

  it("rejects a moderator — team detail (cross-tenant PII) needs VIEW_ALL_TEAMS", async () => {
    withRole("moderator");
    const res = await GET(getRequest(), ctx("1"));
    expect(res.status).toBe(403);
  });

  it.each(["not-a-number", "12abc", "99999999999"])(
    "rejects the malformed id %s",
    async (id) => {
      withRole("admin");
      const res = await GET(getRequest(), ctx(id));
      expect(res.status).toBe(400);
    },
  );

  it("returns 404 for an unknown team", async () => {
    withRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await GET(getRequest(), ctx("999"));
    expect(res.status).toBe(404);
  });

  it("returns team detail and members for an admin", async () => {
    withRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 1, name: "Acme" }] }); // team
    mockQuery.mockResolvedValueOnce({
      rows: [{ user_id: 9, role: "owner", email: "owner@example.com" }],
    }); // members
    const res = await GET(getRequest(), ctx("1"));
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.team.name).toBe("Acme");
    expect(json.members).toHaveLength(1);
  });

  it("allows a super_admin to view team detail (passes every admin-or-higher check)", async () => {
    withRole("super_admin");
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 1, name: "Acme" }] });
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await GET(getRequest(), ctx("1"));
    expect(res.status).toBe(200);
  });
});

describe("module shape", () => {
  it("does not export PATCH or DELETE: rename and delete stay on the collection route", () => {
    const mod = routeModule as unknown as Record<string, unknown>;
    expect(mod.PATCH).toBeUndefined();
    expect(mod.DELETE).toBeUndefined();
  });
});
