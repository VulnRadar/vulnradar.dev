import { getSession, destroySession } from "@/lib/auth";
import { reauthRefusal, verifyReauthAgainstHash } from "@/lib/auth/reauth";
import pool from "@/lib/database/db";
import { ApiResponse, parseBody, withErrorHandling } from "@/lib/api/api-utils";
import { ERROR_MESSAGES } from "@/lib/config/constants";
import { getClientIp } from "@/lib/api/request-utils";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limiting/rate-limit";
import { deleteAvatarFilesIfLocal } from "@/lib/uploads/avatar-storage";
import { deleteUserAccountData } from "@/lib/auth/account-deletion";
import { cancelSubscriptionsBeforeDeletion } from "@/lib/billing/cancel-before-deletion";
import { hasGodMode, isStaffRole } from "@/lib/auth/permissions-client";
import { sendEmail, accountDeletedEmail } from "@/lib/email/email";
import { normalizeLocale } from "@/lib/i18n/recipient-locale";
import { refuseWhileImpersonating } from "@/lib/auth/impersonation-guard";
import { TOO_MANY_ATTEMPTS } from "@/lib/api/retry-in";
import { revokeStoredGithubToken } from "@/lib/github/github-connections";
import { revokeStoredDiscordTokens } from "@/lib/discord/revoke";
import { recordAuditEvent } from "@/lib/audit/record";
import {
  findBlockingTeams,
  TeamOwnershipBlockedError,
  teamOwnershipResponse,
} from "@/lib/auth/team-ownership-guard";

/**
 * The teams that hold this account's deletion back, for the Data tab to show
 * before anyone types a password. The same list a refused POST answers with.
 */
export const GET = withErrorHandling(async () => {
  const session = await getSession();
  if (!session) {
    return ApiResponse.unauthorized(ERROR_MESSAGES.UNAUTHORIZED);
  }
  return ApiResponse.success({
    teams: await findBlockingTeams(pool, session.userId),
  });
});

