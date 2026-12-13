import { NextResponse } from "next/server";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import { getSession } from "@/lib/auth";
import pool from "@/lib/database/db";
import {
  ERROR_MESSAGES,
  TEAM_ROLES,
  hasTeamPermission,
} from "@/lib/config/constants";
import { getSetting } from "@/lib/config/runtime-config";
import {
  getUserPlanLimits,
  withinPlanLimit,
  planLimitMessage,
} from "@/lib/billing/plan-limits";
import { teamsDisabledResponse } from "@/lib/teams/feature-gate";
import { parseRowId } from "@/lib/teams/parse-id";
import { recordTeamAudit, teamAuditLabel } from "@/lib/teams/team-audit";
import { logAction } from "@/lib/auth/authorization";
import { sendNotificationEmail } from "@/lib/notifications/notifications";
import {
  sendEmail,
  teamDeletedEmail,
  teamOwnershipTransferredEmail,
} from "@/lib/email/email";
import {
  normalizeLocale,
  resolveRecipientLocale,
} from "@/lib/i18n/recipient-locale";
import type { Locale } from "@/lib/i18n/config";
import { pluralize } from "@/lib/ui/plural";
import {
  deleteTeamAvatarFile,
  readTeamAvatarStamps,
  saveTeamAvatarFile,
  teamAvatarUrl,
} from "@/lib/uploads/team-avatar-storage";

// List user's teams
export const GET = withErrorHandling(async () => {
  const session = await getSession();
  if (!session)
    return NextResponse.json(
      { error: ERROR_MESSAGES.UNAUTHORIZED },
      { status: 401 },
    );

  const gate = await teamsDisabledResponse();
  if (gate) return gate;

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
    [session.userId],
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
  const planLimits = await getUserPlanLimits(session.userId);

  return NextResponse.json({
    teams,
    limits: planLimits
      ? { teams: planLimits.teams, teamMembers: planLimits.teamMembers }
      : null,
  });
});

// Create a new team
export const POST = withErrorHandling(async (request: Request) => {
  const session = await getSession();
  if (!session)
    return NextResponse.json(
      { error: ERROR_MESSAGES.UNAUTHORIZED },
      { status: 401 },
    );

  const gate = await teamsDisabledResponse();
  if (gate) return gate;

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const { name } = parsed.data;
  const maxTeamNameLength = await getSetting("MAX_TEAM_NAME_LENGTH");
  if (
    !name ||
    typeof name !== "string" ||
    name.trim().length < 2 ||
    name.trim().length > maxTeamNameLength
  ) {
    return NextResponse.json(
      { error: `Team name must be 2-${maxTeamNameLength} characters.` },
      { status: 400 },
    );
  }

  const countRes = await pool.query(
    `SELECT COUNT(*) as cnt FROM team_members WHERE user_id = $1 AND role = $2`,
    [session.userId, TEAM_ROLES.OWNER],
  );
  const planLimits = await getUserPlanLimits(session.userId);
  if (
    planLimits &&
    !withinPlanLimit(Number(countRes.rows[0].cnt), planLimits.teams)
  ) {
    return NextResponse.json(
      { error: planLimitMessage("Teams", planLimits.teams) },
      { status: 400 },
    );
  }

  const teamCap =
    planLimits && planLimits.teams !== -1 ? planLimits.teams : null;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // The count above is outside this transaction and READ COMMITTED does
    // not make it atomic with the writes below, so two creates issued at
    // once both read the same number and both commit, putting the account
    // over its plan's team cap. A guarded INSERT is not enough on its own
    // here either: inside a transaction the sibling's uncommitted
    // team_members row is invisible, so both guards would still pass.
    //
    // Serializing per user is what actually closes it, the same way
    // reserveConcurrentScanSlot does for scan slots. Transaction-scoped, so
    // it releases on COMMIT or ROLLBACK without a separate unlock, and keyed
    // on the user so two people creating teams never wait on each other.
    if (teamCap !== null) {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        `team-create:${session.userId}`,
      ]);
      const guardRes = await client.query<{ cnt: string }>(
        `SELECT COUNT(*) AS cnt FROM team_members WHERE user_id = $1 AND role = $2`,
        [session.userId, TEAM_ROLES.OWNER],
      );
      if (Number(guardRes.rows[0].cnt) >= teamCap) {
        // Rolled back explicitly rather than thrown: the catch below answers
        // 500 "Failed to create team", and a plan cap is not a server error.
        await client.query("ROLLBACK");
        return NextResponse.json(
          { error: planLimitMessage("Teams", planLimits?.teams ?? 0) },
          { status: 400 },
        );
      }
    }
    const slug =
      name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") +
      "-" +
      Date.now().toString(36);
    const teamRes = await client.query(
      "INSERT INTO teams (name, slug, owner_id) VALUES ($1, $2, $3) RETURNING id, name, slug, created_at",
      [name.trim(), slug, session.userId],
    );
    const team = teamRes.rows[0];
    await client.query(
      "INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, $3)",
      [team.id, session.userId, TEAM_ROLES.OWNER],
    );
    await client.query("COMMIT");
    return NextResponse.json({
      team: { ...team, role: TEAM_ROLES.OWNER, member_count: 1 },
    });
  } catch {
    await client.query("ROLLBACK");
    return NextResponse.json(
      { error: "Failed to create team." },
      { status: 500 },
    );
  } finally {
    client.release();
  }
});

