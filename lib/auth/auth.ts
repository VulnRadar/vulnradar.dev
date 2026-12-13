import { cookies } from "next/headers";
import {
  LOCALE_COOKIE,
  LOCALE_COOKIE_MAX_AGE,
  isLocale,
} from "@/lib/i18n/config";
import { randomBytes, createHash } from "node:crypto";
import { hashPassword, needsRehash } from "@/lib/auth/password-hash";
import pool from "@/lib/database/db";
import { AUTH_CLEANUP_INTERVAL } from "@/lib/config/constants";
import {
  getClientIp,
  getUserAgent,
  ipsInSameSubnet,
} from "@/lib/api/request-utils";
import { getSetting, getSettings } from "@/lib/config/runtime-config";
import { sendNotificationEmail } from "@/lib/notifications/notifications";
import { newLoginEmail, isEmailConfigured } from "@/lib/email/email";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";
import { cookiesRequireHttps } from "@/lib/auth/cookie-secure";
import {
  deleteAuthCookie,
  impersonationReturnCookieName,
  sessionCookieName,
} from "@/lib/auth/cookie-names";
import { logError } from "@/lib/logging/log";
import { emitAuditEvent } from "@/lib/audit/record";

const CLEANUP_INTERVAL = AUTH_CLEANUP_INTERVAL;

let lastCleanupTime = 0;

// Password hashing lives in ./password-hash so it can be unit tested against
// the real scrypt primitive. Re-exported here to keep existing imports stable.
export {
  hashPassword,
  verifyPassword,
  needsRehash,
} from "@/lib/auth/password-hash";

/**
 * Rewrite a stored hash at the current scrypt cost, after `password` has
 * just been verified against it. Called by login, the one place the password
 * is in hand.
 *
 * Pre-2.3.0 hashes ("salt:hash" at N=16384) are about eight times cheaper to
 * crack than current ones, and the accounts still holding them are the
 * oldest, which tend to be the most privileged. Nothing ever upgraded them.
 *
 * Guarded on the hash it replaces, so a password change landing in between
 * is never overwritten with the old password. Best effort: the owner has
 * proved the password, and a failed upgrade is simply tried again next time.
 */
export async function upgradePasswordHash(
  userId: number,
  password: string,
  storedHash: string,
): Promise<void> {
  if (!needsRehash(storedHash)) return;
  try {
    await pool.query(
      "UPDATE users SET password_hash = $1 WHERE id = $2 AND password_hash = $3",
      [await hashPassword(password), userId, storedHash],
    );
  } catch (err) {
    logError("auth", "password rehash failed", err, { userId });
  }
}

// Session management
//
// The value in the cookie and the value in the database are NOT the same
// string. `generateSessionId` mints the bearer token that goes in the
// cookie; `hashSessionId` (below) derives the sessions.id primary key from
// it. Sessions used to be the one credential class in this codebase stored
// verbatim: password-reset tokens, email-verification tokens, staff-invite
// tokens, share tokens and email 2FA codes are all hashed before storage
// precisely so a database read cannot be replayed, while a read of the
// sessions table handed out ready-to-paste cookies for every signed-in
// user, admins included (AUDIT-012#auth-07). sha256 rather than a password
// hash is the right primitive here: the token is 32 CSPRNG bytes, so there
// is no guessable input to slow down, only a stored value to make
// non-replayable.
//
// sha256 hex is 64 characters, exactly the width of the existing
// VARCHAR(64) column, so no schema change is needed. Session rows written
// before this shipped no longer match their cookie, so those users are
// signed out once and log back in; the orphaned rows age out through the
// ordinary expires_at cleanup.
function generateSessionId(): string {
  return randomBytes(32).toString("hex");
}

