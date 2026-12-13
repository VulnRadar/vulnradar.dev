import { NextRequest } from "next/server";
import pool from "@/lib/database/db";
import { getUserByEmail } from "@/lib/database/db-utils";
import {
  requireAdmin,
  logAction,
  isSuperAdminRole,
} from "@/lib/auth/authorization";
import { getClientIp } from "@/lib/api/request-utils";
import { reauthRefusal, verifyReauthPassword } from "@/lib/auth/reauth";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limiting/rate-limit";
import { sendEmail, staffInviteEmail } from "@/lib/email/email";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";
import {
  ApiResponse,
  parseBody,
  Validate,
  withErrorHandling,
} from "@/lib/api/api-utils";
import { STAFF_ROLES, STAFF_ROLE_LABELS } from "@/lib/config/constants";
import { secretLinkAppUrl } from "@/lib/config/server-app-url";
import {
  generateStaffInviteToken,
  hashStaffInviteToken,
  staffInviteExpiresAt,
} from "@/lib/admin/staff-invites";

/**
 * POST /api/v3/admin/staff-invites -- create + email a staff invite
 * (AUDIT-010 admin-feature-gap). Admin-gated: only an admin (or the
 * super_admin) may hand out staff roles this way.
 *
 * Roles an admin can invite someone directly into. super_admin is
 * deliberately excluded, same as app/api/v3/admin/route.ts's set_role
 * case -- it is only ever granted by the first-user bootstrap in
 * lib/auth/auth.ts::createUser.
 */
const INVITABLE_ROLES: string[] = [
  STAFF_ROLES.SUPPORT,
  STAFF_ROLES.BILLING,
  STAFF_ROLES.SECURITY_ANALYST,
  STAFF_ROLES.CONTENT_MANAGER,
  STAFF_ROLES.OPS,
  STAFF_ROLES.MODERATOR,
  STAFF_ROLES.ADMIN,
];

