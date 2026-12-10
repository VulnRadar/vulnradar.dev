import { NextResponse } from "next/server";
import type { Pool, PoolClient } from "pg";

/** A team that keeps its owner's account from being deleted. */
export interface BlockingTeam {
  id: number;
  name: string;
  /** Everyone in the team, the owner included. */
  memberCount: number;
}

/**
 * Deleting an account used to delete every team it owned, and with it the
 * membership and the shared scans of everyone else in that team. The deletion
 * now stops until each such team has been handed on or deleted on purpose.
 */
export class TeamOwnershipBlockedError extends Error {
  constructor(readonly teams: BlockingTeam[]) {
    super("The account owns a team that other people are in.");
    this.name = "TeamOwnershipBlockedError";
  }
}

/**
 * The teams this user owns that have at least one other member.
 *
 * Two statements on purpose. The first locks every team the user owns, so a
 * join (its team_members insert takes FOR KEY SHARE on the team row through
 * the foreign key) waits for the caller's transaction. The second counts in a
 * fresh snapshot, taken after the lock was granted, so a member who joined
 * before the lock is counted and blocks the delete, and one who tries after
 * finds the team gone. A single statement would count from the snapshot it
 * started with and miss the member it had just waited for.
 *
 * Outside a transaction (a pre-check, the admin record) the lock ends with the
 * statement, which is harmless: the answer is advisory there.
 */
export async function findBlockingTeams(
  db: Pool | PoolClient,
  userId: number,
): Promise<BlockingTeam[]> {
  const owned = await db.query<{ id: number }>(
    "SELECT id FROM teams WHERE owner_id = $1 ORDER BY id FOR UPDATE",
    [userId],
  );
  if (owned.rows.length === 0) return [];
  const { rows } = await db.query<BlockingTeam>(
    `SELECT t.id, t.name, COUNT(m.id)::int AS "memberCount"
       FROM teams t
       JOIN team_members m ON m.team_id = t.id
      WHERE t.id = ANY($1::int[])
      GROUP BY t.id, t.name
     HAVING COUNT(*) FILTER (WHERE m.user_id <> $2) > 0
      ORDER BY t.name, t.id`,
    [owned.rows.map((r) => r.id), userId],
  );
  return rows;
}

/** What both delete routes answer while a team holds the deletion back. */
export function teamOwnershipResponse(teams: BlockingTeam[]): NextResponse {
  return NextResponse.json({ error: "team_ownership", teams }, { status: 409 });
}