export async function createSession(
  userId: number,
  ipAddress?: string,
  userAgent?: string,
): Promise<string> {
  const sessionToken = generateSessionId();
  const sessionId = hashSessionId(sessionToken);

  // auth: two distinct, independently admin-configurable lifetimes.
  // SESSION_TIMEOUT_DAYS is how long the session stays valid server-side
  // (the DB row's expires_at, checked on every getSession() call).
  // SESSION_MAX_AGE_DAYS is the browser cookie's own Max-Age, which the
  // registry help text says should stay <= the session lifetime.
  const { SESSION_TIMEOUT_DAYS, SESSION_MAX_AGE_DAYS } = await getSettings([
    "SESSION_TIMEOUT_DAYS",
    "SESSION_MAX_AGE_DAYS",
  ] as const);
  const sessionMaxAgeMs = SESSION_TIMEOUT_DAYS * 24 * 60 * 60 * 1000;
  const cookieMaxAgeSeconds = SESSION_MAX_AGE_DAYS * 24 * 60 * 60;
  const expiresAt = new Date(Date.now() + sessionMaxAgeMs);

  await pool.query(
    "INSERT INTO sessions (id, user_id, expires_at, ip_address, user_agent) VALUES ($1, $2, $3, $4, $5)",
    [sessionId, userId, expiresAt, ipAddress || null, userAgent || null],
  );

  const cookieStore = await cookies();
  cookieStore.set(sessionCookieName(), sessionToken, {
    httpOnly: true,
    secure: cookiesRequireHttps(),
    sameSite: "lax",
    path: "/",
    maxAge: cookieMaxAgeSeconds,
  });

  // The language this account chose, carried into the cookie rendering reads
  // (lib/i18n/request.ts). Without it, signing in on a new browser showed the
  // site in whatever language that browser asks for until the setting was
  // opened and saved again. Best-effort: a session is not worth failing over
  // a preference.
  try {
    const saved = await pool.query<{ locale: string | null }>(
      "SELECT locale FROM users WHERE id = $1",
      [userId],
    );
    const locale = saved.rows[0]?.locale;
    if (isLocale(locale)) {
      cookieStore.set(LOCALE_COOKIE, locale, {
        httpOnly: true,
        secure: cookiesRequireHttps(),
        sameSite: "lax",
        path: "/",
        maxAge: LOCALE_COOKIE_MAX_AGE,
      });
    }
  } catch {
    // The site simply stays in the language the browser asked for.
  }

  // The RAW token, not the stored id: callers that set the cookie
  // themselves (app/api/v3/auth/update/route.ts after a password or email
  // change) need the bearer value, and the stored id is derivable from it
  // but not the other way round.
  return sessionToken;
}

/**
 * Drop the session cookie, tolerating a read-only cookie store.
 *
 * getSession() is called from server components (the /credits pages) as well
 * as route handlers, and Next only lets the latter write cookies: a
 * cookies().delete() in a server component throws. Left bare, a stale or
 * expired cookie turned the whole page into a 500 instead of the signed-out
 * view. The row is already gone and getSession() is about to return null
 * either way, so a cookie that cannot be cleared here is cleared the next
 * time the browser reaches a route handler.
 */
function clearSessionCookie(
  cookieStore: Awaited<ReturnType<typeof cookies>>,
): void {
  try {
    deleteAuthCookie(cookieStore, sessionCookieName());
  } catch {
    // Read-only cookie store (server component render); see above.
  }
}

export async function getSession(): Promise<{
  userId: number;
  email: string;
  name: string | null;
  tosAcceptedAt: string | null;
  role: string;
  /** Set when this session was created via admin impersonation (see
   *  lib/auth/impersonation.ts) -- the id of the staff member impersonating,
   *  not the signed-in user. Undefined for an ordinary login session. */
  impersonatedBy?: number;
} | null> {
  // Run cleanup every 24 hours
  const now = Date.now();
  if (now - lastCleanupTime > CLEANUP_INTERVAL) {
    lastCleanupTime = now;
    cleanupExpiredSessions().catch((err) =>
      logError("auth", "expired session cleanup failed", err),
    );
  }

  const cookieStore = await cookies();
  const sessionToken = cookieStore.get(sessionCookieName())?.value;

  if (!sessionToken) return null;

  // The cookie carries the bearer token; the table is keyed on its digest.
  const sessionId = hashSessionId(sessionToken);

  const result = await pool.query(
    `SELECT s.user_id, s.expires_at, s.ip_address, s.impersonated_by, u.email, u.name, u.tos_accepted_at, u.disabled_at, u.role
       FROM sessions s
              JOIN users u ON s.user_id = u.id
       WHERE s.id = $1`,
    [sessionId],
  );

  if (result.rows.length === 0) {
    clearSessionCookie(cookieStore);
    return null;
  }

  const session = result.rows[0];

  // If account is disabled or session expired, nuke the session + cookie
  if (session.disabled_at || new Date(session.expires_at) < new Date()) {
    await pool.query("DELETE FROM sessions WHERE id = $1", [sessionId]);
    clearSessionCookie(cookieStore);
    return null;
  }

  // ip-binding: optional defense against a stolen session cookie being
  // replayed from a different network (off by default; see
  // lib/config/config-values.ts). A mismatch is handled exactly like an
  // expired session above — the session row and cookie are cleared and
  // the caller has to log in again — never a permanent lock. The account
  // owner is notified in case it genuinely wasn't them.
  const ipOk = await checkSessionIpBinding(sessionId, session);
  if (!ipOk) {
    clearSessionCookie(cookieStore);
    return null;
  }

  return {
    userId: session.user_id,
    email: session.email,
    name: session.name,
    tosAcceptedAt: session.tos_accepted_at || null,
    role: session.role || "user",
    ...(session.impersonated_by
      ? { impersonatedBy: session.impersonated_by as number }
      : {}),
  };
}