// Update a team: rename it, set its picture, or clear its picture.
//
// The avatar arrives the same way a user's does on PATCH /api/v3/auth/update:
// a `data:image/png;base64,...` (or jpeg) URL produced by ImageCropDialog,
// validated by lib/uploads/avatar.ts (MIME allowlist, magic bytes, size cap)
// and stored as bytes in Postgres. "" clears it. Deliberately the same
// endpoint as the rename rather than a route of its own, mirroring the user
// path, where one PATCH carries name, email and avatar together.
export const PATCH = withErrorHandling(async (request: Request) => {
  const session = await getSession();
  if (!session)
    return NextResponse.json(
      { error: ERROR_MESSAGES.UNAUTHORIZED },
      { status: 401 },
    );

  const gate = await teamsDisabledResponse();
  if (gate) return gate;

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const { teamId: rawTeamId, name, avatarUrl } = parsed.data;
  const wantsRename = name !== undefined;
  const wantsAvatar = typeof avatarUrl === "string";

  if (parsed.data.newOwnerId !== undefined) {
    // A transfer is its own request. Folding a rename into it would make one
    // permission check (owner) stand in for another (manage_team) and leave a
    // half-applied answer when one of the two is refused.
    if (wantsRename || wantsAvatar) {
      return NextResponse.json(
        { error: "Transfer ownership on its own, without other changes." },
        { status: 400 },
      );
    }
    const teamId = parseRowId(rawTeamId);
    const newOwnerId = parseRowId(parsed.data.newOwnerId);
    if (teamId === null || newOwnerId === null) {
      return NextResponse.json(
        { error: "teamId and newOwnerId must be whole numbers." },
        { status: 400 },
      );
    }
    return transferOwnership(session.userId, teamId, newOwnerId);
  }

  if (!rawTeamId || (!wantsRename && !wantsAvatar)) {
    return NextResponse.json({ error: "Nothing to update." }, { status: 400 });
  }
  const teamId = parseRowId(rawTeamId);
  if (teamId === null) {
    return NextResponse.json(
      { error: "teamId must be a whole number." },
      { status: 400 },
    );
  }

  const maxTeamNameLength = await getSetting("MAX_TEAM_NAME_LENGTH");
  if (
    wantsRename &&
    (!name ||
      typeof name !== "string" ||
      name.trim().length < 2 ||
      name.trim().length > maxTeamNameLength)
  ) {
    return NextResponse.json(
      { error: `Team name must be 2-${maxTeamNameLength} characters.` },
      { status: 400 },
    );
  }

  // owner/admin/manager/operator all hold "manage_team" -- see
  // TEAM_ROLE_PERMISSIONS in lib/config/constants.ts. The same permission
  // covers the picture: it is the team's public face inside the app, so
  // changing it is exactly as consequential as renaming it, and a plain
  // member or viewer must not be able to. The current name comes along for the
  // audit row below, the one place the old name survives a rename.
  const memberRes = await pool.query<{ role: string; team_name: string }>(
    `SELECT tm.role, t.name AS team_name
       FROM team_members tm JOIN teams t ON t.id = tm.team_id
      WHERE tm.team_id = $1 AND tm.user_id = $2`,
    [teamId, session.userId],
  );
  if (
    memberRes.rows.length === 0 ||
    !hasTeamPermission(memberRes.rows[0].role, "manage_team")
  ) {
    return NextResponse.json(
      { error: "You don't have permission to change this team." },
      { status: 403 },
    );
  }

  let storedAvatarUrl: string | null = null;
  if (wantsAvatar) {
    if (avatarUrl === "") {
      await deleteTeamAvatarFile(teamId);
    } else {
      const { validateAvatarDataUrl } = await import("@/lib/uploads/avatar");
      const result = validateAvatarDataUrl(avatarUrl);
      if (!result.valid) {
        return NextResponse.json({ error: result.reason }, { status: 400 });
      }
      storedAvatarUrl = await saveTeamAvatarFile(
        teamId,
        result.mime,
        result.bytes,
      );
    }
  }

  if (wantsRename) {
    const renamed = await pool.query(
      "UPDATE teams SET name = $1 WHERE id = $2",
      [name.trim(), teamId],
    );
    const previousName = memberRes.rows[0].team_name;
    if (renamed.rowCount && previousName !== name.trim()) {
      await recordTeamAudit((ip) =>
        logAction(
          session.userId,
          null,
          "team.renamed",
          `Renamed team ${teamAuditLabel(teamId, previousName)} to "${name.trim()}".`,
          ip,
        ),
      );
    }
  }

  return NextResponse.json({
    success: true,
    ...(wantsRename ? { name: name.trim() } : {}),
    // Present only when the caller touched the picture, and null when they
    // cleared it, so the client can tell "unchanged" from "removed".
    ...(wantsAvatar ? { avatarUrl: storedAvatarUrl } : {}),
  });
});

