import { beforeEach, expect, it, vi } from "vitest";
import pool from "@/lib/database/db";
import { describeIntegration, createUser, createTeam } from "./_db";

/**
 * Deleting an account that owns a team, against the real schema.
 *
 * deleteUserAccountData ran DELETE FROM teams WHERE owner_id = $1, and
 * teams.owner_id cascades besides, so deleting the owner deleted the team and
 * every other member's place in it. The guard now refuses while an owned team
 * has another member. Which teams count, whether the refusal leaves every row
 * where it was, and what the row lock does to a member joining at the same
 * moment are all Postgres's answers, so they are asked here and not of a
 * faked pool.
 */

vi.mock("server-only", () => ({}));

const mockGetSession = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, getSession: () => mockGetSession() };
});
vi.mock("@/lib/api/request-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/request-utils")>()),
  getClientIp: async () => "203.0.113.7",
}));

const { deleteUserAccountData } = await import("@/lib/auth/account-deletion");
const { findBlockingTeams, TeamOwnershipBlockedError } =
  await import("@/lib/auth/team-ownership-guard");
const { hashPassword } = await import("@/lib/auth/password-hash");
const deleteRoute = await import("@/app/api/internal/account/delete/route");
const adminTeamRoute =
  await import("@/app/api/internal/admin/teams/[id]/route");

async function join(teamId: number, userId: number, role: string) {
  await pool.query(
    "INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, $3)",
    [teamId, userId, role],
  );
}

/** A team owned by `ownerId`, with the owner's own membership row. */
async function ownedTeam(ownerId: number) {
  const teamId = await createTeam(ownerId);
  await join(teamId, ownerId, "owner");
  return teamId;
}