/**
 * ip-binding: returns false (and deletes the session row) when the
 * current request's IP is not in the same subnet as the IP the session
 * was created with. Returns true (no-op) when the feature is disabled,
 * when no IP was recorded at creation (older sessions, or a client IP
 * that could not be determined), or when the current IP can't be
 * determined either — this is a defense-in-depth check layered on top of
 * the session cookie itself, not the primary auth boundary, so it fails
 * open rather than locking users out on infrastructure it can't read.
 */
export async function checkSessionIpBinding(
  sessionId: string,
  session: { user_id: number; ip_address: string | null; email: string },
): Promise<boolean> {
  const settings = await getSettings([
    "SESSION_IP_BINDING_ENABLED",
    "SESSION_IP_BINDING_IPV4_PREFIX",
    "SESSION_IP_BINDING_IPV6_PREFIX",
  ] as const);
  if (!settings.SESSION_IP_BINDING_ENABLED) return true;

  const boundIp = session.ip_address;
  if (!boundIp || boundIp === "unknown") return true;

  const currentIp = await getClientIp();
  if (!currentIp || currentIp === "unknown") return true;

  if (
    ipsInSameSubnet(
      currentIp,
      boundIp,
      Number(settings.SESSION_IP_BINDING_IPV4_PREFIX),
      Number(settings.SESSION_IP_BINDING_IPV6_PREFIX),
    )
  ) {
    return true;
  }

  await pool.query("DELETE FROM sessions WHERE id = $1", [sessionId]);

  const userAgent = await getUserAgent();
  await notifySessionIpMismatch({
    userId: session.user_id,
    userEmail: session.email,
    previousIp: boundIp,
    currentIp,
    userAgent,
  });

  return false;
}

/**
 * ip-binding: best-effort notification for a session IP mismatch — a
 * security_alerts row for the admin-facing alert surface, plus the same
 * "new login" email already sent on a fresh login (see
 * app/api/v3/auth/login/route.ts), reused here rather than adding a new
 * template for what is, from the account owner's point of view, the same
 * event: "your account was just accessed from somewhere new." Awaited by
 * the caller (the mismatch path is rare, so the extra latency is an
 * acceptable trade for not having a dangling background promise) but
 * never throws itself, so a notification failure cannot turn into an
 * unhandled rejection or change whether the request is treated as
 * authenticated.
 */
async function notifySessionIpMismatch(params: {
  userId: number;
  userEmail: string;
  previousIp: string;
  currentIp: string;
  userAgent: string;
}): Promise<void> {
  const { userId, userEmail, previousIp, currentIp, userAgent } = params;

  await pool
    .query<{ id: number }>(
      `INSERT INTO security_alerts
         (user_id, alert_type, severity, description, details, ip_address, user_agent)
       VALUES ($1, 'session_ip_mismatch', 'medium', $2, $3, $4, $5)
       RETURNING id`,
      [
        userId,
        "Session used from a different network than it was created on. The session was ended and the user will need to log in again.",
        JSON.stringify({ previousIp, currentIp }),
        currentIp,
        userAgent,
      ],
    )
    .then((inserted) =>
      emitAuditEvent({
        event: "security.alert_raised",
        targetUserId: userId,
        targetRef: inserted.rows[0]?.id,
        ip: currentIp,
        metadata: {
          alertId: inserted.rows[0]?.id,
          alertType: "session_ip_mismatch",
        },
      }),
    )
    .catch((err) =>
      logError("auth", "session_ip_mismatch alert insert failed", err, {
        userId,
      }),
    );

  try {
    const emailContent = await newLoginEmail(
      await resolveRecipientLocale({ userId: userId }),
      { kind: "newNetwork" },
      currentIp,
      {
        ipAddress: currentIp,
        userAgent,
      },
    );
    await sendNotificationEmail({
      userId,
      userEmail,
      type: "login_alerts",
      emailContent,
    });
  } catch (err) {
    logError("auth", "session_ip_mismatch email failed", err, { userId });
  }
}

