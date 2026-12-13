import { NextResponse } from "next/server";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import { parseRowId } from "@/lib/teams/parse-id";
import { createHash } from "node:crypto";
import { getSession } from "@/lib/auth";
import pool from "@/lib/database/db";
import { ERROR_MESSAGES } from "@/lib/config/constants";
import { markTeamInviteNotificationsHandled } from "@/lib/notifications/user-notifications";
import { teamsDisabledResponse } from "@/lib/teams/feature-gate";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limiting/rate-limit";
import { sendNotificationEmail } from "@/lib/notifications/notifications";
import { teamInviteResolvedEmail } from "@/lib/email/email";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";

/**
 * Tell the person who sent an invite how it was answered.
 *
 * The invitee gets the invite mail and an in-app bell; the inviter got
 * nothing either way, so a team owner who invited five people had to keep
 * reopening the members page to find out who had actually joined. Gated on
 * team_changes, and never sent to yourself.
 */
async function notifyInviter(opts: {
  invitedBy: number | null;
  actorUserId: number;
  teamName: string;
  inviteeEmail: string;
  accepted: boolean;
}): Promise<void> {
  if (!opts.invitedBy || opts.invitedBy === opts.actorUserId) return;
  const inviter = await pool.query<{ email: string }>(
    "SELECT email FROM users WHERE id = $1",
    [opts.invitedBy],
  );
  const email = inviter.rows?.[0]?.email;
  if (!email) return;
  await sendNotificationEmail({
    userId: opts.invitedBy,
    userEmail: email,
    type: "team_changes",
    emailContent: await teamInviteResolvedEmail(
      await resolveRecipientLocale({ userId: opts.invitedBy }),
      opts.teamName,
      opts.inviteeEmail,
      opts.accepted,
    ),
  });
}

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
  const { token: rawToken, inviteId: rawInviteId } = parsed.data;
  if (!rawToken && !rawInviteId)
    return NextResponse.json(
      { error: "Invite token or inviteId required." },
      { status: 400 },
    );
  const token = typeof rawToken === "string" && rawToken ? rawToken : null;
  if (rawToken && token === null)
    return NextResponse.json(
      { error: "Invalid invite token." },
      { status: 400 },
    );
  const inviteId = token ? null : parseRowId(rawInviteId);
  if (!token && inviteId === null)
    return NextResponse.json({ error: "Invalid invite id." }, { status: 400 });

  // rate-limit: sending invites was capped, accepting them was not
  // (AUDIT-002#secrets-02). The token path needs 256 bits guessed correctly
  // so it was never brute-forceable, but the inviteId path takes a small
  // sequential integer, and its two failure messages differ ("invalid or
  // already used" vs "sent to a different email address"), so an unbounded
  // caller could walk the id space and learn which invites exist and which
  // are still open. Reuses the team-invite limiter's admin-configurable
  // numbers under its own key, so accepting cannot consume the sending
  // budget or vice versa.
  const acceptRl = await checkRateLimit({
    key: `team-accept-invite:${session.userId}`,
    ...RATE_LIMITS.teamInvite,
  });
  if (!acceptRl.allowed) {
    return NextResponse.json(
      { error: "Too many invite attempts. Please try again later." },
      {
        status: 429,
        headers: { "Retry-After": String(acceptRl.retryAfterSeconds) },
      },
    );
  }

  // Two ways in: the emailed link carries a plaintext token (compared
  // against the stored hash, never the plaintext), while the bell's
  // in-app Accept button already knows the invite's id from the
  // notification it's rendering and doesn't have (and doesn't need) the
  // plaintext token, which is never persisted anywhere after creation.
  // Either path still has to pass the email-match check below, so an
  // inviteId alone (a small, guessable integer) can't be used to accept
  // someone else's invite.
  const inviteRes = token
    ? await pool.query(
        `SELECT ti.id, ti.team_id, ti.email, ti.role, ti.expires_at, ti.invited_by, t.name as team_name
         FROM team_invites ti JOIN teams t ON t.id = ti.team_id
         WHERE ti.token = $1 AND ti.accepted_at IS NULL`,
        [createHash("sha256").update(token).digest("hex")],
      )
    : await pool.query(
        `SELECT ti.id, ti.team_id, ti.email, ti.role, ti.expires_at, ti.invited_by, t.name as team_name
         FROM team_invites ti JOIN teams t ON t.id = ti.team_id
         WHERE ti.id = $1 AND ti.accepted_at IS NULL`,
        [inviteId],
      );

  if (inviteRes.rows.length === 0) {
    return NextResponse.json(
      { error: "Invalid or already used invite." },
      { status: 400 },
    );
  }

  const invite = inviteRes.rows[0];

  if (new Date(invite.expires_at) < new Date()) {
    return NextResponse.json(
      { error: "This invite has expired." },
      { status: 400 },
    );
  }

  // Get user's email, and whether the account has actually proved it owns it.
  const userRes = await pool.query(
    "SELECT email, email_verified_at FROM users WHERE id = $1",
    [session.userId],
  );
  const userEmail = userRes.rows[0]?.email;
  const emailVerified = Boolean(userRes.rows[0]?.email_verified_at);

  // Compared as getUserByEmail does (see the reason there). The invite row
  // is stored lowercased, so an account saved with capitals saw this invite
  // in its list and its bell and was then told it went to someone else.
  if (userEmail?.toLowerCase() !== invite.email?.toLowerCase()) {
    return NextResponse.json(
      { error: "This invite was sent to a different email address." },
      { status: 403 },
    );
  }

  // authz: an invite is addressed to an ADDRESS, so joining on it has to
  // prove the caller controls that address, not merely that they typed it
  // into their profile. PATCH /api/v3/auth/update lets an account move to
  // any address no other account holds, and it clears email_verified_at
  // when it does -- but it also re-issues the caller's own session, so the
  // account stays signed in with an unverified address. Matching on
  // users.email alone therefore let anyone point their account at a pending
  // invite's address and accept it, joining a team (and seeing its scans)
  // they were never invited to. Login already refuses an unverified account
  // (app/api/v3/auth/login/route.ts), so every ordinary session reaching
  // here is verified and nothing legitimate is blocked: a user who
  // genuinely changes address clicks the link that change already mails
  // them and the invite becomes acceptable again.
  if (!emailVerified) {
    return NextResponse.json(
      {
        error:
          "Verify your email address before accepting a team invitation. Use the verification link we sent to it, or request a new one from your profile.",
      },
      { status: 403 },
    );
  }

  // Check if already a member
  const existingMember = await pool.query(
    "SELECT id FROM team_members WHERE team_id = $1 AND user_id = $2",
    [invite.team_id, session.userId],
  );
  if (existingMember.rows.length > 0) {
    return NextResponse.json(
      { error: "You are already a member of this team." },
      { status: 400 },
    );
  }

  // Accept invite.
  //
  // Both writes are guarded because everything above them is check-then-act:
  // the invite was read, its expiry judged and the membership checked, all
  // before either statement runs. Two clicks on the same link a moment apart,
  // or two invites to the same person for the same team, both got through
  // those reads. The membership insert then hit the UNIQUE (team_id, user_id)
  // index and the route answered 500, which is a real error page for what is
  // really just "you already accepted this".
  const claimed = await pool.query(
    "UPDATE team_invites SET accepted_at = NOW() WHERE id = $1 AND accepted_at IS NULL RETURNING id",
    [invite.id],
  );
  if (claimed.rows.length === 0) {
    return NextResponse.json(
      { error: "This invitation has already been accepted." },
      { status: 400 },
    );
  }
  // DO NOTHING rather than a second existence check: the invite has just been
  // claimed by this request, so the only way the row is already there is a
  // separate invite to the same team accepted concurrently, and being a
  // member once is the correct outcome either way.
  await pool.query(
    `INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, $3)
     ON CONFLICT (team_id, user_id) DO NOTHING`,
    [invite.team_id, session.userId, invite.role],
  );

  void (async () => {
    try {
      await notifyInviter({
        invitedBy: invite.invited_by ?? null,
        actorUserId: session.userId,
        teamName: invite.team_name,
        inviteeEmail: userEmail,
        accepted: true,
      });
    } catch (err) {
      console.error("Failed to notify inviter of acceptance:", err);
    }
  })();

  // Clear the bell notification for this invite, if one was created, so
  // it doesn't linger after being acted on.
  try {
    await markTeamInviteNotificationsHandled(invite.id);
  } catch (err) {
    console.error("Failed to mark team invite notification handled:", err);
  }

  return NextResponse.json({
    message: `You joined ${invite.team_name}!`,
    teamId: invite.team_id,
  });
});