// Delete a team
export const DELETE = withErrorHandling(async (request: Request) => {
  const session = await getSession();
  if (!session)
    return NextResponse.json(
      { error: ERROR_MESSAGES.UNAUTHORIZED },
      { status: 401 },
    );

  const gate = await teamsDisabledResponse();
  if (gate) return gate;

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const { teamId: rawTeamId } = parsed.data;
  if (!rawTeamId)
    return NextResponse.json({ error: "teamId required." }, { status: 400 });
  const teamId = parseRowId(rawTeamId);
  if (teamId === null)
    return NextResponse.json(
      { error: "teamId must be a whole number." },
      { status: 400 },
    );

  // "delete_team" is owner-only -- deleting is a strictly bigger blast
  // radius than renaming, so it's its own permission, not folded into
  // "manage_team" (which admin/manager/operator also hold).
  const memberRes = await pool.query(
    "SELECT role FROM team_members WHERE team_id = $1 AND user_id = $2",
    [teamId, session.userId],
  );
  if (
    memberRes.rows.length === 0 ||
    !hasTeamPermission(memberRes.rows[0].role, "delete_team")
  ) {
    return NextResponse.json(
      { error: "Only team owners can delete teams." },
      { status: 403 },
    );
  }

  // team_members and team_invites both FK teams(id) ON DELETE CASCADE, so a
  // single delete removes them atomically. The prior three separate autocommit
  // deletes could leave a partial state if the process died between them (and
  // the first two were redundant with the cascade anyway).
  // Read the roster BEFORE the cascade, because after it there is nobody left
  // to tell. Removing one member emails them; removing all of them by deleting
  // the team told none of them, so a member's shared scans simply stopped
  // being there one day.
  let roster: { user_id: number; email: string; team_name: string }[] = [];
  try {
    const res = await pool.query<{
      user_id: number;
      email: string;
      team_name: string;
    }>(
      `SELECT tm.user_id, u.email, t.name AS team_name
         FROM team_members tm
         JOIN users u ON u.id = tm.user_id
         JOIN teams t ON t.id = tm.team_id
        WHERE tm.team_id = $1 AND tm.user_id <> $2`,
      [teamId, session.userId],
    );
    roster = res.rows ?? [];
  } catch (err) {
    // Losing the roster costs the members an email. Failing the delete because
    // of it would cost the owner the operation they asked for, which is the
    // worse trade every time.
    console.error("Failed to read team roster for deletion notices:", err);
  }

  const deleted = await pool.query<{ name: string }>(
    "DELETE FROM teams WHERE id = $1 RETURNING name",
    [teamId],
  );
  if (deleted.rows.length > 0) {
    await recordTeamAudit((ip) =>
      logAction(
        session.userId,
        null,
        "team.deleted",
        `Deleted team ${teamAuditLabel(teamId, deleted.rows[0].name)}.`,
        ip,
      ),
    );
  }

  void (async () => {
    for (const member of roster) {
      try {
        await sendNotificationEmail({
          userId: member.user_id,
          userEmail: member.email,
          type: "team_changes",
          emailContent: await teamDeletedEmail(
            await resolveRecipientLocale({ userId: member.user_id }),
            member.team_name,
          ),
        });
      } catch (err) {
        console.error("Failed to send team deleted notice:", err);
      }
    }
  })();

  return NextResponse.json({ success: true });
});