async function exists(table: string, id: number) {
  const { rows } = await pool.query<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM ${table} WHERE id = $1`,
    [id],
  );
  return rows[0].n === 1;
}

async function membersOf(teamId: number) {
  const { rows } = await pool.query<{ user_id: number; role: string }>(
    "SELECT user_id, role FROM team_members WHERE team_id = $1 ORDER BY user_id",
    [teamId],
  );
  return rows;
}

/** Run the deletion the way both routes do, in a transaction of its own. */
async function deleteAccount(userId: number) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await deleteUserAccountData(client, userId);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

describeIntegration("deleting an account that owns a team", () => {
  beforeEach(() => {
    mockGetSession.mockReset();
  });

  it("counts only owned teams with someone else in them", async () => {
    const owner = await createUser();
    const other = await createUser();
    const solo = await ownedTeam(owner.id);
    const shared = await ownedTeam(owner.id);
    await join(shared, other.id, "member");
    // A team the user is only a member of never holds their deletion back.
    const theirs = await ownedTeam(other.id);
    await join(theirs, owner.id, "admin");

    const blocking = await findBlockingTeams(pool, owner.id);

    expect(blocking).toEqual([
      { id: shared, name: "Integration Team", memberCount: 2 },
    ]);
    expect(blocking.map((t) => t.id)).not.toContain(solo);
    expect(await findBlockingTeams(pool, other.id)).toEqual([
      { id: theirs, name: "Integration Team", memberCount: 2 },
    ]);
  });

  it("refuses with 409 and leaves every row where it was", async () => {
    const password = "correct horse battery staple 9!";
    const owner = await createUser();
    await pool.query("UPDATE users SET password_hash = $2 WHERE id = $1", [
      owner.id,
      await hashPassword(password),
    ]);
    const member = await createUser();
    const teamId = await ownedTeam(owner.id);
    await join(teamId, member.id, "member");
    mockGetSession.mockResolvedValue({ userId: owner.id });

    const listed = await deleteRoute.GET();
    expect(await listed.json()).toEqual({
      teams: [{ id: teamId, name: "Integration Team", memberCount: 2 }],
    });

    const res = await deleteRoute.POST(
      new Request("http://localhost/api/internal/account/delete", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ currentPassword: password }),
      }),
    );

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "team_ownership",
      teams: [{ id: teamId, name: "Integration Team", memberCount: 2 }],
    });
    expect(await exists("users", owner.id)).toBe(true);
    expect(await exists("teams", teamId)).toBe(true);
    expect(await membersOf(teamId)).toHaveLength(2);
  }, 20000);

  it("refuses inside the transaction too, before any DELETE runs", async () => {
    const owner = await createUser();
    const member = await createUser();
    const teamId = await ownedTeam(owner.id);
    await join(teamId, member.id, "member");

    const err = await deleteAccount(owner.id).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(TeamOwnershipBlockedError);
    expect(await exists("users", owner.id)).toBe(true);
    expect(await membersOf(teamId)).toHaveLength(2);
  });

  it("deletes a team only its owner is in along with the account", async () => {
    const owner = await createUser();
    const teamId = await ownedTeam(owner.id);

    await deleteAccount(owner.id);

    expect(await exists("users", owner.id)).toBe(false);
    expect(await exists("teams", teamId)).toBe(false);
  });

  it("makes a member who joins during the delete wait, then find the team gone", async () => {
    const owner = await createUser();
    const joiner = await createUser();
    const teamId = await ownedTeam(owner.id);

    const a = await pool.connect();
    const b = await pool.connect();
    try {
      await a.query("BEGIN");
      // Up to and through the guard: the owner's teams are locked, nobody else
      // is in them yet.
      expect(await findBlockingTeams(a, owner.id)).toEqual([]);
      const { rows: pidRows } = await b.query<{ pid: number }>(
        "SELECT pg_backend_pid() AS pid",
      );
      const bPid = pidRows[0].pid;

      const joining = b
        .query(
          "INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, 'member')",
          [teamId, joiner.id],
        )
        .then(
          () => null,
          (e: { code?: string }) => e,
        );

      // The insert's foreign-key check needs FOR KEY SHARE on the team row,
      // which the guard's FOR UPDATE holds. Wait until B is really blocked on
      // it, so the commit below is known to land first.
      let waiting = false;
      for (let i = 0; i < 100 && !waiting; i++) {
        const { rows } = await pool.query<{ n: number }>(
          "SELECT COUNT(*)::int AS n FROM pg_stat_activity WHERE pid = $1 AND wait_event_type = 'Lock'",
          [bPid],
        );
        waiting = rows[0].n === 1;
        if (!waiting) await new Promise((r) => setTimeout(r, 50));
      }
      expect(waiting).toBe(true);

      await deleteUserAccountData(a, owner.id);
      await a.query("COMMIT");

      const failure = await joining;
      // 23503: the team it pointed at is gone. Never a member row left
      // pointing at a deleted team.
      expect(failure?.code).toBe("23503");
      expect(await exists("teams", teamId)).toBe(false);
      expect(await membersOf(teamId)).toEqual([]);
    } finally {
      await a.query("ROLLBACK").catch(() => {});
      a.release();
      b.release();
    }
  }, 20000);

  it("lets staff hand the team on, after which the old owner can be deleted", async () => {
    const staff = await createUser({ role: "admin" });
    await pool.query("UPDATE users SET totp_enabled = TRUE WHERE id = $1", [
      staff.id,
    ]);
    const owner = await createUser();
    const member = await createUser();
    const teamId = await ownedTeam(owner.id);
    await join(teamId, member.id, "member");
    mockGetSession.mockResolvedValue({ userId: staff.id });

    const res = await adminTeamRoute.POST(
      new Request(`http://localhost/api/internal/admin/teams/${teamId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ newOwnerId: member.id }),
      }),
      { params: Promise.resolve({ id: String(teamId) }) },
    );

    expect(res.status).toBe(200);
    const { rows: teamRows } = await pool.query<{ owner_id: number }>(
      "SELECT owner_id FROM teams WHERE id = $1",
      [teamId],
    );
    expect(teamRows[0].owner_id).toBe(member.id);
    expect(await membersOf(teamId)).toEqual(
      [
        { user_id: owner.id, role: "admin" },
        { user_id: member.id, role: "owner" },
      ].sort((x, y) => x.user_id - y.user_id),
    );
    const { rows: audit } = await pool.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM admin_audit_log
        WHERE action = 'admin_transfer_team_ownership' AND target_user_id = $1`,
      [member.id],
    );
    expect(audit[0].n).toBe(1);

    expect(await findBlockingTeams(pool, owner.id)).toEqual([]);
    await deleteAccount(owner.id);
    expect(await exists("users", owner.id)).toBe(false);
    expect(await exists("teams", teamId)).toBe(true);
    expect(await membersOf(teamId)).toEqual([
      { user_id: member.id, role: "owner" },
    ]);
  }, 20000);
});
