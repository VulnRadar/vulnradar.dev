import { describe, it, expect, vi } from "vitest";
import type { PoolClient } from "pg";
import {
  findBlockingTeams,
  TeamOwnershipBlockedError,
  teamOwnershipResponse,
} from "@/lib/auth/team-ownership-guard";

/**
 * The statements the guard runs and the answer it builds from them. Which
 * team counts as blocking is decided by the SQL, so the three cases the guard
 * exists for (an owner-only team, a team with another member, a team the user
 * only belongs to) are proved against Postgres in
 * tests/integration/account-deletion-team-owner.test.ts. A faked pool would
 * answer them however it was told to.
 */
function fakeDb(owned: number[], blocking: unknown[]) {
  const query = vi.fn(async (sql: string) =>
    sql.startsWith("SELECT id FROM teams")
      ? { rows: owned.map((id) => ({ id })) }
      : { rows: blocking },
  );
  return { db: { query } as unknown as PoolClient, query };
}

describe("findBlockingTeams", () => {
  it("locks every team the user owns before it counts anyone", async () => {
    const { db, query } = fakeDb([3, 8], []);
    await findBlockingTeams(db, 11);
    const [lock, count] = query.mock.calls as unknown as [
      [string, unknown[]],
      [string, unknown[]],
    ];
    expect(lock[0]).toBe(
      "SELECT id FROM teams WHERE owner_id = $1 ORDER BY id FOR UPDATE",
    );
    expect(lock[1]).toEqual([11]);
    // The count is a second statement, so in READ COMMITTED it sees a member
    // whose join committed while the lock above was being waited for.
    expect(count[0]).toContain("FROM teams t");
    expect(count[0]).toContain("JOIN team_members m");
    expect(count[0]).toMatch(/FILTER \(WHERE m\.user_id <> \$2\) > 0/);
    expect(count[1]).toEqual([[3, 8], 11]);
  });

  it("does not count for an account that owns no team", async () => {
    const { db, query } = fakeDb([], []);
    expect(await findBlockingTeams(db, 11)).toEqual([]);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("returns the teams the count names, as the routes send them", async () => {
    const teams = [{ id: 3, name: "Kettle Labs", memberCount: 4 }];
    const { db } = fakeDb([3, 8], teams);
    expect(await findBlockingTeams(db, 11)).toEqual(teams);
  });
});

describe("the refusal", () => {
  it("carries the teams on the error", () => {
    const teams = [{ id: 3, name: "Kettle Labs", memberCount: 4 }];
    const err = new TeamOwnershipBlockedError(teams);
    expect(err).toBeInstanceOf(Error);
    expect(err.teams).toBe(teams);
  });

  it("answers 409 with the code and the teams", async () => {
    const teams = [{ id: 3, name: "Kettle Labs", memberCount: 4 }];
    const res = teamOwnershipResponse(teams);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "team_ownership", teams });
  });
});