/**
 * Evict every session and trusted device for a user except the caller's own.
 *
 * Turning 2FA ON is a privilege change, and it was the only one that left
 * existing sessions standing: password change, password reset, email change
 * and 2FA *disable* all clear both tables. So the most common reaction to a
 * suspected compromise, switching 2FA on, left the attacker's stolen session
 * alive for its full remaining lifetime while the account displayed "2FA
 * enabled". A planted device_trust row is the same defect one layer down: it
 * skips the 2FA prompt the user has just turned on, on exactly the machine
 * that mattered.
 *
 * The caller's own session survives, because logging someone out in the
 * middle of enrolling in 2FA is how people end up locked out of an account
 * they have just added a second factor to.
 */
export async function revokeOtherSessions(userId: number): Promise<void> {
  const cookieStore = await cookies();
  const sessionToken = cookieStore.get(sessionCookieName())?.value;
  const keep = sessionToken ? hashSessionId(sessionToken) : null;
  await pool.query(
    keep
      ? "DELETE FROM sessions WHERE user_id = $1 AND id <> $2"
      : "DELETE FROM sessions WHERE user_id = $1",
    keep ? [userId, keep] : [userId],
  );
  await pool.query("DELETE FROM device_trust WHERE user_id = $1", [userId]);
}

export async function destroySession(): Promise<void> {
  const cookieStore = await cookies();
  const sessionToken = cookieStore.get(sessionCookieName())?.value;

  if (sessionToken) {
    await pool.query("DELETE FROM sessions WHERE id = $1", [
      hashSessionId(sessionToken),
    ]);
    deleteAuthCookie(cookieStore, sessionCookieName());
  }
  await destroyParkedAdminSession();
}

/**
 * End the admin session parked by an impersonation, if this browser holds
 * one. Signing out (here or everywhere) while impersonating used to end only
 * the impersonation: the admin's own row lived on for days and its raw token
 * stayed in the cookie, where pasting it back into the session cookie gave
 * full admin access. Keyed on the cookie alone, not on the current row's
 * impersonated_by, so it still works once the hour-long impersonation row
 * has expired and only the parked token is left.
 */
export async function destroyParkedAdminSession(): Promise<void> {
  const cookieStore = await cookies();
  const returnToken = cookieStore.get(impersonationReturnCookieName())?.value;
  if (!returnToken) return;
  await pool.query("DELETE FROM sessions WHERE id = $1", [
    hashSessionId(returnToken),
  ]);
  deleteAuthCookie(cookieStore, impersonationReturnCookieName());
}

export const FIRST_ACCOUNT_LOCK = "users:first-account-role";

/** What every account-creating INSERT here returns. */
export interface NewUserRow {
  id: number;
  email: string;
  name: string | null;
  plan: string;
  beta_access: boolean;
  role: string;
}

/**
 * Run a users INSERT whose role is decided by
 * `CASE WHEN NOT EXISTS (SELECT 1 FROM users) THEN 'super_admin' ...`.
 *
 * The very first account is promoted so a fresh self-hosted install ends up
 * with a super_admin without any manual step. The subquery alone is not
 * enough for that: two first signups at once both evaluate it before either
 * commits, and both become super_admin. On an empty table the INSERT
 * therefore runs in a transaction behind one advisory lock, so the second
 * waits for the first to commit, and its statement, which takes its
 * snapshot only once the lock is held, sees that account and gets 'user'.
 *
 * Once any account exists the subquery can only answer 'user', so the lock
 * and the transaction are skipped and a signup costs one statement as
 * before. Only an answer that the table is empty takes the locked path.
 */
