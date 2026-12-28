import { NextResponse } from "next/server";
import crypto from "crypto";
import { getSession } from "@/lib/auth";
import pool from "@/lib/database/db";
import {
  sendEmail,
  teamInviteEmail,
  teamMemberRemovedEmail,
  teamRoleChangedEmail,
} from "@/lib/email/email";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";
import { sendNotificationEmail } from "@/lib/notifications/notifications";
import {
  ERROR_MESSAGES,
  TEAM_ROLES,
  TEAM_ROLE_INVITE_LABELS,
  hasTeamPermission,
  canAssignTeamRole,
} from "@/lib/config/constants";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limiting/rate-limit";
import { getSetting } from "@/lib/config/runtime-config";
import { secretLinkAppUrl } from "@/lib/config/server-app-url";
import { getClientIp } from "@/lib/api/request-utils";
import { logAction } from "@/lib/auth/authorization";
import { createUserNotification } from "@/lib/notifications/user-notifications";
import {
  getUserPlanLimits,
  withinPlanLimit,
  planLimitMessage,
} from "@/lib/billing/plan-limits";
import { teamsDisabledResponse } from "@/lib/teams/feature-gate";
import { parseRowId } from "@/lib/teams/parse-id";
import { unshareScansWithTeam } from "@/lib/teams/scan-teams";
import {
  readTeamAuditLabel,
  recordTeamAudit,
  teamAuditLabel,
} from "@/lib/teams/team-audit";
import {
  isValidEmailAddress,
  readJsonObject,
  withErrorHandling,
} from "@/lib/api/api-utils";

/**
 * Drop support-ticket shares between a departing member and the teammates they
 * no longer share any team with.
 *
 * Sharing a ticket is teammate-only, but that was enforced only when the row
 * was written: support_ticket_shares has no team column, so the teams cascade
 * never reached it and a removed member's rows survived indefinitely. Read
 * paths now re-check the teammate relationship (lib/support/ticket-access.ts
 * and GET /api/v3/support-tickets), which is what actually closes the hole;
 * this stops the dead rows accumulating. Best-effort: a failure here must not
 * fail the removal, which has already happened.
 */
async function dropOrphanedTicketShares(
  teamId: number,
  removedUserId: number,
): Promise<void> {
  try {
    // Both directions: tickets the departing member was given, and tickets
    // they shared with someone who is still on the team. Only pairs with no
    // remaining shared team are removed, since two people can be teammates
    // through more than one team.
    await pool.query(
      `DELETE FROM support_ticket_shares s
        USING support_tickets t
        WHERE s.ticket_id = t.id
          AND (s.shared_with_user_id = $2 OR t.user_id = $2)
          AND (s.shared_with_user_id = $2 OR s.shared_with_user_id IN (
                SELECT user_id FROM team_members WHERE team_id = $1
              ))
          AND NOT EXISTS (
                SELECT 1 FROM team_members a
                JOIN team_members b ON a.team_id = b.team_id
                WHERE a.user_id = t.user_id AND b.user_id = s.shared_with_user_id
              )`,
      [teamId, removedUserId],
    );
  } catch (err) {
    console.error(
      "[teams] Failed to clean up support-ticket shares after a member removal:",
      err,
    );
  }
}

/**
 * Take someone off a team, and take the team off what they had shared with it.
 *
 * A member's domains, schedules, webhooks and scans carry the team's id for as
 * long as nobody clears it, and nothing did: after a member left or was removed the
 * team kept their verified domain's active-probing grant and kept receiving
 * their scheduled results (sec-authz-3,
 * gap-domain-verification-active-gating-3), and until 4.2.8 it kept reading
 * their scans, which they could no longer unshare. The rows stay theirs, as deleting
 * the team leaves them. One transaction, so there is no moment in which the
 * person is gone and their resources are still the team's.
 *
 * The role is read again here, locked, rather than trusted from the route's
 * earlier read: an ownership transfer (PATCH /api/v3/teams) can make this
 * person the owner in between, and deleting the owner's membership would leave
 * a team whose owner_id names someone who is not on it.
 *
 * Returns "removed", "gone" when a racing request got there first, or "owner"
 * when they own the team by now and nothing was changed. Throws after rolling
 * back, which withErrorHandling answers with a 500, so a removal is never
 * reported done while half of it happened.
 */
