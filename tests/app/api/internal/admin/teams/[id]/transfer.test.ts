/**
 * POST /api/internal/admin/teams/[id]: staff hand a team to one of its
 * members. Account deletion refuses while the account owns a team with other
 * people in it, so this is how an operator clears that refusal when the owner
 * cannot. The lock and the swap are proved against Postgres in
 * tests/integration/account-deletion-team-owner.test.ts; here, the gate, the
 * refusals, and that the audit row is written on the transaction's client.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const mockQuery = vi.fn();
const mockClientQuery = vi.fn();
const mockRelease = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: {
    query: (...args: unknown[]) => mockQuery(...args),
    connect: async () => ({ query: mockClientQuery, release: mockRelease }),
  },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: vi.fn(async () => "127.0.0.1"),
}));

const mockRecordAuditEvent = vi.fn(async (..._args: unknown[]) => {});
vi.mock("@/lib/audit/record", () => ({
  recordAuditEvent: (...args: unknown[]) => mockRecordAuditEvent(...args),
}));

const { POST } = await import("@/app/api/internal/admin/teams/[id]/route");

function withRole(role: string, totp = true) {
  mockGetSession.mockResolvedValue({ userId: 1 });
  mockQuery.mockResolvedValueOnce({ rows: [{ role, totp_enabled: totp }] });
}

function transfer(body: unknown, id = "4") {
  return POST(
    new Request(`http://localhost/api/internal/admin/teams/${id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
}

/** The team row under the lock, then whatever the swap statements answer. */
function team(ownerId: number, promotedRows = 1) {
  mockClientQuery.mockImplementation(async (sql: string) => {
    if (sql.startsWith("SELECT owner_id, name FROM teams")) {
      return { rows: [{ owner_id: ownerId, name: "Kettle Labs" }] };
    }
    if (sql.startsWith("UPDATE team_members") && sql.includes("$3")) {
      return { rows: [], rowCount: promotedRows };
    }
    return { rows: [], rowCount: 1 };
  });
}

function sqls() {
  return mockClientQuery.mock.calls.map(([sql]) => sql as string);
}

beforeEach(() => {
  mockQuery.mockReset();
  mockClientQuery.mockReset();
  mockRelease.mockReset();
  mockGetSession.mockReset();
  mockRecordAuditEvent.mockClear();
});

describe("POST /api/internal/admin/teams/[id]", () => {
  it("refuses a role that cannot manage other people's teams", async () => {
    withRole("moderator");
    const res = await transfer({ newOwnerId: 9 });
    expect(res.status).toBe(403);
    expect(mockClientQuery).not.toHaveBeenCalled();
  });

  it("refuses an admin who has not set up two-factor", async () => {
    withRole("admin", false);
    const res = await transfer({ newOwnerId: 9 });
    expect(res.status).toBe(403);
    expect(mockClientQuery).not.toHaveBeenCalled();
  });

  it("refuses a body with no member to hand the team to", async () => {
    withRole("admin");
    const res = await transfer({ newOwnerId: "nine" });
    expect(res.status).toBe(400);
    expect(mockClientQuery).not.toHaveBeenCalled();
  });

  it("swaps the roles under the team lock and writes one audit row with the change", async () => {
    withRole("admin");
    team(5);

    const res = await transfer({ newOwnerId: 9 });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      ownerId: 9,
      previousOwnerId: 5,
    });
    const run = sqls();
    expect(run[0]).toBe("BEGIN");
    expect(run[1]).toBe(
      "SELECT owner_id, name FROM teams WHERE id = $1 FOR UPDATE",
    );
    expect(run.at(-1)).toBe("COMMIT");
    expect(mockClientQuery).toHaveBeenCalledWith(
      "UPDATE team_members SET role = $3 WHERE team_id = $1 AND user_id = $2",
      [4, 9, "owner"],
    );
    expect(mockClientQuery).toHaveBeenCalledWith(
      "UPDATE team_members SET role = $3 WHERE team_id = $1 AND user_id = $2",
      [4, 5, "admin"],
    );
    expect(mockClientQuery).toHaveBeenCalledWith(
      "UPDATE teams SET owner_id = $2 WHERE id = $1",
      [4, 9],
    );
    expect(mockRecordAuditEvent).toHaveBeenCalledTimes(1);
    const [event, opts] = mockRecordAuditEvent.mock.calls[0] as [
      Record<string, unknown>,
      { client?: unknown },
    ];
    expect(event).toMatchObject({
      event: "admin_transfer_team_ownership",
      adminId: 1,
      targetUserId: 9,
    });
    expect(event.details).toContain('"Kettle Labs" (ID: 4)');
    expect(event.details).toContain("from user #5 to user #9");
    // On the transaction's client, so it commits with the swap or not at all.
    expect(opts.client).toBeDefined();
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  it("refuses someone who is not a member, and changes nothing", async () => {
    withRole("admin");
    team(5, 0);

    const res = await transfer({ newOwnerId: 9 });

    expect(res.status).toBe(400);
    expect(sqls()).toContain("ROLLBACK");
    expect(sqls()).not.toContain("COMMIT");
    expect(mockRecordAuditEvent).not.toHaveBeenCalled();
  });

  it("refuses the current owner", async () => {
    withRole("admin");
    team(9);

    const res = await transfer({ newOwnerId: 9 });

    expect(res.status).toBe(400);
    expect(sqls()).toEqual([
      "BEGIN",
      "SELECT owner_id, name FROM teams WHERE id = $1 FOR UPDATE",
      "ROLLBACK",
    ]);
  });

  it("answers 404 for a team that is gone", async () => {
    withRole("admin");
    mockClientQuery.mockResolvedValue({ rows: [], rowCount: 0 });

    const res = await transfer({ newOwnerId: 9 });

    expect(res.status).toBe(404);
    expect(mockRecordAuditEvent).not.toHaveBeenCalled();
  });
});
