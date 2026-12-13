import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  getSession,
  hashPassword,
  deleteAllSessions,
  createSession,
} from "@/lib/auth";
import { reauthRefusal, verifyReauthPassword } from "@/lib/auth/reauth";
import { emitAuditEvent } from "@/lib/audit/record";
import {
  analyzePassword,
  checkPasswordRequirements,
  passwordRequirementsMet,
  unmetRequirementLabels,
  meetsMinimumPasswordScore,
} from "@/lib/auth/password-strength";
import {
  addressInUseNoticeEmail,
  profileNameChangedEmail,
  profilePasswordChangedEmail,
  sendEmail,
} from "@/lib/email/email";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";
import { sendNotificationEmail } from "@/lib/notifications/notifications";
import pool from "@/lib/database/db";
import {
  checkRateLimit,
  RATE_LIMITS,
  resetRateLimit,
} from "@/lib/rate-limiting/rate-limit";
import {
  readJsonObject,
  Validate,
  withErrorHandling,
} from "@/lib/api/api-utils";
import { getClientIp, getUserAgent } from "@/lib/api/request-utils";
import { ERROR_MESSAGES } from "@/lib/config/constants";
import { getSetting } from "@/lib/config/runtime-config";
import { sendEmailVerification } from "@/lib/auth/email-verification";
import { refuseWhileImpersonating } from "@/lib/auth/impersonation-guard";
import { cookiesRequireHttps } from "@/lib/auth/cookie-secure";
import { sessionCookieName } from "@/lib/auth/cookie-names";
import { pluralize } from "@/lib/ui/plural";

// Per account, before the lookup of whether the address is taken, so the
// lookup cannot be run faster than this whichever way it comes out.
const EMAIL_CHANGE_REQUESTER_LIMIT = {
  maxAttempts: 5,
  windowSeconds: 60 * 60,
} as const;
// Per target address: one mail of either kind a day, so the form cannot be
// used to flood an inbox, and a notice is recorded once per window.
const EMAIL_CHANGE_TARGET_LIMIT = {
  maxAttempts: 1,
  windowSeconds: 24 * 60 * 60,
} as const;

/**
 * The one mail an email change sends, to the address asked for: the link
 * when the address is free, a notice and no link when another account holds
 * it, so that change can never complete. Both branches call this the same way
 * and only after the answer is built, so neither waits on the mail server and
 * the answer cannot tell them apart. Over the per-address limit nothing is
 * sent and nothing is said. Failures are logged and give the day's allowance
 * back, since no mail left: the pending address is recorded either way, and
 * saving the change again mails anew.
 */
function mailEmailChangeTarget(
  userId: number,
  name: string,
  to: string,
  taken: boolean,
): void {
  setImmediate(async () => {
    const key = `email-change-target:${createHash("sha256").update(to).digest("hex")}`;
    try {
      const rl = await checkRateLimit({ key, ...EMAIL_CHANGE_TARGET_LIMIT });
      if (!rl.allowed) return;
      try {
        // The address belongs to another account, so its owner's language.
        if (taken)
          await sendEmail({
            to,
            ...(await addressInUseNoticeEmail(
              await resolveRecipientLocale({ email: to }),
            )),
          });
        else
          await sendEmailVerification(userId, name, to, undefined, {
            awaitSend: true,
          });
      } catch (err) {
        // No mail left, so the day's one allowance is given back: saving the
        // same address again has to be able to try again.
        await resetRateLimit(key);
        throw err;
      }
    } catch (err) {
      console.error("Failed to send the mail for an email change:", err);
    }
  });
}

/**
 * The re-authentication an email or password change has to pass, or the
 * response that refuses it.
 *
 * The strict login bucket (5 / 15 min) gates it rather than the broad
 * profile-update `api` bucket (100/hr), or a stolen session cookie gets about
 * 20x more online guesses against this exact check. What counts as proof is
 * verifyReauthPassword's call, not this route's: a password account re-enters
 * its password, and an account with no password (OAuth-only, see
 * createOAuthUser) passes the step-up that function reads for itself, for its
 * first password as much as for an address change. The status is the one it
 * gives (400 for a missing password, 403 for a wrong one or a missing
 * step-up), and `stepUp` is passed on so the profile screen knows to offer
 * the mailed code instead of a password field.
 */