async function removeMembership(
  teamId: number,
  userId: number,
): Promise<"removed" | "gone" | "owner"> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const current = await client.query<{ role: string }>(
      "SELECT role FROM team_members WHERE team_id = $1 AND user_id = $2 FOR UPDATE",
      [teamId, userId],
    );
    const role = current.rows[0]?.role;
    if (!role || role === TEAM_ROLES.OWNER) {
      await client.query("ROLLBACK");
      return role ? "owner" : "gone";
    }
    const removed = await client.query(
      "DELETE FROM team_members WHERE team_id = $1 AND user_id = $2",
      [teamId, userId],
    );
    await client.query(
      "UPDATE domains SET team_id = NULL WHERE user_id = $1 AND team_id = $2",
      [userId, teamId],
    );
    await client.query(
      "UPDATE scheduled_scans SET team_id = NULL WHERE user_id = $1 AND team_id = $2",
      [userId, teamId],
    );
    await client.query(
      "UPDATE webhooks SET team_id = NULL WHERE user_id = $1 AND team_id = $2",
      [userId, teamId],
    );
    await unshareScansWithTeam(client, userId, teamId);
    await client.query("COMMIT");
    return removed.rowCount ? "removed" : "gone";
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// Get team members
export const GET = withErrorHandling(async (request: Request) => {
  const session = await getSession();
  if (!session)
    return NextResponse.json(
      { error: ERROR_MESSAGES.UNAUTHORIZED },
      { status: 401 },
    );

  const gate = await teamsDisabledResponse();
  if (gate) return gate;

  const { searchParams } = new URL(request.url);
  const rawTeamId = searchParams.get("teamId");
  if (!rawTeamId)
    return NextResponse.json({ error: "teamId required." }, { status: 400 });
  const teamId = parseRowId(rawTeamId);
  if (teamId === null)
    return NextResponse.json(
      { error: "teamId must be a whole number." },
      { status: 400 },
    );

  // Verify membership
  const memberCheck = await pool.query(
    "SELECT role FROM team_members WHERE team_id = $1 AND user_id = $2",
    [teamId, session.userId],
  );
  if (memberCheck.rows.length === 0) {
    return NextResponse.json({ error: "Not a team member." }, { status: 403 });
  }

  const members = await pool.query(
    `SELECT tm.user_id, tm.role, tm.joined_at, u.name, u.email, u.avatar_url, u.role as staff_role
     FROM team_members tm JOIN users u ON u.id = tm.user_id
     WHERE tm.team_id = $1 ORDER BY tm.role, u.name`,
    [teamId],
  );

  const invites = await pool.query(
    `SELECT id, email, role, created_at, expires_at FROM team_invites
     WHERE team_id = $1 AND accepted_at IS NULL AND expires_at > NOW()
     ORDER BY created_at DESC`,
    [teamId],
  );

  return NextResponse.json({
    members: members.rows,
    invites: invites.rows,
    currentRole: memberCheck.rows[0].role,
  });
});