const NOT_A_MEMBER =
  "That person is not on this team. Ownership can only go to a member.";

/**
 * PATCH /api/v3/teams { teamId, newOwnerId }: hand the team to another member.
 *
 * Owners could not leave and there was no way to give a team away, so the
 * members route sent them to support and the only way out was deleting the
 * team for everyone on it (ux-flows-7, owner decision D7).
 *
 * Owner only, and only to someone already on the team: ownership is the right
 * to delete the team, and it is never handed to a stranger or minted through an
 * invite. The new owner's plan is checked, because from here on the seat cap
 * and the owned-team cap come from it (the invite path already reads the cap
 * from the owner, not the inviter). The old owner stays on as an admin rather
 * than being dropped, so the person who built the team keeps working in it.
 *
 * The three writes are one transaction under a row lock on the team, so two
 * transfers, or a transfer racing a delete, cannot leave a team with two
 * owners or with teams.owner_id naming someone who is not its owner.
 */
async function transferOwnership(
  callerId: number,
  teamId: number,
  newOwnerId: number,
): Promise<NextResponse> {
  const callerRes = await pool.query<{ role: string; team_name: string }>(
    `SELECT tm.role, t.name AS team_name
       FROM team_members tm JOIN teams t ON t.id = tm.team_id
      WHERE tm.team_id = $1 AND tm.user_id = $2`,
    [teamId, callerId],
  );
  const caller = callerRes.rows[0];
  if (!caller || caller.role !== TEAM_ROLES.OWNER) {
    return NextResponse.json(
      { error: "Only the team's owner can transfer ownership." },
      { status: 403 },
    );
  }
  if (newOwnerId === callerId) {
    return NextResponse.json(
      { error: "You already own this team. Choose another member." },
      { status: 400 },
    );
  }

  const targetRes = await pool.query<{
    role: string;
    email: string;
    name: string | null;
  }>(
    `SELECT tm.role, u.email, u.name
       FROM team_members tm JOIN users u ON u.id = tm.user_id
      WHERE tm.team_id = $1 AND tm.user_id = $2`,
    [teamId, newOwnerId],
  );
  const target = targetRes.rows[0];
  if (!target) {
    return NextResponse.json({ error: NOT_A_MEMBER }, { status: 400 });
  }
  const targetName = target.name?.trim() || null;
  const targetLabel = targetName ?? target.email;

  // null: billing is off, so there is no cap to check.
  const limits = await getUserPlanLimits(newOwnerId);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const locked = await client.query<{ owner_id: number }>(
      "SELECT owner_id FROM teams WHERE id = $1 FOR UPDATE",
      [teamId],
    );
    if (locked.rows[0]?.owner_id !== callerId) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        {
          error:
            "This team's ownership changed while you were choosing. Reload the team and try again.",
        },
        { status: 409 },
      );
    }

    // The owned-team count, under the per-user lock POST takes before it
    // counts, so the target creating a team, or a second team being handed
    // to them, at the same moment cannot both pass a count read before the
    // other committed and leave them over the cap.
    if (limits && limits.teams !== -1) {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        `team-create:${newOwnerId}`,
      ]);
      const owned = await client.query<{ cnt: string }>(
        `SELECT COUNT(*) AS cnt FROM team_members WHERE user_id = $1 AND role = $2`,
        [newOwnerId, TEAM_ROLES.OWNER],
      );
      if (!withinPlanLimit(Number(owned.rows[0]?.cnt ?? 0), limits.teams)) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          {
            error:
              limits.teams === 0
                ? `${targetLabel}'s plan does not include teams, so they cannot own this one.`
                : `${targetLabel}'s plan allows them to own ${pluralize(limits.teams, "team")}, and they already do.`,
          },
          { status: 409 },
        );
      }
    }

    // Counted the way the invite path counts a seat, members plus live
    // invites, because an invite accepted tomorrow takes a seat on the new
    // owner's plan. Inside the lock, so it is the count the transfer commits
    // against.
    if (limits && limits.teamMembers !== -1) {
      const seatRes = await client.query<{ seats: number }>(
        `SELECT
           (SELECT COUNT(*)::int FROM team_members WHERE team_id = $1) +
           (SELECT COUNT(*)::int FROM team_invites
              WHERE team_id = $1 AND accepted_at IS NULL AND expires_at > NOW()) AS seats`,
        [teamId],
      );
      const seats = Number(seatRes.rows[0]?.seats ?? 0);
      if (seats > limits.teamMembers) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          {
            error: `${targetLabel}'s plan allows ${pluralize(limits.teamMembers, "team member")}, and this team has ${seats} counting pending invites. Remove members or withdraw invites first, or ask them to upgrade.`,
          },
          { status: 409 },
        );
      }
    }

    const promoted = await client.query(
      "UPDATE team_members SET role = $3 WHERE team_id = $1 AND user_id = $2",
      [teamId, newOwnerId, TEAM_ROLES.OWNER],
    );
    if (!promoted.rowCount) {
      // They left between the read above and the lock.
      await client.query("ROLLBACK");
      return NextResponse.json({ error: NOT_A_MEMBER }, { status: 400 });
    }
    await client.query(
      "UPDATE team_members SET role = $3 WHERE team_id = $1 AND user_id = $2",
      [teamId, callerId, TEAM_ROLES.ADMIN],
    );
    await client.query("UPDATE teams SET owner_id = $2 WHERE id = $1", [
      teamId,
      newOwnerId,
    ]);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Team ownership transfer failed:", err);
    return NextResponse.json(
      { error: "Failed to transfer ownership." },
      { status: 500 },
    );
  } finally {
    client.release();
  }

  await recordTeamAudit((ip) =>
    logAction(
      callerId,
      newOwnerId,
      "team.ownership_transferred",
      `Transferred ownership of team ${teamAuditLabel(teamId, caller.team_name)} to ${targetName ? `${targetName} (${target.email})` : target.email}. The previous owner is now an admin.`,
      ip,
    ),
  );

  // After the response, and unable to undo it: the transfer has committed.
  setImmediate(() => {
    void notifyOwnershipTransfer(
      callerId,
      caller.team_name,
      target.email,
      targetLabel,
    );
  });

  return NextResponse.json({
    success: true,
    ownerId: newOwnerId,
    role: TEAM_ROLES.ADMIN,
  });
}

