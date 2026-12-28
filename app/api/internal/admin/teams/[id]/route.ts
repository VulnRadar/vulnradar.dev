import { NextResponse } from "next/server";
import pool from "@/lib/database/db";
import { ERROR_MESSAGES, TEAM_ROLES } from "@/lib/config/constants";
import { requirePermission } from "@/lib/auth/authorization";
import { STAFF_PERMISSIONS } from "@/lib/auth/permissions-client";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import { parseIdParam } from "@/lib/api/path-id";
import { parseRowId } from "@/lib/teams/parse-id";
import { getClientIp } from "@/lib/api/request-utils";
import { recordAuditEvent } from "@/lib/audit/record";

// Get team details with members
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  // Reading any tenant's team detail (owner + member emails) is the same
  // cross-tenant PII as the list route, so it needs the admin-only
  // VIEW_ALL_TEAMS grant, not a coarse moderator-tier floor -- otherwise a
  // moderator could enumerate every team by sequential id.
  const admin = await requirePermission(STAFF_PERMISSIONS.VIEW_ALL_TEAMS);
  if (!admin)
    return NextResponse.json(
      { error: ERROR_MESSAGES.FORBIDDEN },
      { status: 403 },
    );

  const { id } = await params;
  const teamId = parseIdParam(id);
  if (teamId === null)
    return NextResponse.json({ error: "Invalid team ID" }, { status: 400 });

  // Get team info
  const teamRes = await pool.query(
    `SELECT t.id, t.name, t.slug, t.created_at, t.owner_id,
       u.email as owner_email, u.name as owner_name, u.avatar_url as owner_avatar_url
     FROM teams t
     LEFT JOIN users u ON u.id = t.owner_id
     WHERE t.id = $1`,
    [teamId],
  );
  if (teamRes.rows.length === 0) {
    return NextResponse.json({ error: "Team not found" }, { status: 404 });
  }

  // Get team members
  const membersRes = await pool.query(
    `SELECT 
       tm.user_id,
       tm.role,
       tm.joined_at,
       u.email,
       u.name,
       u.avatar_url
     FROM team_members tm
     JOIN users u ON u.id = tm.user_id
     WHERE tm.team_id = $1
     ORDER BY 
       CASE tm.role 
         WHEN 'owner' THEN 1 
         WHEN 'admin' THEN 2 
         WHEN 'member' THEN 3 
         WHEN 'viewer' THEN 4 
       END,
       tm.joined_at`,
    [teamId],
  );

  return NextResponse.json({
    team: teamRes.rows[0],
    members: membersRes.rows,
  });
}

/**
 * Hand a team to one of its members (POST { newOwnerId }).
 *
 * The staff counterpart of the owner's own transfer in
 * app/api/internal/teams/route.ts, for when the owner cannot do it: their
 * account has to be deleted, and that is refused while they own a team other
 * people are in (lib/auth/team-ownership-guard.ts). Same swap: the new owner
 * gets the owner role and teams.owner_id, the old owner stays on as an admin.
 * Plan caps are not checked: this is an operator override, not something the
 * new owner asked for.
 *
 * One transaction under a row lock on the team, so a concurrent transfer,
 * team delete or account deletion cannot interleave, and the audit row
 * commits with the change or not at all.
 */
export const POST = withErrorHandling(
  async (request: Request, { params }: { params: Promise<{ id: string }> }) => {
    // MANAGE_ANY_TEAM, the grant that renames any team, rather than the
    // detail's VIEW_ALL_TEAMS, because this writes. Both are admin-only, and
    // requirePermission applies the staff two-factor rule.
    const admin = await requirePermission(STAFF_PERMISSIONS.MANAGE_ANY_TEAM);
    if (!admin)
      return NextResponse.json(
        { error: ERROR_MESSAGES.FORBIDDEN },
        { status: 403 },
      );

    const teamId = parseIdParam((await params).id);
    if (teamId === null)
      return NextResponse.json({ error: "Invalid team ID" }, { status: 400 });
    const parsed = await readJsonObject(request);
    if (!parsed.ok) return parsed.response;
    const newOwnerId = parseRowId(parsed.data.newOwnerId);
    if (newOwnerId === null)
      return NextResponse.json(
        { error: "Choose the member who should own the team." },
        { status: 400 },
      );

    const ip = (await getClientIp()) || null;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const locked = await client.query<{ owner_id: number; name: string }>(
        "SELECT owner_id, name FROM teams WHERE id = $1 FOR UPDATE",
        [teamId],
      );
      const team = locked.rows[0];
      if (!team) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: "Team not found" }, { status: 404 });
      }
      if (team.owner_id === newOwnerId) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          { error: "They already own this team. Choose another member." },
          { status: 400 },
        );
      }
      // Membership is checked under the lock: someone who left after the
      // dialog listed them is refused here rather than handed the team.
      const promoted = await client.query(
        "UPDATE team_members SET role = $3 WHERE team_id = $1 AND user_id = $2",
        [teamId, newOwnerId, TEAM_ROLES.OWNER],
      );
      if (!promoted.rowCount) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          { error: "That person is no longer a member of this team." },
          { status: 400 },
        );
      }
      await client.query(
        "UPDATE team_members SET role = $3 WHERE team_id = $1 AND user_id = $2",
        [teamId, team.owner_id, TEAM_ROLES.ADMIN],
      );
      await client.query("UPDATE teams SET owner_id = $2 WHERE id = $1", [
        teamId,
        newOwnerId,
      ]);
      await recordAuditEvent(
        {
          event: "admin_transfer_team_ownership",
          adminId: admin.userId,
          targetUserId: newOwnerId,
          details: `Transferred ownership of team "${team.name}" (ID: ${teamId}) from user #${team.owner_id} to user #${newOwnerId}. The previous owner is now an admin.`,
          ip,
        },
        { client },
      );
      await client.query("COMMIT");
      return NextResponse.json({
        success: true,
        ownerId: newOwnerId,
        previousOwnerId: team.owner_id,
      });
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  },
);