// Invite a member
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
  const { teamId: rawTeamId, email: rawEmail, role = "viewer" } = parsed.data;
  if (!rawTeamId || !rawEmail)
    return NextResponse.json(
      { error: "teamId and email required." },
      { status: 400 },
    );
  const teamId = parseRowId(rawTeamId);
  if (teamId === null)
    return NextResponse.json(
      { error: "teamId must be a whole number." },
      { status: 400 },
    );
  // The strict rule, not the sign-in one: this address is being given to us
  // for the first time, an invite row is written for it and mail is sent to
  // it, so it has to be one mail could reach.
  const email =
    typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : "";
  if (!isValidEmailAddress(email))
    return NextResponse.json(
      { error: "Enter a valid email address." },
      { status: 400 },
    );
  // Derived from TEAM_ROLES itself, not a second hand-typed list -- OWNER
  // is the only one excluded (there is exactly one owner per team, set at
  // creation in the POST above, never granted through an invite), so a
  // future role added to TEAM_ROLES becomes invitable automatically
  // instead of silently 400ing until someone remembers to list it here too.
  const INVITABLE_TEAM_ROLES: string[] = Object.values(TEAM_ROLES).filter(
    (r) => r !== TEAM_ROLES.OWNER,
  );
  if (typeof role !== "string" || !INVITABLE_TEAM_ROLES.includes(role)) {
    return NextResponse.json(
      {
        error: `Invalid role. Use one of: ${INVITABLE_TEAM_ROLES.join(", ")}.`,
      },
      { status: 400 },
    );
  }

  // Guard against invite-spam abuse (ref: AUDIT-006#team-01)
  const rl = await checkRateLimit({
    key: `team-invite:${session.userId}`,
    ...RATE_LIMITS.teamInvite,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many invitations sent. Please try again later." },
      { status: 429 },
    );
  }

  // owner/admin/manager all hold "manage_members" -- see
  // TEAM_ROLE_PERMISSIONS in lib/config/constants.ts.
  const memberRes = await pool.query(
    "SELECT role FROM team_members WHERE team_id = $1 AND user_id = $2",
    [teamId, session.userId],
  );
  if (
    memberRes.rows.length === 0 ||
    !hasTeamPermission(memberRes.rows[0].role, "manage_members")
  ) {
    return NextResponse.json(
      { error: "You don't have permission to invite members." },
      { status: 403 },
    );
  }

  // Role ceiling: can't invite someone at a role that grants permissions the
  // inviter itself lacks (e.g. a manager, who has no manage_scans, inviting an
  // admin, who does). Otherwise manage_members alone would let a manager mint
  // capabilities above their own.
  if (!canAssignTeamRole(memberRes.rows[0].role, role)) {
    return NextResponse.json(
      {
        error:
          "You can't grant a role with more permissions than your own. Choose a role at or below your level.",
      },
      { status: 403 },
    );
  }

  // Check if already a member. Compared as getUserByEmail does (see the
  // reason there), so an account saved with capitals is still recognised: as
  // a member already on the team, and below for its bell notification. One
  // statement whether or not the address has an account, so the time the
  // answer takes does not say which.
  const existingUser = await pool.query(
    `SELECT id, email_verified_at,
            EXISTS (SELECT 1 FROM team_members
                     WHERE team_id = $2 AND user_id = users.id) AS is_member
       FROM users
     WHERE LOWER(email) = LOWER($1)
     ORDER BY (email = $1) DESC, id
     LIMIT 1`,
    [email, teamId],
  );
  if (existingUser.rows[0]?.is_member) {
    return NextResponse.json(
      { error: "User is already a team member." },
      { status: 400 },
    );
  }

  // Check for existing pending invite
  const existingInvite = await pool.query(
    "SELECT id FROM team_invites WHERE team_id = $1 AND email = $2 AND accepted_at IS NULL AND expires_at > NOW()",
    [teamId, email],
  );
  if (existingInvite.rows.length > 0) {
    return NextResponse.json(
      { error: "An invite is already pending for this email." },
      { status: 400 },
    );
  }

  // The team's member cap is governed by its owner's plan, not the
  // inviter's — an admin on someone else's team doesn't get to exceed the
  // limit the owner is actually paying for.
  const ownerRes = await pool.query(
    "SELECT owner_id FROM teams WHERE id = $1",
    [teamId],
  );
  const ownerId = ownerRes.rows[0]?.owner_id;
  // Held in the outer scope because the INSERT below re-applies it. null
  // means unlimited: billing off, no owner row, or the plan's own -1.
  let seatCap: number | null = null;
  if (ownerId) {
    const planLimits = await getUserPlanLimits(ownerId);
    if (planLimits) {
      seatCap = planLimits.teamMembers === -1 ? null : planLimits.teamMembers;
      const seatCountRes = await pool.query(
        `SELECT
           (SELECT COUNT(*)::int FROM team_members WHERE team_id = $1) +
           (SELECT COUNT(*)::int FROM team_invites
              WHERE team_id = $1 AND accepted_at IS NULL AND expires_at > NOW()) AS seats`,
        [teamId],
      );
      const seats = seatCountRes.rows[0]?.seats ?? 0;
      if (!withinPlanLimit(seats, planLimits.teamMembers)) {
        return NextResponse.json(
          { error: planLimitMessage("Team members", planLimits.teamMembers) },
          { status: 400 },
        );
      }
    }
  }

  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const inviteExpiryDays = await getSetting("TEAM_INVITE_EXPIRY_DAYS");
  const expiresAt = new Date(
    Date.now() + inviteExpiryDays * 24 * 60 * 60 * 1000,
  );

  // Both gates above are check-then-act, and both are re-applied here as
  // part of the write. Two admins inviting at the same moment each read a
  // seat count taken before the other wrote, so both passed and the team
  // went a seat over the cap its owner is paying for; two invites to the
  // same address raced the same way and produced two live tokens for one
  // person. Reading them inside the INSERT is what makes the answer the
  // count gave still true at the moment the row is written.
  //
  // $2 is cast in both places because it is used two ways: the SELECT list
  // assigns it to a varchar column, and the NOT EXISTS compares it, where a
  // bare parameter resolves to text. Postgres refuses that disagreement when
  // it parses the statement (42P08, inconsistent types deduced), so without
  // the casts no invite could be written at all.
  const inviteInsert = await pool.query(
    `INSERT INTO team_invites (team_id, email, role, invited_by, token, expires_at)
     SELECT $1, $2::varchar, $3, $4, $5, $6
     WHERE NOT EXISTS (
             SELECT 1 FROM team_invites
              WHERE team_id = $1 AND email = $2::varchar
                AND accepted_at IS NULL AND expires_at > NOW())
       AND ($7::int IS NULL
            OR (SELECT COUNT(*) FROM team_members WHERE team_id = $1)
             + (SELECT COUNT(*) FROM team_invites
                 WHERE team_id = $1 AND accepted_at IS NULL
                   AND expires_at > NOW()) < $7::int)
     RETURNING id`,
    [teamId, email, role, session.userId, tokenHash, expiresAt, seatCap],
  );
  if (inviteInsert.rows.length === 0) {
    // One of the two guards refused. Which one decides the message, so ask
    // the cheaper question: a pending invite either exists or it does not,
    // and if it does not then it was the seat cap.
    const raced = await pool.query(
      "SELECT 1 FROM team_invites WHERE team_id = $1 AND email = $2 AND accepted_at IS NULL AND expires_at > NOW()",
      [teamId, email],
    );
    return NextResponse.json(
      {
        error:
          raced.rows.length > 0
            ? "An invite is already pending for this email."
            : planLimitMessage("Team members", seatCap ?? 0),
      },
      { status: 400 },
    );
  }
  const inviteId = inviteInsert.rows[0].id;

  // An existing account's id, if the invited email already belongs to one.
  // Used below to deliver an in-app bell notification in addition to email;
  // an invite to an email with no account yet just sends the email, no
  // in-app notification is possible until that person signs up.
  const invitedUserId = existingUser.rows[0]?.id ?? null;
  // The bell names the team, the inviter and the role. An account that has
  // only typed this address into its profile has not shown that it owns it,
  // and GET /api/v3/teams/invitations refuses it the same details for the same
  // reason. The mail still goes to the address, whose owner it is meant for.
  const bellUserId = existingUser.rows[0]?.email_verified_at
    ? invitedUserId
    : null;

  // audit-log: trusted client IP only.
  const ip = (await getClientIp()) || null;

  // Get team name and inviter name for email
  const teamInfo = await pool.query("SELECT name FROM teams WHERE id = $1", [
    teamId,
  ]);
  const inviterInfo = await pool.query("SELECT name FROM users WHERE id = $1", [
    session.userId,
  ]);

  if (teamInfo.rows.length > 0 && inviterInfo.rows.length > 0) {
    const teamName = teamInfo.rows[0].name;
    const invitedBy = inviterInfo.rows[0].name;
    const inviteLink = `${secretLinkAppUrl()}/teams/join?token=${token}`;

    // Send email in background.
    //
    // A confirmed account goes through its own Team invitations switch, which
    // used to report "Saved" and change nothing because this called sendEmail
    // directly. Nobody else has made that choice: an address with no account
    // has no preferences, and an unconfirmed row may be someone else squatting
    // on the address, whose switch must not decide whether its real owner
    // hears about the invite.
    queueMicrotask(() => {
      // Built here, not before the answer, for the reason the bell below is:
      // the invitee's language is looked up, and that must not slow the
      // answer down for an address that has an account.
      const delivery = (async () => {
        const emailPayload = await teamInviteEmail(
          await resolveRecipientLocale(
            bellUserId ? { userId: bellUserId } : { email },
          ),
          teamName,
          inviteLink,
          invitedBy,
        );
        return bellUserId
          ? sendNotificationEmail({
              userId: bellUserId,
              userEmail: email,
              type: "team_invites",
              emailContent: emailPayload,
            })
          : sendEmail({ to: email, ...emailPayload });
      })();
      delivery.catch((err: unknown) => {
        console.error("Team invite email failed:", err);
      });

      // Also an in-app bell notification when the invitee already has an
      // account, so they see it at once if signed in. In the background with
      // the mail: awaited, it made the answer slower exactly when the address
      // had an account, which told the inviter what "Invite sent." does not.
      if (bellUserId) {
        const roleLabel = TEAM_ROLE_INVITE_LABELS[role] || role;
        createUserNotification({
          userId: bellUserId,
          type: "team_invite",
          title: `Team invite from ${invitedBy}`,
          message: `${invitedBy} invited you to join "${teamName}" as ${roleLabel}.`,
          // The bell renders these in the reader's language; the English above
          // stays for a client or a catalog that has no such entry.
          key: "teamInvite",
          params: { team: teamName, inviter: invitedBy },
          relatedType: "team_invite",
          relatedId: inviteId,
        }).catch((err: unknown) => {
          console.error("Failed to create team invite notification:", err);
        });
      }
    });

    await logAction(
      session.userId,
      invitedUserId,
      "team_invite.sent",
      `Invited ${email} to team "${teamName}" as ${role} (invite #${inviteId}).`,
      ip ?? undefined,
    );
  }

  return NextResponse.json({ message: "Invite sent." });
});