async function confirmCurrentPassword(
  userId: number,
  clientIp: string,
  currentPassword: unknown,
): Promise<NextResponse | null> {
  const rl = await checkRateLimit({
    key: `profile-reauth:${userId}:${clientIp}`,
    ...RATE_LIMITS.login,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      {
        error: `Too many attempts. Try again in ${Math.ceil(rl.retryAfterSeconds / 60)} minute(s).`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(rl.retryAfterSeconds) },
      },
    );
  }

  const reauth = await verifyReauthPassword(
    userId,
    currentPassword,
    {
      missing: "Current password is required to change profile details.",
      wrong: "Current password is incorrect.",
    },
    { gate: "a profile change", actor: "user" },
  );
  if (!reauth.ok) return reauthRefusal(reauth);
  return null;
}

export const PATCH = withErrorHandling(async (request: NextRequest) => {
  const session = await getSession();
  if (!session) {
    return NextResponse.json(
      { error: ERROR_MESSAGES.UNAUTHORIZED },
      { status: 401 },
    );
  }

  // Rate limit profile updates to prevent password brute-force
  const clientIp = await getClientIp();
  const rl = await checkRateLimit({
    key: `profile-update:${session.userId}:${clientIp}`,
    ...RATE_LIMITS.api,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      {
        error: `Too many update attempts. Try again in ${Math.ceil(rl.retryAfterSeconds / 60)} minute(s).`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(rl.retryAfterSeconds) },
      },
    );
  }

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const { name, email, currentPassword, newPassword, avatarUrl } = parsed.data;

  try {
    // Changing the email redirects every future password reset, which is
    // account takeover in one step: the admin panel says so in as many words
    // and puts it behind a password prompt. Through an impersonation session
    // it needed no password and left no record, because this route writes no
    // audit row at all. Neither it nor a password change belongs to a session
    // staff opened to look at a bug. Name and avatar are deliberately not
    // covered: they are cosmetic, and staff reproducing a problem should not
    // be stopped from touching them.
    if (email !== undefined || newPassword !== undefined) {
      const refused = refuseWhileImpersonating(
        session,
        email !== undefined
          ? "Changing the account's email address"
          : "Changing the account's password",
      );
      if (refused) return refused;
    }

    // auth: changing email or password requires re-authentication (the
    // current password, or the step-up for an account that has none).
    // Without this, a stolen session cookie is enough to take over the
    // account by changing the email and then triggering a password reset, or
    // by setting a first password. Name and avatar are NOT account-takeover
    // vectors on their own (there's no follow-up step that turns "I can rename you"
    // into "I own your account" the way there is for email), so they don't
    // require it -- and no UI in the general profile tab collects a
    // password for them, unlike the dedicated change-password form, which
    // has its own current-password field wired up.
    //
    // These two predicates are the gate AND the only way into the email and
    // password writes below, so no request can skip the check and still
    // reach a write.
    const wantsEmailChange = typeof email === "string" && email.trim() !== "";
    const wantsPasswordChange = Boolean(newPassword);
    if (wantsPasswordChange && typeof newPassword !== "string") {
      return NextResponse.json(
        { error: "The new password must be text." },
        { status: 400 },
      );
    }
    const nextPassword = typeof newPassword === "string" ? newPassword : "";
    if (wantsEmailChange || wantsPasswordChange) {
      const refused = await confirmCurrentPassword(
        session.userId,
        clientIp,
        currentPassword,
      );
      if (refused) return refused;
    }

    // Get IP and user agent for security emails
    // audit-log: getClientIp respects TRUSTED_PROXY_CIDR so a forged
    // X-Forwarded-For from an untrusted client can't poison the
    // audit-log IP or the "password changed from 127.0.0.1" email.
    const ip = (await getClientIp()) || "Unknown";
    const userAgent = request.headers.get("user-agent") || "Unknown";

    // Get current user info for comparison
    const currentUser = await pool.query(
      "SELECT name, email FROM users WHERE id = $1",
      [session.userId],
    );
    const currentName = currentUser.rows[0]?.name || "";
    const currentEmail = currentUser.rows[0]?.email || "";

    // Update name. Held to the same bound signup uses: users.name is
    // VARCHAR(255), and a longer name used to reach the UPDATE and come back
    // as a 500.
    if (name !== undefined) {
      if (typeof name !== "string") {
        return NextResponse.json(
          { error: "Name must be text." },
          { status: 400 },
        );
      }
      const trimmed = name.trim();
      if (!trimmed) {
        return NextResponse.json(
          { error: "Name cannot be empty." },
          { status: 400 },
        );
      }
      const nameError = Validate.string(
        trimmed,
        "Name",
        1,
        await getSetting("MAX_NAME_LENGTH"),
      );
      if (nameError) {
        return NextResponse.json({ error: nameError }, { status: 400 });
      }

      if (trimmed !== currentName) {
        await pool.query("UPDATE users SET name = $1 WHERE id = $2", [
          trimmed,
          session.userId,
        ]);

        // Send account changes notification (non-blocking)
        const emailContent = await profileNameChangedEmail(
          await resolveRecipientLocale({ userId: session.userId }),
          currentName || "Not set",
          trimmed,
          { ipAddress: ip, userAgent },
        );
        setImmediate(() => {
          sendNotificationEmail({
            userId: session.userId,
            userEmail: currentEmail,
            type: "account_changes",
            emailContent,
          }).catch((err) =>
            console.error(
              "Failed to send profile name change notification:",
              err,
            ),
          );
        });
      }
    }

    // Set when a new address is recorded as pending. Asking to move the
    // account's recovery address is as takeover-relevant as changing the
    // password, so it rotates sessions and trusted devices the same way
    // (handled after the password branch below, which already does its own
    // rotation and returns early). A stolen cookie that predates the request
    // dies here, before the link is even opened.
    let emailChangeRequested = false;
    let pendingEmail: string | null = null;
    let pendingEmailTaken = false;

    // Update email. A blank string is a malformed email (400), not a request
    // that skipped the re-auth above.
    if (typeof email === "string" && !wantsEmailChange) {
      return NextResponse.json(
        { error: "Please enter a valid email." },
        { status: 400 },
      );
    }
    if (wantsEmailChange) {
      const trimmedEmail = email.toLowerCase().trim();
      const unchanged = trimmedEmail === currentEmail.toLowerCase();
      // The new-address rule is for a new address. Sending back the one the
      // account already holds, stored under the old any-@ rule (a self-hosted
      // admin@localhost), is not new input and is not refused.
      if (!unchanged && Validate.email(trimmedEmail)) {
        return NextResponse.json(
          { error: "Please enter a valid email." },
          { status: 400 },
        );
      }

      if (unchanged) {
        // The account's own address, sent again, is the latest word on where
        // it should live, so a change still waiting for its link is withdrawn.
        // Left in place, the earlier request won: its link stayed live and
        // could still move the account to an address its owner had just
        // taken back, a typo included. Clearing pending_email is enough to
        // kill that link, because verify-email only swaps when the token's
        // address equals it.
        await pool.query(
          "UPDATE users SET pending_email = NULL, updated_at = NOW() WHERE id = $1 AND pending_email IS NOT NULL",
          [session.userId],
        );
      } else {
        const requesterRl = await checkRateLimit({
          key: `email-change:${session.userId}`,
          ...EMAIL_CHANGE_REQUESTER_LIMIT,
        });
        if (!requesterRl.allowed) {
          return NextResponse.json(
            {
              error: `Too many email change requests. Try again in ${pluralize(Math.ceil(requesterRl.retryAfterSeconds / 60), "minute")}.`,
            },
            {
              status: 429,
              headers: { "Retry-After": String(requesterRl.retryAfterSeconds) },
            },
          );
        }

        // Taken by another account, compared the way the unique index on
        // LOWER(email) compares. This decides only which mail goes to the
        // address: answering 409 here let any signed-in account test whether
        // an address had an account, so a taken address is held as pending
        // like any other and its owner gets a notice instead of a link. The
        // pending change can then never complete, and verify-email checks
        // again for an address taken after the request.
        const existing = await pool.query(
          "SELECT id FROM users WHERE LOWER(email) = $1 AND id != $2",
          [trimmedEmail, session.userId],
        );
        pendingEmailTaken = existing.rows.length > 0;

        // auth: the new address waits in pending_email until the link mailed
        // to it is opened (verify-email swaps it in). users.email and
        // email_verified_at stay as they are, so sign-in, password resets,
        // scan alerts and invites keep going to the address the account has
        // proved. Moving the account at once let a typo strand its owner,
        // sent every notification to an inbox nobody had shown they read,
        // and let an address that belonged to someone else be claimed.
        //
        // The links already mailed die in the same transaction. As separate
        // steps, a link clicked between them, or one left behind because
        // issuing the new link threw, could still be used after the change.
        // The DELETE goes first so this locks the token rows and then the
        // user row, the order verify-email locks them in, and a racing click
        // waits instead of deadlocking. A link already bound to this same
        // address is kept: it can only make this change, and a repeat
        // request inside the per-address mail window sends no new one, so
        // deleting it would leave the owner no working link for a day.
        const tx = await pool.connect();
        try {
          await tx.query("BEGIN");
          await tx.query(
            "DELETE FROM email_verification_tokens WHERE user_id = $1 AND email IS DISTINCT FROM $2",
            [session.userId, trimmedEmail],
          );
          await tx.query(
            "UPDATE users SET pending_email = $1, updated_at = NOW() WHERE id = $2",
            [trimmedEmail, session.userId],
          );
          await tx.query("COMMIT");
        } catch (err) {
          await tx.query("ROLLBACK");
          throw err;
        } finally {
          tx.release();
        }
        emailChangeRequested = true;
        pendingEmail = trimmedEmail;
        // The link is bound to the pending address (the token row records
        // it), so it can move the account there and nowhere else. "Your
        // address was changed" goes to the old address from verify-email,
        // once it is true. Mailed by mailEmailChangeTarget after the answer.
      }
    }

    // Update avatar
    if (typeof avatarUrl === "string") {
      // strict avatar validation. The previous
      // check only verified the data: URL prefix — it would happily accept
      // `data:image/svg+xml;base64,<SVG with inline script>` and store it
      // in the DB, ready to render as XSS. Now uses lib/uploads/avatar.ts
      // to enforce MIME allowlist (png/jpeg only — SVG is rejected),
      // magic-bytes check, and its size and dimension caps.
      const { deleteAvatarFilesIfLocal, saveAvatarFile } =
        await import("@/lib/uploads/avatar-storage");

      let storedValue: string | null;
      if (avatarUrl === "") {
        // Clearing: drop any stored avatar row and null the column so
        // nothing is left behind.
        await deleteAvatarFilesIfLocal(session.userId);
        storedValue = null;
      } else if (!avatarUrl.startsWith("data:")) {
        // Only an uploaded image is taken here. Any string that began with
        // https://cdn.discordapp.com/ used to be stored as-is, unbounded and
        // unchecked: another user's picture, a channel attachment, a URL of
        // any length. Using the linked Discord or GitHub picture is
        // PATCH /account/discord or /account/github with syncAvatar, which
        // builds the URL from the account's own linked id.
        return NextResponse.json(
          {
            error:
              "Upload an image file. To use your Discord or GitHub picture, sync it from Connected accounts.",
          },
          { status: 400 },
        );
      } else {
        const { validateAvatarDataUrl } = await import("@/lib/uploads/avatar");
        const result = validateAvatarDataUrl(avatarUrl);
        if (!result.valid) {
          return NextResponse.json({ error: result.reason }, { status: 400 });
        }
        // The validated bytes go into the user_avatars table (Postgres);
        // avatar_url holds the same-origin path the GET /api/v3/avatar
        // route resolves back to them.
        storedValue = await saveAvatarFile(
          session.userId,
          result.mime,
          result.bytes,
        );
      }
      await pool.query("UPDATE users SET avatar_url = $1 WHERE id = $2", [
        storedValue,
        session.userId,
      ]);
    }

    // Update password
    if (wantsPasswordChange) {
      // auth: current password already verified above (sensitive-change branch).
      // Advisory strength gate first (common/low-entropy passwords), matching
      // signup and reset-password -- the profile change was the one path that
      // let a user rotate to "Password1!".
      const pwAnalysis = analyzePassword(nextPassword);
      if (!meetsMinimumPasswordScore(pwAnalysis.score)) {
        return NextResponse.json(
          {
            error:
              "Password is too weak. " +
              (pwAnalysis.feedback.warnings[0] ||
                "Use a longer phrase or mix character types."),
          },
          { status: 400 },
        );
      }

      // Same hard requirements signup and reset-password enforce (length,
      // case, digit, symbol, not built from the account's own email/name).
      const minLength = await getSetting("PASSWORD_MIN_LENGTH");
      const pwRequirements = checkPasswordRequirements(
        nextPassword,
        { email: currentEmail, name: currentName },
        minLength,
      );
      if (!passwordRequirementsMet(pwRequirements)) {
        return NextResponse.json(
          {
            error: `Password needs: ${unmetRequirementLabels(pwRequirements).join(", ")}.`,
          },
          { status: 400 },
        );
      }

      const newHash = await hashPassword(nextPassword);
      await pool.query("UPDATE users SET password_hash = $1 WHERE id = $2", [
        newHash,
        session.userId,
      ]);

      // session: invalidate ALL other sessions on password change.
      // A stolen session cookie would otherwise stay valid for the
      // full 7-day TTL even after a legitimate password rotation.
      // Mirror the reset-password flow: kill all sessions, then
      // re-create the current session so the user is not
      // immediately logged out.
      await deleteAllSessions(session.userId);
      // Also clear trusted devices, exactly as reset-password does: someone
      // rotating their password on suspicion of compromise must not leave a
      // planted device_trust row that keeps skipping 2FA on the attacker's
      // machine.
      await pool.query("DELETE FROM device_trust WHERE user_id = $1", [
        session.userId,
      ]);
      // An API key outlives every credential the two statements above clear.
      // It is minted from a session, carries no cookie, and validateApiKey
      // checks only revoked_at and the account's disabled_at, so an attacker
      // who reached a session long enough to POST /api/v3/keys keeps the scan
      // API, the full history and DELETE on it after the victim has done the
      // one thing the product tells them to do. Bearer requests are exempt from
      // the CSRF check and carry no Origin, so nothing browser-side would ever
      // show it. This is the statement the admin panel's force_logout_all
      // already runs; the account's own recovery path just never called it.
      const revokedKeys = await pool.query(
        "UPDATE api_keys SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL",
        [session.userId],
      );
      if (revokedKeys?.rowCount) {
        emitAuditEvent({
          event: "api_key.bulk_revoked",
          targetUserId: session.userId,
          metadata: { count: revokedKeys.rowCount, reason: "password change" },
        });
      }
      // A password-reset token outlives the password it was issued against.
      // Those rows reference no hash, and nothing here cleared them, so an
      // unclicked emailed link stayed live after a voluntary change. The
      // realistic path is the one the comments above already describe: a user
      // rotates their password BECAUSE they suspect compromise, and the link
      // sitting in their mailbox resets it again. Every other path that needs
      // to already does this (account deletion, the admin reset, and
      // forgot-password on re-issue).
      await pool.query("DELETE FROM password_reset_tokens WHERE user_id = $1", [
        session.userId,
      ]);
      const uaForSession = await getUserAgent();
      const newSessionId = await createSession(
        session.userId,
        ip,
        uaForSession,
      );

      // Send password change notification (non-blocking, respects user prefs)
      const emailContent = await profilePasswordChangedEmail(
        await resolveRecipientLocale({ userId: session.userId }),
        {
          ipAddress: ip,
          userAgent,
        },
      );
      setImmediate(() => {
        sendNotificationEmail({
          userId: session.userId,
          userEmail: currentEmail,
          type: "password_changes",
          emailContent,
        }).catch((err) =>
          console.error("Failed to send password change notification:", err),
        );
      });

      // Fetch updated user info
      const updated = await pool.query(
        "SELECT id, email, name, avatar_url FROM users WHERE id = $1",
        [session.userId],
      );

      const response = NextResponse.json({
        userId: updated.rows[0].id,
        email: updated.rows[0].email,
        name: updated.rows[0].name,
        avatarUrl: updated.rows[0].avatar_url || null,
        ...(pendingEmail ? { pendingEmail } : {}),
        message:
          "Profile updated successfully. All other sessions have been signed out for security.",
        sessionInvalidated: true,
      });
      // Replace the rotated session cookie with the freshly-issued one.
      // auth: use the live SESSION_MAX_AGE_DAYS setting (converted to
      // seconds) so this matches what createSession sets — a hardcoded
      // literal here would drift from the admin-configured value.
      const sessionMaxAgeDays = await getSetting("SESSION_MAX_AGE_DAYS");
      response.cookies.set(sessionCookieName(), newSessionId, {
        httpOnly: true,
        secure: cookiesRequireHttps(),
        sameSite: "lax",
        path: "/",
        maxAge: sessionMaxAgeDays * 24 * 60 * 60,
      });
      if (pendingEmail) {
        mailEmailChangeTarget(
          session.userId,
          currentName,
          pendingEmail,
          pendingEmailTaken,
        );
      }
      return response;
    }

    // Fetch updated user info
    const updated = await pool.query(
      "SELECT id, email, name, avatar_url FROM users WHERE id = $1",
      [session.userId],
    );

    // session: an email change rotates sessions and trusted devices too.
    // Only the password branch above used to do this, so an attacker holding
    // a stolen cookie could keep every other session (and every device_trust
    // row that skips 2FA) alive for the full session TTL while the account
    // moved. Reached only when no password was changed: that branch returns
    // above after doing exactly this.
    if (emailChangeRequested) {
      await deleteAllSessions(session.userId);
      await pool.query("DELETE FROM device_trust WHERE user_id = $1", [
        session.userId,
      ]);
      const uaForSession = await getUserAgent();
      const newSessionId = await createSession(
        session.userId,
        ip,
        uaForSession,
      );
      const response = NextResponse.json({
        userId: updated.rows[0].id,
        email: updated.rows[0].email,
        name: updated.rows[0].name,
        avatarUrl: updated.rows[0].avatar_url || null,
        pendingEmail,
        message: `We sent a confirmation link to ${pendingEmail}. Your email changes once you open it. All other sessions have been signed out for security.`,
        sessionInvalidated: true,
      });
      const sessionMaxAgeDays = await getSetting("SESSION_MAX_AGE_DAYS");
      response.cookies.set(sessionCookieName(), newSessionId, {
        httpOnly: true,
        secure: cookiesRequireHttps(),
        sameSite: "lax",
        path: "/",
        maxAge: sessionMaxAgeDays * 24 * 60 * 60,
      });
      if (pendingEmail) {
        mailEmailChangeTarget(
          session.userId,
          currentName,
          pendingEmail,
          pendingEmailTaken,
        );
      }
      return response;
    }

    return NextResponse.json({
      userId: updated.rows[0].id,
      email: updated.rows[0].email,
      name: updated.rows[0].name,
      avatarUrl: updated.rows[0].avatar_url || null,
      message: "Profile updated successfully.",
    });
  } catch {
    return NextResponse.json(
      { error: "Failed to update profile." },
      { status: 500 },
    );
  }
});