export const POST = withErrorHandling(async (request: NextRequest) => {
  const admin = await requireAdmin();
  // Match the 401 convention every other admin-only route file in this
  // codebase uses for requireAdmin()/requireStaff() (see
  // app/api/v3/admin/blocked-data/route.ts) -- requireAdmin() already
  // collapses "not logged in" and "insufficient role" into the same null
  // return, so both cases read the same to the caller.
  if (!admin) return ApiResponse.unauthorized("Admins only.");

  const parsed = await parseBody<{
    email?: string;
    role?: string;
    currentAdminPassword?: string;
  }>(request);
  if (!parsed.success) return ApiResponse.badRequest(parsed.error);

  const email =
    typeof parsed.data.email === "string"
      ? parsed.data.email.trim().toLowerCase()
      : "";
  const role = typeof parsed.data.role === "string" ? parsed.data.role : "";

  const validationError = Validate.multiple([
    Validate.required(email, "Email"),
    Validate.email(email),
  ]);
  if (validationError) return ApiResponse.badRequest(validationError);
  if (!INVITABLE_ROLES.includes(role)) {
    return ApiResponse.badRequest("Invalid staff role.");
  }

  // rate-limit: the same adminReauth bucket PATCH /api/v3/admin puts in
  // front of its own re-auth gate, and for the same two reasons. This
  // endpoint was the one privileged admin surface with no throttle at all:
  // the password check below could be guessed at without limit, and every
  // attempt that got past it emailed an attacker-chosen address a link that
  // grants a staff role, admin included. Keyed per admin and IP, and placed
  // before the password check so a wrong password costs an attempt.
  const ip = (await getClientIp()) || undefined;
  const inviteRl = await checkRateLimit({
    key: `staff-invite:${admin.id}:${ip || "unknown"}`,
    ...RATE_LIMITS.adminReauth,
  });
  if (!inviteRl.allowed) {
    return ApiResponse.tooManyRequests(
      `Too many staff invite attempts. Try again in ${Math.ceil(inviteRl.retryAfterSeconds / 60)} minute(s).`,
      inviteRl.retryAfterSeconds,
    );
  }

  // Password re-auth, the same gate PATCH /api/v3/admin applies to set_role
  // and make_admin (PASSWORD_GATED_ACTIONS in components/admin/config.ts,
  // which now lists send_staff_invite). This route hands the same privilege
  // to an arbitrary email address, so it cannot stay the cheap path to it.
  // Runs after body validation so a malformed request never touches the DB.
  //
  // verifyReauthPassword rather than a fourth hand-rolled password_hash read:
  // the inline version this replaces treated a NULL hash as a wrong password,
  // so an admin created through GitHub/Discord could never send an
  // invite and was told their password was incorrect. Same helper, same rule,
  // as the admin PATCH route.
  const reauth = await verifyReauthPassword(
    admin.id,
    parsed.data.currentAdminPassword,
    {
      missing: "Re-enter your password to confirm this action.",
      wrong: "Password is incorrect.",
    },
    { gate: "a staff invite", actor: "staff" },
  );
  // 403 for a missing or wrong password, as this route has always answered,
  // and `stepUp: true` on the 403 for an account that has not confirmed by
  // email yet, so the invite dialog knows to offer the mailed code.
  if (!reauth.ok) return reauthRefusal(reauth, 403, 403);

  // getUserByEmail, the lookup the invite page answers hasAccount with. It
  // compares LOWER(email), as the unique index does: `email = $1` missed a
  // legacy mixed-case row (Root@Example.com), and with it the super_admin
  // guard and the same-role check. Where an exactly lowercased row exists it
  // is the one returned, and that is the row an accepted invite changes, so
  // the guards below judge that account rather than a case variant of it.
  const existingAccount = await getUserByEmail(email);
  // super-admin: same blanket protection app/api/v3/admin/route.ts's PATCH
  // handler gives the designated first-user account -- no admin-panel path
  // may modify it except the super_admin acting on themselves. Without this,
  // any plain admin could invite the super_admin's own email into a lower
  // INVITABLE_ROLES tier and, if the invite is ever accepted, silently
  // demote them (accepting an invite for an existing account doesn't
  // require re-authenticating as that account, see the POST handler in
  // app/api/v3/auth/staff-invite/[token]/route.ts).
  if (isSuperAdminRole(existingAccount?.role)) {
    return ApiResponse.forbidden("This account cannot be modified.");
  }
  if (existingAccount?.role === role) {
    return ApiResponse.badRequest("This user already holds that role.");
  }

  // LOWER(email) for the same reason: a pending row written in mixed case
  // has to count, or a second live invite goes out for the same person.
  const existingInvite = await pool.query(
    `SELECT id FROM staff_invites
     WHERE LOWER(email) = $1 AND accepted_at IS NULL AND expires_at > NOW()`,
    [email],
  );
  if (existingInvite.rows.length > 0) {
    return ApiResponse.badRequest(
      "An invite is already pending for this email.",
    );
  }

  const token = generateStaffInviteToken();
  const tokenHash = hashStaffInviteToken(token);
  const expiresAt = staffInviteExpiresAt();

  // A new invite replaces any that lapsed for the same address. Those rows
  // can never be accepted, and left behind they kept the Overview's "Staff
  // invites" row amber for good after the person had been invited again. One
  // statement, so the clear and the insert land together or not at all; the
  // pending check above already refused the request if a live one exists.
  const insertRes = await pool.query<{ id: number }>(
    `WITH lapsed AS (
       DELETE FROM staff_invites
        WHERE LOWER(email) = $2 AND accepted_at IS NULL AND expires_at <= NOW()
     )
     INSERT INTO staff_invites (token, email, role, invited_by, expires_at)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [tokenHash, email, role, admin.id, expiresAt],
  );
  const inviteId = insertRes.rows[0].id;

  // audit-log: trusted client IP only, resolved once above for the rate-limit
  // key.
  await logAction(
    admin.id,
    existingAccount?.id ?? null,
    "staff_invite_sent",
    `Invited ${email} to staff role "${role}"`,
    ip,
  );

  const inviterRes = await pool.query<{ name: string | null; email: string }>(
    "SELECT name, email FROM users WHERE id = $1",
    [admin.id],
  );
  const invitedByName =
    inviterRes.rows[0]?.name || inviterRes.rows[0]?.email || "An administrator";
  const inviteLink = `${secretLinkAppUrl()}/staff-invite/${token}`;
  // Usually an address with no account yet, which reads in English.
  const emailPayload = await staffInviteEmail(
    await resolveRecipientLocale({ email }),
    STAFF_ROLE_LABELS[role] || role,
    inviteLink,
    invitedByName,
  );

  // Failure to send the email shouldn't fail the whole request -- the
  // invite row already exists and the admin can see it failed via the
  // system error log (see instrumentation.ts's installErrorLogCapture).
  try {
    await sendEmail({ to: email, ...emailPayload });
  } catch (err) {
    console.error("Staff invite email failed:", err);
  }

  return ApiResponse.success({ success: true, inviteId, expiresAt });
});

interface PendingInviteRow {
  id: number;
  email: string;
  role: string;
  created_at: string;
  expires_at: string;
  /** Past expires_at by the database's clock, so the link no longer works. */
  expired: boolean;
  invited_by_name: string | null;
  invited_by_email: string | null;
}

/**
 * GET /api/v3/admin/staff-invites -- list every invite nobody has accepted:
 * the live ones and the ones that lapsed, each flagged with `expired`. Same
 * admin gate the POST uses: only an admin (or the super_admin) can see who
 * has a staff invite, since the list is a map of who is about to gain a role.
 *
 * Expired rows used to be left out as having nothing to act on. They do: the
 * Overview counts them as a warning, and with no list to find them in and no
 * way to revoke one, that warning could never be cleared. Accepted rows stay
 * out, since an accepted invite's role change shows in the staff directory.
 */
export const GET = withErrorHandling(async () => {
  const admin = await requireAdmin();
  if (!admin) return ApiResponse.unauthorized("Admins only.");

  const { rows } = await pool.query<PendingInviteRow>(
    `SELECT si.id, si.email, si.role, si.created_at, si.expires_at,
            si.expires_at <= NOW() AS expired,
            u.name AS invited_by_name, u.email AS invited_by_email
       FROM staff_invites si
       LEFT JOIN users u ON u.id = si.invited_by
      WHERE si.accepted_at IS NULL
      ORDER BY si.created_at DESC, si.id DESC`,
  );

  return ApiResponse.success({ invites: rows });
});

/**
 * DELETE /api/v3/admin/staff-invites -- revoke an unaccepted invite by id,
 * live or expired (clearing an expired one is what quiets the Overview). The
 * emailed token is single-use and only ever validated against the row (its
 * SHA-256 hash), so deleting the row is the revoke: the link in the email
 * stops resolving the moment the row is gone. Same admin gate as POST/GET.
 *
 * Only a still-pending row can be revoked -- an already-accepted invite has
 * nothing left to cancel (the role was granted at accept time, and undoing
 * that is a separate staff-directory action, not an invite revoke).
 */
export const DELETE = withErrorHandling(async (request: NextRequest) => {
  const admin = await requireAdmin();
  if (!admin) return ApiResponse.unauthorized("Admins only.");

  const parsed = await parseBody<{ id?: number }>(request);
  if (!parsed.success) return ApiResponse.badRequest(parsed.error);

  const id =
    typeof parsed.data.id === "number"
      ? parsed.data.id
      : Number(parsed.data.id);
  if (!Number.isInteger(id) || id <= 0) {
    return ApiResponse.badRequest("A valid invite id is required.");
  }

  const deleted = await pool.query<{ email: string; role: string }>(
    `DELETE FROM staff_invites
      WHERE id = $1 AND accepted_at IS NULL
      RETURNING email, role`,
    [id],
  );
  if (deleted.rows.length === 0) {
    return ApiResponse.notFound("No pending invite with that id.");
  }

  const { email, role } = deleted.rows[0];
  const ip = (await getClientIp()) || undefined;
  await logAction(
    admin.id,
    null,
    "staff_invite_revoked",
    `Revoked pending staff invite for ${email} (role "${role}")`,
    ip,
  );

  return ApiResponse.success({ success: true, id });
});