async function insertUserRow(
  sql: string,
  params: unknown[],
): Promise<NewUserRow> {
  const probe = await pool.query<{ has_users: boolean }>(
    "SELECT EXISTS (SELECT 1 FROM users) AS has_users",
  );
  if (probe.rows[0]?.has_users !== false) {
    return (await pool.query<NewUserRow>(sql, params)).rows[0];
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      FIRST_ACCOUNT_LOCK,
    ]);
    const result = await client.query<NewUserRow>(sql, params);
    await client.query("COMMIT");
    return result.rows[0];
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// User management
export async function createUser(
  email: string,
  password: string,
  name?: string,
) {
  const passwordHash = await hashPassword(password);

  // The role is decided by the database, see insertUserRow.
  //
  // Email verification proves control of an address by sending to it. On a
  // deployment with no SMTP configured that proof is impossible, so requiring
  // it is not a stricter posture, it is a permanent lockout: the account is
  // created, the verification mail throws, email_verified_at stays NULL, and
  // login refuses forever. A self-hoster following our own setup guide hit
  // exactly that, and the documented recovery needed a session they could not
  // get. Where the instance CAN send mail, nothing changes and verification is
  // still required.
  const autoVerify = !isEmailConfigured();
  const scansPrivate = await getSetting("NEW_ACCOUNT_SCANS_PRIVATE");

  return insertUserRow(
    `INSERT INTO users (email, password_hash, name, plan, beta_access, role, auth_provider, email_verified_at, scans_private_by_default)
       VALUES ($1, $2, $3, 'free', false,
         CASE WHEN NOT EXISTS (SELECT 1 FROM users) THEN 'super_admin' ELSE 'user' END,
         'password',
         CASE WHEN $4::boolean THEN NOW() ELSE NULL END,
         $5)
       RETURNING id, email, name, plan, beta_access, role`,
    [
      email.toLowerCase().trim(),
      passwordHash,
      name || null,
      autoVerify,
      scansPrivate,
    ],
  );
}

/**
 * Create an account from a successful OAuth sign-up (GitHub/Discord
 * -- see app/api/v3/auth/oauth/[provider]/callback/route.ts). Two
 * differences from createUser() above:
 *
 *   - password_hash is NULL. There is no password to hash; the account may
 *     never have one. lib/auth/password-hash.ts's verifyPassword() treats a
 *     null hash as "no match" rather than throwing, and
 *     app/api/v3/auth/update/route.ts's re-auth gate skips the
 *     current-password check for a user in this state so they are never
 *     locked out of their own profile.
 *   - email_verified_at is set immediately: the provider already verified
 *     this address, so sending our own verification email would be asking
 *     the user to prove something we already know.
 *
 * Same super_admin bootstrap subquery as createUser(): the very first
 * account in an empty database is promoted automatically, regardless of
 * which path created it.
 */
// Column names for storing the provider's own identity alongside a
// freshly-created account, keyed by provider id. Not user input -- always
// looked up from this fixed map, never interpolated from a request.
// Exported so app/api/v3/auth/oauth/[provider]/callback/route.ts's
// provider-id-first account lookup uses this exact same mapping, rather
// than a second, independently-maintained copy that could drift.
export const OAUTH_IDENTITY_COLUMNS: Record<
  string,
  { id: string; email: string; name: string; avatarUrl: string }
> = {
  github: {
    id: "github_id",
    email: "github_email",
    name: "github_name",
    avatarUrl: "github_avatar_url",
  },
  discord: {
    id: "discord_id",
    email: "discord_email",
    name: "discord_username",
    avatarUrl: "discord_avatar_url",
  },
};