export const POST = withErrorHandling(async (request: Request) => {
  const session = await getSession();
  if (!session) {
    return ApiResponse.unauthorized(ERROR_MESSAGES.UNAUTHORIZED);
  }
  // Irreversible, and it erases the audit trail's subject along with
  // everything else. Deleting a customer's account is an admin action with
  // its own confirmation and its own log entry.
  const refused = refuseWhileImpersonating(session, "Deleting the account");
  if (refused) return refused;

  // auth: rate-limit password verification so a stolen session cookie
  // cannot be used to brute-force the account password through this
  // endpoint. Same cap as login (5 attempts / 15 min).
  const ip = await getClientIp();
  const rl = await checkRateLimit({
    key: `account-delete:${session.userId}:${ip}`,
    ...RATE_LIMITS.login,
  });
  if (!rl.allowed) {
    return ApiResponse.tooManyRequests(
      TOO_MANY_ATTEMPTS("attempts", rl.retryAfterSeconds),
      rl.retryAfterSeconds,
    );
  }

  // account: confirm it is the owner before deletion. Without this, a stolen
  // session cookie is enough to permanently destroy the account. The
  // grace-period follow-up (mark-disabled-then-purge-after-7d) is tracked
  // separately.
  //
  // A password account re-enters its password. An OAuth-only account
  // (GitHub/Discord sign-up that never set a password, see
  // users.password_hash) used to skip the check and be deleted on the
  // session alone, which is the one hole the step-up left open after it
  // closed the same one on every other re-auth: it now confirms with the
  // code mailed to its address, like every other sensitive change
  // (lib/auth/reauth.ts). The frontend's "type DELETE to confirm" step is
  // still required either way.
  const pwRow = await pool.query<{
    password_hash: string | null;
    email: string;
    name: string | null;
    role: string | null;
    locale: string | null;
  }>(
    "SELECT password_hash, email, name, role, locale FROM users WHERE id = $1",
    [session.userId],
  );
  // No row at all (a stale/corrupted session referencing an already-gone
  // user) must fail closed, the same as a wrong password.
  if (!pwRow.rows[0]) {
    return ApiResponse.badRequest("Password is incorrect.");
  }
  // The admin panel refuses this on your own account, and this route used to
  // be the way round it. Boot promotes the lowest-id account whenever no
  // super_admin exists, so the delete would also hand god mode to the oldest
  // remaining account. Read from the row, not the session, which can be stale.
  if (hasGodMode(pwRow.rows[0].role)) {
    return ApiResponse.forbidden(
      "Cannot perform this action on your own account. A super admin account cannot be deleted.",
    );
  }
  // Every other staff role too: the account carries rows and access that other
  // people depend on, and the demotion is what records that it is going away.
  if (isStaffRole(pwRow.rows[0].role)) {
    return ApiResponse.forbidden(
      "Staff accounts cannot be deleted from here. Ask a super admin to remove your staff role first, then delete the account.",
    );
  }

  const storedHash = pwRow.rows[0].password_hash;
  // The body only carries a password, so an account with none sends nothing
  // this route reads.
  let currentPassword: unknown;
  if (storedHash) {
    const parsed = await parseBody<{ currentPassword?: unknown }>(request);
    if (!parsed.success) return ApiResponse.badRequest(parsed.error);
    currentPassword = parsed.data.currentPassword;
  }
  const reauth = await verifyReauthAgainstHash(
    session.userId,
    storedHash,
    currentPassword,
    {
      missing: "Re-enter your password to confirm account deletion.",
      wrong: "Password is incorrect.",
    },
    { gate: "account deletion", actor: "user" },
  );
  // 400 for a missing or a wrong password, which is what this route has
  // always answered, and a 403 with `stepUp: true` for an account with no
  // password that has not confirmed by email yet.
  if (!reauth.ok) return reauthRefusal(reauth, 400, 400);

  // Capture the address and name BEFORE the purge: deleteUserAccountData
  // removes the users row (email included), so the confirmation below has to
  // be built from values read now, while the row still exists.
  const deletedEmail = pwRow.rows[0].email;
  const deletedName = pwRow.rows[0].name;
  // Read now for the same reason: after the purge there is no account left
  // for sendEmail to look the recipient's language up from.
  const deletedLocale = normalizeLocale(pwRow.rows[0].locale);

  // Before the subscription is cancelled and the connections revoked, neither
  // of which a refusal can give back. deleteUserAccountData checks again under
  // the row lock, which is the check that holds against a member joining now.
  const blocking = await findBlockingTeams(pool, session.userId);
  if (blocking.length > 0) return teamOwnershipResponse(blocking);

  // Last of the refusals on purpose: an attempt that fails the password check
  // must not be able to end anybody's subscription.
  if (!(await cancelSubscriptionsBeforeDeletion(session.userId))) {
    const unavailable = ApiResponse.error(
      "We could not cancel your subscription with Stripe, so your account was not deleted. Try again in a minute.",
      503,
    );
    unavailable.headers.set("Retry-After", "60");
    return unavailable;
  }

  // Before the purge, because the rows hold the only copy of the tokens, and
  // past every refusal, because a revoked connection cannot be given back.
  // Neither call can throw: a provider outage must not keep the account.
  await Promise.all([
    revokeStoredGithubToken(session.userId),
    revokeStoredDiscordTokens(session.userId),
  ]);

  // Shares the exact same deletion logic app/api/v3/admin/route.ts's
  // delete_account handler uses -- see lib/auth/account-deletion.ts's own
  // doc comment for why this used to be two independently-maintained
  // lists (this route relied on DB CASCADE almost entirely, admin's did
  // ~24 explicit DELETEs) and why that was a real risk of the two paths
  // leaving different residual data behind.
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Inside the transaction and before the purge, so the row exists only if
    // the account really went, and the purge files it the way it files every
    // other row this account wrote. No address: the row outlives an account
    // whose owner asked for its data to go. Staff are refused above.
    await recordAuditEvent(
      {
        event: "account.self_deleted",
        adminId: session.userId,
        targetUserId: session.userId,
        metadata: { wasStaff: false },
      },
      { client },
    );
    await deleteUserAccountData(client, session.userId);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    // A member joined one of the teams after the check above. Nothing was
    // deleted and no mail goes out.
    if (err instanceof TeamOwnershipBlockedError) {
      return teamOwnershipResponse(err.teams);
    }
    throw err;
  } finally {
    client.release();
  }

  // Best-effort: the user row is already gone, so an avatar file left on
  // disk would never be referenced again. Not part of the transaction
  // above (filesystem writes don't roll back with SQL).
  await deleteAvatarFilesIfLocal(session.userId);

  // Clear the session cookie
  await destroySession();

  // Final step: confirm the purge to the address captured before it ran.
  // Best-effort -- the account is already gone whether or not this sends, so
  // a mail failure must never turn a successful deletion into an error.
  sendEmail({
    to: deletedEmail,
    ...accountDeletedEmail(deletedName),
    locale: deletedLocale,
  }).catch((err) => console.error("Account deleted email failed:", err));

  return ApiResponse.success({ message: "Account deleted successfully" });
});
