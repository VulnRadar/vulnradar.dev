import pool from "@/lib/database/db";
import { getUserPlanLimits } from "@/lib/billing/plan-limits";
import {
  readTeamAvatarStamps,
  teamAvatarUrl,
} from "@/lib/uploads/team-avatar-storage";

/** What GET /teams sends, also read for the page's first paint. */
export async function listMyTeams(userId: number) {
  // The owner columns are joined in rather than left out: components/teams/
  // teams-list.tsx renders owner_name/owner_email/owner_avatar_url on every
  // row, and with none of them selected each row read "owned by undefined"
  // over a "?" placeholder. LEFT JOIN, not JOIN, so a team can never drop out
  // of somebody's list because of a problem with its owner row.
  const result = await pool.query<{
    id: number;
    name: string;
    slug: string;
    owner_id: number;
    owner_name: string | null;
    owner_email: string | null;
    owner_avatar_url: string | null;
    created_at: Date;
    role: string;
    member_count: number;
  }>(
    `SELECT t.id, t.name, t.slug, t.owner_id, t.created_at, tm.role,
       u.name AS owner_name, u.email AS owner_email,
       u.avatar_url AS owner_avatar_url,
       (SELECT COUNT(*)::int FROM team_members tm2 WHERE tm2.team_id = t.id) as member_count
     FROM teams t
     JOIN team_members tm ON tm.team_id = t.id AND tm.user_id = $1
     LEFT JOIN users u ON u.id = t.owner_id
     ORDER BY t.name`,
    [userId],
  );

  // Team pictures live in team_avatars (BYTEA in Postgres, the one image
  // mechanism this app has) and are served from /api/v3/teams/avatar/[teamId].
  // There is no teams.avatar_url column to select here: the row's own
  // updated_at is what builds the URL, so the two cannot disagree about
  // whether a team has a picture. See lib/uploads/team-avatar-storage.ts.
  const avatarStamps = await readTeamAvatarStamps(
    result.rows.map((row) => row.id),
  );
  const teams = result.rows.map((row) => ({
    ...row,
    avatar_url: teamAvatarUrl(row.id, avatarStamps.get(row.id) ?? null),
  }));

  // The caller's own plan caps: how many teams they can own and how many
  // seats a team can hold. The create dialog uses teamMembers to cap the
  // first-run invite rows. null means billing is off (unlimited); the client
  // treats that as "no cap". -1 is the plan's own "unlimited" sentinel.
  const planLimits = await getUserPlanLimits(userId);

  return {
    teams,
    limits: planLimits
      ? { teams: planLimits.teams, teamMembers: planLimits.teamMembers }
      : null,
  };
}

/** The caller's own pending invitations, as GET /teams/invitations lists them. */
export async function listMyInvitations(userId: number) {
  // email_verified_at, not just email: the same boundary POST
  // /api/v3/teams/accept-invite enforces. An account can point itself at any
  // unclaimed address (PATCH /api/v3/auth/update) and keep its session, so
  // listing by users.email alone would show a stranger's pending invites --
  // team name and inviter name included -- to whoever typed that address in.
  // An unverified account simply has no invitations to show yet.
  const userRes = await pool.query(
    "SELECT email, email_verified_at FROM users WHERE id = $1",
    [userId],
  );
  const email = userRes.rows[0]?.email;
  if (!email || !userRes.rows[0]?.email_verified_at) return [];

  // LOWER on both sides, as the unique index on users compares: an invite is
  // written lowercased, while the account's address can still hold the
  // capitals it was saved with, and `=` hid every invite from such an account.
  const invites = await pool.query(
    `SELECT ti.id, ti.role, ti.created_at, ti.expires_at,
            t.name AS team_name,
            inviter.name AS invited_by_name
     FROM team_invites ti
     JOIN teams t ON t.id = ti.team_id
     LEFT JOIN users inviter ON inviter.id = ti.invited_by
     WHERE LOWER(ti.email) = LOWER($1) AND ti.accepted_at IS NULL AND ti.expires_at > NOW()
     ORDER BY ti.created_at DESC`,
    [email],
  );

  return invites.rows;
}