// Remove a member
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
  const { teamId: rawTeamId, userId, inviteId } = parsed.data;
  const teamId = parseRowId(rawTeamId);

  // Handle cancel invite
  if (inviteId) {
    const inviteRowId = parseRowId(inviteId);
    if (teamId === null || inviteRowId === null)
      return NextResponse.json(
        { error: "teamId and inviteId must be whole numbers." },
        { status: 400 },
      );
    const memberRes = await pool.query(
      "SELECT role FROM team_members WHERE team_id = $1 AND user_id = $2",
      [teamId, session.userId],
    );
    if (
      memberRes.rows.length === 0 ||
      !hasTeamPermission(memberRes.rows[0].role, "manage_members")
    ) {
      return NextResponse.json(
        { error: "Insufficient permissions." },
        { status: 403 },
      );
    }
    const cancelled = await pool.query<{ email: string; role: string }>(
      "DELETE FROM team_invites WHERE id = $1 AND team_id = $2 RETURNING email, role",
      [inviteRowId, teamId],
    );
    // Only for a row that went. The id comes from the caller and the statement
    // is scoped to their team, so an id from another team deletes nothing and
    // must not leave a record saying it did.
    const invite = cancelled.rows[0];
    if (invite) {
      await recordTeamAudit(async (ip) =>
        logAction(
          session.userId,
          null,
          "team_invite.cancelled",
          `Cancelled invite #${inviteRowId} for ${invite.email} (${invite.role}) on team ${await readTeamAuditLabel(teamId)}.`,
          ip,
        ),
      );
    }
    return NextResponse.json({ success: true });
  }

  if (!rawTeamId || !userId)
    return NextResponse.json(
      { error: "teamId and userId required." },
      { status: 400 },
    );
  if (teamId === null)
    return NextResponse.json(
      { error: "teamId must be a whole number." },
      { status: 400 },
    );

  // "self" is what the Leave button sent from the day it shipped, and the
  // docs tell API callers to pass their own id: both mean the caller. Mapping
  // it before anything compares or queries is the fix. The comparison used to
  // be `userId === session.userId`, so "self" never matched and fell through
  // to the manage_members check (a 403 for a member or viewer) and from there
  // into a query that cast "self" to an integer (a 500 for an admin).
  const targetUserId = userId === "self" ? session.userId : parseRowId(userId);
  if (targetUserId === null)
    return NextResponse.json(
      { error: 'userId must be a whole number, or "self" to leave.' },
      { status: 400 },
    );

  // Can't remove yourself unless you're the owner leaving
  const myRole = await pool.query(
    "SELECT role FROM team_members WHERE team_id = $1 AND user_id = $2",
    [teamId, session.userId],
  );
  if (myRole.rows.length === 0)
    return NextResponse.json({ error: "Not a member." }, { status: 403 });

  if (targetUserId === session.userId) {
    // Leaving the team. An owner cannot, because a team always has one;
    // PATCH /api/v3/teams { teamId, newOwnerId } hands it to a member first.
    const ownerCannotLeave = () =>
      NextResponse.json(
        {
          error:
            "Transfer ownership to another member first, or delete the team.",
        },
        { status: 400 },
      );
    if (myRole.rows[0].role === TEAM_ROLES.OWNER) return ownerCannotLeave();
    const left = await removeMembership(teamId, targetUserId);
    // Handed the team while this request was in flight.
    if (left === "owner") return ownerCannotLeave();
    await dropOrphanedTicketShares(teamId, targetUserId);
    if (left === "removed") {
      const roleWhenLeft = myRole.rows[0].role;
      await recordTeamAudit(async (ip) =>
        logAction(
          session.userId,
          null,
          "team_member.left",
          `Left team ${await readTeamAuditLabel(teamId)}, role was ${roleWhenLeft}.`,
          ip,
        ),
      );
    }
    return NextResponse.json({ success: true });
  }

  // owner/admin/manager all hold "manage_members".
  if (!hasTeamPermission(myRole.rows[0].role, "manage_members")) {
    return NextResponse.json(
      { error: "Insufficient permissions." },
      { status: 403 },
    );
  }

  const targetRole = await pool.query(
    "SELECT role FROM team_members WHERE team_id = $1 AND user_id = $2",
    [teamId, targetUserId],
  );
  // Not on this team (they left in another tab, or the id is made up), so
  // there is nothing to remove. This has to stop here: the notify block below
  // mails whoever the id belongs to "you were removed from <team>", and any
  // admin could aim that at an account that never joined, with a team name of
  // their own choosing. Answering success keeps a stale member list working:
  // the end state the caller asked for already holds, and the refresh that
  // follows drops the row.
  if (targetRole.rows.length === 0) return NextResponse.json({ success: true });

  // Can't remove owner
  if (targetRole.rows[0].role === TEAM_ROLES.OWNER) {
    return NextResponse.json(
      { error: "Cannot remove the team owner." },
      { status: 400 },
    );
  }

  // Role ceiling: can't remove a member whose role holds permissions the caller
  // lacks (e.g. a manager removing an admin). Owner passes (holds every
  // permission). Without this, manage_members alone would let a manager evict
  // higher-privileged admins.
  if (!canAssignTeamRole(myRole.rows[0].role, targetRole.rows[0].role)) {
    return NextResponse.json(
      {
        error:
          "You can't remove a member whose role has more permissions than your own.",
      },
      { status: 403 },
    );
  }

  // Look up the team name and the removed member's address before the delete
  // so we can tell them they lost access. The users row survives (only the
  // membership is removed), so this could run after too, but reading it here
  // keeps the notify block self-contained.
  const [teamRow, removedUser] = await Promise.all([
    pool.query<{ name: string }>("SELECT name FROM teams WHERE id = $1", [
      teamId,
    ]),
    pool.query<{ email: string }>("SELECT email FROM users WHERE id = $1", [
      targetUserId,
    ]),
  ]);

  const removed = await removeMembership(teamId, targetUserId);
  // Made the owner by a transfer that landed after the role check above.
  if (removed === "owner") {
    return NextResponse.json(
      { error: "Cannot remove the team owner." },
      { status: 400 },
    );
  }
  await dropOrphanedTicketShares(teamId, targetUserId);

  const teamName = teamRow.rows[0]?.name;
  if (removed === "removed") {
    const roleWhenRemoved = targetRole.rows[0].role;
    await recordTeamAudit((ip) =>
      logAction(
        session.userId,
        targetUserId,
        "team_member.removed",
        `Removed from team ${teamAuditLabel(teamId, teamName)}, role was ${roleWhenRemoved}.`,
        ip,
      ),
    );
  }

  // Notify the removed member. Gated on the team_changes preference and
  // best-effort: a mail failure must never fail the removal itself.
  const removedEmail = removedUser.rows[0]?.email;
  if (teamName && removedEmail) {
    setImmediate(() => {
      (async () =>
        sendNotificationEmail({
          userId: targetUserId,
          userEmail: removedEmail,
          type: "team_changes",
          emailContent: await teamMemberRemovedEmail(
            await resolveRecipientLocale({ userId: targetUserId }),
            teamName,
          ),
        }))().catch((err) =>
        console.error("Team member removed email failed:", err),
      );
    });
  }

  return NextResponse.json({ success: true });
});

