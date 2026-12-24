import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  getSession,
  deleteAllSessions,
  listUserSessions,
  hashSessionId,
} from "@/lib/auth";
import { sessionCookieName } from "@/lib/auth/cookie-names";
import { ApiResponse, withErrorHandling } from "@/lib/api/api-utils";
import { summarizeUserAgent } from "@/lib/auth/user-agent-summary";
import pool from "@/lib/database/db";
import { getClientIp, getUserAgent } from "@/lib/api/request-utils";
import { sendNotificationEmail } from "@/lib/notifications/notifications";
import { sessionRevokedEmail } from "@/lib/email/email";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";
import { cookiesRequireHttps } from "@/lib/auth/cookie-secure";
import { logError } from "@/lib/logging/log";
import { refuseWhileImpersonating } from "@/lib/auth/impersonation-guard";

/**
 * List the caller's own active sessions. Session-owner-only: always
 * scoped to `session.userId` (see listUserSessions()'s WHERE user_id = $1),
 * with no admin bypass -- staff already have their own view of any user's
 * sessions in app/api/v3/admin/route.ts (section=user-detail).
 *
 * Each session's stored `id` (itself the digest of the cookie's bearer
 * token -- see createSession in lib/auth/auth.ts) is never sent to the
 * client. hashSessionId() gives the response an opaque identifier that
 * DELETE /api/v3/auth/sessions/[id] can resolve back to the stored id
 * (still scoped to this same user), without ever exposing a value that
 * could be used as a WHERE-clause argument against the sessions table.
 */
export const GET = withErrorHandling(async () => {
  const session = await getSession();
  if (!session?.userId) {
    return ApiResponse.unauthorized();
  }

  const cookieStore = await cookies();
  const currentSessionId = cookieStore.get(sessionCookieName())?.value;

  const sessions = await listUserSessions(session.userId);

  return NextResponse.json({
    sessions: sessions.map((s) => ({
      id: hashSessionId(s.id),
      ipAddress: s.ip_address,
      ipv4Address: s.ipv4_address,
      device: summarizeUserAgent(s.user_agent),
      createdAt: s.created_at,
      expiresAt: s.expires_at,
      // The cookie holds the raw bearer token and sessions.id holds its
      // digest, so this comparison has to hash before it compares. It used
      // to be a direct `s.id === currentSessionId`, which was correct only
      // while the two were the same string (AUDIT-012#auth-07).
      isCurrent: currentSessionId
        ? s.id === hashSessionId(currentSessionId)
        : false,
    })),
  });
});

export const DELETE = withErrorHandling(async () => {
  const session = await getSession();
  if (!session?.userId) {
    return ApiResponse.unauthorized();
  }

  // It signs the customer out on every device, wipes their trusted devices
  // and mails them an alert they would read as a break-in.
  const refused = refuseWhileImpersonating(session, "Signing out everywhere");
  if (refused) return refused;

  // Delete all sessions for this user (including current one)
  await deleteAllSessions(session.userId);
  // And every remembered device. "Sign out everywhere" is what someone does
  // after spotting a device they do not recognise, and a trusted-device row
  // left behind let that same browser skip the second factor on its next
  // sign-in.
  await pool.query("DELETE FROM device_trust WHERE user_id = $1", [
    session.userId,
  ]);

  // Clear the session cookie with the options createSession set it with: the
  // previous code used the literal name "session", which matched nothing,
  // and over HTTPS the cookie is __Host- prefixed, which a browser only
  // accepts an expiry for when it is Secure with Path=/.
  const cookieStore = await cookies();
  cookieStore.set(sessionCookieName(), "", {
    httpOnly: true,
    secure: cookiesRequireHttps(),
    sameSite: "lax",
    maxAge: 0,
    path: "/",
  });

  // Notify the account owner that every session was signed out. Gated on the
  // session_alerts preference. IP/device and the address are read here, while
  // the request context is still live; the send itself is deferred and
  // best-effort so a mail failure never affects the sign-out that already
  // happened above.
  const [emailRes, keysRes, ipAddress, userAgent] = await Promise.all([
    pool.query<{ email: string }>("SELECT email FROM users WHERE id = $1", [
      session.userId,
    ]),
    // API keys are not sessions and keep working after this. The count lets
    // the page say so and offer to revoke them, rather than promising a full
    // sign-out while Bearer access is still live.
    pool.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM api_keys WHERE user_id = $1 AND revoked_at IS NULL",
      [session.userId],
    ),
    getClientIp(),
    getUserAgent(),
  ]);
  const userEmail = emailRes.rows[0]?.email;
  if (userEmail) {
    setImmediate(() => {
      (async () =>
        sendNotificationEmail({
          userId: session.userId,
          userEmail,
          type: "session_alerts",
          emailContent: await sessionRevokedEmail(
            await resolveRecipientLocale({ userId: session.userId }),
            { ipAddress, userAgent },
          ),
        }))().catch((err) =>
        logError("auth", "session revoked email failed", err, {
          userId: session.userId,
        }),
      );
    });
  }

  return NextResponse.json({
    success: true,
    message: "All sessions revoked",
    activeApiKeys: Number(keysRes.rows[0]?.count ?? 0),
  });
});
