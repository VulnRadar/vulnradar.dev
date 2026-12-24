import { getSetting } from "@/lib/config/runtime-config";
import pool from "@/lib/database/db";
import { listMyInvitations, listMyTeams } from "@/lib/teams/my-teams";

/** What decides the shape of /teams: who is invited, what each team holds. */
export async function loadTeamsSeed(userId: number) {
  if (!(await getSetting("FEATURE_TEAMS"))) return null;
  const [list, invitations, members, invites] = await Promise.all([
    listMyTeams(userId),
    listMyInvitations(userId),
    pool.query<{
      team_id: number;
      user_id: number;
      role: string;
      name: string;
      email: string;
    }>(
      `SELECT tm.team_id, tm.user_id, tm.role, u.name, u.email
         FROM team_members tm JOIN users u ON u.id = tm.user_id
        WHERE tm.team_id IN (SELECT team_id FROM team_members WHERE user_id = $1) ORDER BY tm.role, u.name`,
      [userId],
    ),
    pool.query<{ team_id: number; pending: number }>(
      `SELECT team_id, COUNT(*)::int AS pending FROM team_invites
        WHERE team_id IN (SELECT team_id FROM team_members WHERE user_id = $1) AND accepted_at IS NULL AND expires_at > NOW()
        GROUP BY team_id`,
      [userId],
    ),
  ]);
  // The shape the APIs send: dates as strings.
  return JSON.parse(
    JSON.stringify({
      userId,
      ...list,
      invitations,
      members: members.rows,
      invites: invites.rows,
    }),
  ) as {
    userId: number;
    teams: import("@/components/teams/teams-types").Team[];
    limits: { teams: number; teamMembers: number } | null;
    invitations: import("@/components/teams/teams-types").TeamInvitation[];
    members: typeof members.rows;
    invites: typeof invites.rows;
  };
}

export type TeamsSeedData = NonNullable<
  Awaited<ReturnType<typeof loadTeamsSeed>>
>;