/** Both owners hear about it, each from their own side. Best-effort. */
async function notifyOwnershipTransfer(
  previousOwnerId: number,
  teamName: string,
  newOwnerEmail: string,
  newOwnerLabel: string,
): Promise<void> {
  try {
    const res = await pool.query<{
      email: string;
      name: string | null;
      locale: string | null;
    }>("SELECT email, name, locale FROM users WHERE id = $1", [
      previousOwnerId,
    ]);
    const previous = res.rows[0];
    const previousLabel =
      previous?.name?.trim() || previous?.email || "The previous owner";
    const mails: {
      to: string;
      recipient: "new" | "previous";
      locale: Locale;
    }[] = [
      {
        to: newOwnerEmail,
        recipient: "new",
        locale: await resolveRecipientLocale({ email: newOwnerEmail }),
      },
    ];
    if (previous?.email) {
      mails.push({
        to: previous.email,
        recipient: "previous",
        locale: normalizeLocale(previous.locale),
      });
    }
    await Promise.all(
      mails.map(async ({ to, recipient, locale }) =>
        sendEmail({
          to,
          ...(await teamOwnershipTransferredEmail(locale, {
            teamName,
            previousOwner: previousLabel,
            newOwner: newOwnerLabel,
            recipient,
          })),
        }).catch((err: unknown) =>
          console.error("Team ownership transfer email failed:", err),
        ),
      ),
    );
  } catch (err) {
    console.error("Team ownership transfer emails failed:", err);
  }
}