export async function createOAuthUser(
  email: string,
  name: string | null,
  provider: string,
  // Sign-up-time identity to store alongside the new account, same shape
  // handleOAuthLink() writes for an existing account
  // (app/api/v3/auth/oauth/[provider]/callback/route.ts). Without this, an
  // account created by signing up with a provider had no record of that
  // provider's id at all -- the NEXT "sign in with X" had nothing to match
  // against except email, and the Connections tab showed it as never
  // connected despite having been created by that exact sign-in.
  providerIdentity?: { id: string; avatarUrl: string | null },
) {
  const normalizedEmail = email.toLowerCase().trim();
  const columns = OAUTH_IDENTITY_COLUMNS[provider];
  const scansPrivate = await getSetting("NEW_ACCOUNT_SCANS_PRIVATE");

  if (columns && providerIdentity?.id) {
    return insertUserRow(
      `INSERT INTO users (
         email, password_hash, name, plan, beta_access, role, auth_provider, email_verified_at,
         ${columns.id}, ${columns.email}, ${columns.name}, ${columns.avatarUrl}, scans_private_by_default
       )
       VALUES ($1, NULL, $2, 'free', false,
         CASE WHEN NOT EXISTS (SELECT 1 FROM users) THEN 'super_admin' ELSE 'user' END,
         $3, NOW(), $4, $5, $6, $7, $8)
       RETURNING id, email, name, plan, beta_access, role`,
      [
        normalizedEmail,
        name || null,
        provider,
        providerIdentity.id,
        normalizedEmail,
        name || null,
        providerIdentity.avatarUrl || null,
        scansPrivate,
      ],
    );
  }

  return insertUserRow(
    `INSERT INTO users (email, password_hash, name, plan, beta_access, role, auth_provider, email_verified_at, scans_private_by_default)
       VALUES ($1, NULL, $2, 'free', false,
         CASE WHEN NOT EXISTS (SELECT 1 FROM users) THEN 'super_admin' ELSE 'user' END,
         $3, NOW(), $4)
       RETURNING id, email, name, plan, beta_access, role`,
    [normalizedEmail, name || null, provider, scansPrivate],
  );
}

export { getUserByEmail } from "@/lib/database/db-utils";

// Cleanup expired sessions
export async function cleanupExpiredSessions(): Promise<void> {
  await pool.query("DELETE FROM sessions WHERE expires_at < NOW()");
}

// Delete all sessions for a user (force logout all devices)
export async function deleteAllSessions(userId: number): Promise<void> {
  await pool.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
}

/**
 * sha256 hex digest. Used for two distinct jobs, in this order:
 *
 *  1. createSession/getSession derive the sessions.id primary key from the
 *     cookie's bearer token with it, so the database never holds a value
 *     that can be pasted back into a cookie (AUDIT-012#auth-07).
 *  2. GET /api/v3/auth/sessions and DELETE /api/v3/auth/sessions/[id] apply
 *     it AGAIN, to the stored id, to produce the opaque identifier the
 *     account-owner-facing session list hands to the client.
 *
 * The second layer is not redundant. The stored id is no longer a bearer
 * token, but it is still the value every ownership check in this file keys
 * on, so publishing it would leak a working WHERE-clause argument into any
 * XSS on the page. Hashing once more keeps the client's identifier stable
 * and comparable without it being usable against the table.
 */
export function hashSessionId(id: string): string {
  return createHash("sha256").update(id).digest("hex");
}

/**
 * List this user's own active (unexpired) sessions, newest first. The
 * account-owner-facing counterpart to the staff session view in
 * app/api/v3/admin/route.ts (section=user-detail), which selects the
 * same columns for an admin looking at someone else's account.
 */
export async function listUserSessions(userId: number): Promise<
  Array<{
    id: string;
    ip_address: string | null;
    ipv4_address: string | null;
    user_agent: string | null;
    created_at: string;
    expires_at: string;
  }>
> {
  const result = await pool.query(
    `SELECT id, ip_address, ipv4_address, user_agent, created_at, expires_at
       FROM sessions
       WHERE user_id = $1 AND expires_at > NOW()
       ORDER BY created_at DESC`,
    [userId],
  );
  return result.rows;
}

/**
 * Resolve a hashSessionId() digest back to the real session id, scoped to
 * `userId` so a caller can only ever resolve -- and therefore only ever
 * revoke -- their own sessions. Returns null if none of this user's
 * active sessions hash to `hashedId`, which covers both "no such
 * session" and "that session belongs to someone else" without leaking
 * which case it was.
 */
export async function findUserSessionByHash(
  userId: number,
  hashedId: string,
): Promise<{ id: string } | null> {
  const sessions = await listUserSessions(userId);
  const match = sessions.find((s) => hashSessionId(s.id) === hashedId);
  return match ? { id: match.id } : null;
}

/**
 * Revoke exactly one of this user's own sessions. The WHERE clause
 * enforces ownership at the query level -- it can never delete a row
 * belonging to another user_id, regardless of what `sessionId` is passed.
 * Returns false when no matching row existed for that user.
 */
export async function deleteSessionById(
  userId: number,
  sessionId: string,
): Promise<boolean> {
  const result = await pool.query(
    "DELETE FROM sessions WHERE id = $1 AND user_id = $2",
    [sessionId, userId],
  );
  return (result.rowCount ?? 0) > 0;
}