// Change a member's role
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
  const { teamId: rawTeamId, userId: rawUserId, role } = parsed.data;
  if (!rawTeamId || !rawUserId || !role)
    return NextResponse.json(
      { error: "teamId, userId and role required." },
      { status: 400 },
    );
  const teamId = parseRowId(rawTeamId);
  const userId = parseRowId(rawUserId);
  if (teamId === null || userId === null)
    return NextResponse.json(
      { error: "teamId and userId must be whole numbers." },
      { status: 400 },
    );

  // Owner is never assignable through here (there is exactly one owner, set
  // at team creation) -- same derivation the invite path uses, so a new role
  // added to TEAM_ROLES becomes assignable automatically.
  const ASSIGNABLE_TEAM_ROLES: string[] = Object.values(TEAM_ROLES).filter(
    (r) => r !== TEAM_ROLES.OWNER,
  );
  if (typeof role !== "string" || !ASSIGNABLE_TEAM_ROLES.includes(role)) {
    return NextResponse.json(
      {
        error: `Invalid role. Use one of: ${ASSIGNABLE_TEAM_ROLES.join(", ")}.`,
      },
      { status: 400 },
    );
  }

  // Caller must hold manage_members on this team.
  const memberRes = await pool.query(
    "SELECT role FROM team_members WHERE team_id = $1 AND user_id = $2",
    [teamId, session.userId],
  );
  if (
    memberRes.rows.length === 0 ||
    !hasTeamPermission(memberRes.rows[0].role, "manage_members")
  ) {
    return NextResponse.json(
      { error: "You don't have permission to change roles." },
      { status: 403 },
    );
  }

  // Changing your own role through here would let an admin lock themselves
  // out of manage_members mid-request; keep it simple and disallow it.
  if (userId === session.userId) {
    return NextResponse.json(
      { error: "You can't change your own role." },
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
    [teamId, userId],
  );
  if (targetRes.rows.length === 0) {
    return NextResponse.json({ error: "Not a team member." }, { status: 404 });
  }
  const oldRole = targetRes.rows[0].role;
  if (oldRole === TEAM_ROLES.OWNER) {
    return NextResponse.json(
      { error: "Cannot change the team owner's role." },
      { status: 400 },
    );
  }

  // Role ceiling, both directions: the caller can neither modify a member whose
  // CURRENT role holds permissions the caller lacks (demoting an admin as a
  // manager), nor assign a NEW role that grants permissions the caller lacks
  // (promoting into manage_scans). Owner passes both (owner holds every
  // permission). manage_members alone is not enough without this.
  const callerRole = memberRes.rows[0].role;
  if (
    !canAssignTeamRole(callerRole, oldRole) ||
    !canAssignTeamRole(callerRole, role)
  ) {
    return NextResponse.json(
      {
        error:
          "You can't change a role that has more permissions than your own. Choose a target and role at or below your level.",
      },
      { status: 403 },
    );
  }

  if (oldRole === role) {
    // No-op: nothing to write, nothing to notify.
    return NextResponse.json({ success: true, role });
  }

  const changed = await pool.query(
    "UPDATE team_members SET role = $1 WHERE team_id = $2 AND user_id = $3",
    [role, teamId, userId],
  );

  // Notify the member their role changed. Gated on the team_changes
  // preference and best-effort so a mail failure never fails the change.
  const teamRow = await pool.query<{ name: string }>(
    "SELECT name FROM teams WHERE id = $1",
    [teamId],
  );
  const teamName = teamRow.rows[0]?.name;
  if (changed.rowCount) {
    await recordTeamAudit((ip) =>
      logAction(
        session.userId,
        userId,
        "team_member.role_changed",
        `Changed role on team ${teamAuditLabel(teamId, teamName)} from ${oldRole} to ${role}.`,
        ip,
      ),
    );
  }
  const targetEmail = targetRes.rows[0].email;
  if (teamName && targetEmail) {
    setImmediate(() => {
      (async () =>
        sendNotificationEmail({
          userId,
          userEmail: targetEmail,
          type: "team_changes",
          emailContent: await teamRoleChangedEmail(
            await resolveRecipientLocale({ userId: userId }),
            teamName,
            oldRole,
            role,
          ),
        }))().catch((err) =>
        console.error("Team role changed email failed:", err),
      );
    });
  }

  return NextResponse.json({ success: true, role });
});
