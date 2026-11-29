import { NextRequest, NextResponse } from "next/server";
import { randomInt, randomBytes, createHash } from "node:crypto";
import {
  getUserByEmail,
  verifyPassword,
  createSession,
  hashPassword,
} from "@/lib/auth";
import pool from "@/lib/database/db";
import {
  checkRateLimit,
  resetRateLimit,
  getRateLimit,
  RATE_LIMITS,
} from "@/lib/rate-limiting/rate-limit";
import { getSetting } from "@/lib/config/runtime-config";
import {
  ApiResponse,
  Validate,
  parseBody,
  withErrorHandling,
} from "@/lib/api/api-utils";
import {
  getClientIp,
  getUserAgent,
  rateLimitIpKey,
} from "@/lib/api/request-utils";
import { signPendingToken } from "@/lib/auth/pending-2fa";
import {
  AUTH_2FA_PENDING_COOKIE,
  DEVICE_TRUST_COOKIE_NAME,
  ERROR_MESSAGES,
} from "@/lib/config/constants";
import {
  email2FACodeEmail,
  sendEmail,
  newLoginEmail,
  failedLoginAttemptsEmail,
} from "@/lib/email/email";
import { sendNotificationEmail } from "@/lib/notifications/notifications";
import { findTrustedDevice } from "@/lib/auth/device-trust";
import { loginsPausedResponseFor } from "@/lib/admin/service-state";

// auth: module-scoped cache for the dummy scrypt hash used to equalize
// timing between user-exists and user-doesn't-exist login paths.
let dummyHashCache: string | null = null;
async function getDummyHash(): Promise<string> {
  if (dummyHashCache) return dummyHashCache;
  const fixed =
    "0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000d";
  dummyHashCache = await hashPassword(fixed);
  return dummyHashCache;
}

/**
 * How much larger the per-ACCOUNT failed-login bucket is than the per-IP one.
 * Derived rather than a second registry key so an operator tuning the login
 * limit moves both together and the two can never drift into the state where
 * one IP's whole allowance is exactly enough to lock an account out.
 */
const ACCOUNT_LOCK_ATTEMPT_MULTIPLIER = 5;
const ACCOUNT_LOCK_WINDOW_MULTIPLIER = 4;

async function resolveAccountLockLimit(): Promise<{
  maxAttempts: number;
  windowSeconds: number;
}> {
  const { maxAttempts, windowSeconds } = await getRateLimit("login");
  return {
    maxAttempts: maxAttempts * ACCOUNT_LOCK_ATTEMPT_MULTIPLIER,
    windowSeconds: windowSeconds * ACCOUNT_LOCK_WINDOW_MULTIPLIER,
  };
}

export const POST = withErrorHandling(async (request: Request) => {
  // Parse body
  const parsed = await parseBody<{ email: string; password: string }>(request);
  if (!parsed.success) return ApiResponse.badRequest(parsed.error);
  const { email, password } = parsed.data;

  // Validate input
  const error = Validate.multiple([
    Validate.required(email, "Email"),
    Validate.email(email),
    Validate.required(password, "Password"),
  ]);
  if (error) return ApiResponse.badRequest(error);

  // Rate limit by IP
  const ip = await getClientIp();
  const rl = await checkRateLimit({
    key: `login:${rateLimitIpKey(ip)}`,
    ...RATE_LIMITS.login,
  });
  if (!rl.allowed) {
    const minutes = Math.ceil(rl.retryAfterSeconds / 60);
    return ApiResponse.tooManyRequests(
      `Too many login attempts. Try again in ${minutes} minute(s).`,
      rl.retryAfterSeconds,
    );
  }

  // Keyed on the submitted address, hashed, rather than on users.id.
  //
  // The id keying was an account-existence oracle, and an unusually reliable
  // one: only a real account could ever have a login-fail counter, so the
  // "Too many failed attempts for this account" message was proof the address
  // exists. Everything else on this surface is scrupulously non-enumerating
  // (one 401 for both no-user and wrong-password, a dummy scrypt to equalise
  // the timing, a fixed string from signup and forgot-password), and this one
  // message undid all of it for the price of filling the account bucket.
  //
  // Hashed so the rate-limit table does not become a list of every address
  // anyone has tried to sign in as.
  const accountKey = createHash("sha256")
    .update(email.trim().toLowerCase())
    .digest("hex");

  const user = await getUserByEmail(email);

  if (!user || !user.password_hash) {
    // No user, or an OAuth-only account with no password to check against
    // (see lib/auth/auth.ts's createOAuthUser). Both cases run the same
    // dummy check to equalize timing and return the same generic 401 --
    // revealing "this email exists but signs in with Google" would let an
    // attacker enumerate which provider owns a given address.
    await verifyPassword(password, await getDummyHash());
    return ApiResponse.unauthorized(ERROR_MESSAGES.INVALID_CREDENTIALS);
  }

  // Per-account lockout gate. login-fail:<address> counts across IPs, so a
  // distributed brute-force spread across many IPs is actually throttled
  // (the IP gate above alone would miss it), and a locked account stops
  // burning CPU on the expensive scrypt verify. The window auto-expires, so
  // the backoff is temporary.
  //
  // The try is spent here, before the password is checked, and a correct
  // password gives it back below by emptying the bucket. This used to peek
  // at the bucket first and count the failure only after the verify, so
  // every request of a parallel burst that landed inside one verify read an
  // open bucket and had its password checked, and the cap held only up to
  // the per-IP cap times the attacker's addresses. checkRateLimit's single
  // upsert hands each request its own count, so exactly the cap gets through
  // however the requests interleave.
  //
  // Deliberately NOT the same bucket size as the per-IP gate above. Sharing
  // it made the lock trivially weaponizable: one attacker IP is allowed
  // exactly `login` attempts per window, which was exactly enough to fill
  // the account bucket, so a single address could lock any known account out
  // continuously by firing its whole allowance at the top of each window,
  // and the victim was refused even with the correct password and a valid
  // 2FA code. The account cap is therefore a multiple of the per-IP cap over
  // a longer window: filling it now takes several source addresses, which is
  // what a genuine distributed attempt looks like.
  const accountLockLimit = await resolveAccountLockLimit();
  const accountTry = await checkRateLimit({
    key: `login-fail:${accountKey}`,
    ...accountLockLimit,
  });
  if (!accountTry.allowed) {
    const minutes = Math.ceil(accountTry.retryAfterSeconds / 60);
    return ApiResponse.tooManyRequests(
      `Too many failed attempts for this account. Try again in ${minutes} minute(s).`,
      accountTry.retryAfterSeconds,
    );
  }

  const valid = await verifyPassword(password, user.password_hash);
  if (!valid) {
    // This wrong password used the account's last try, so the bucket is now
    // full: email the owner, naming the address that filled it. Exactly one
    // request per fill sees remaining 0, and the one-shot key keeps it to
    // one email an hour on top of that. Sent from here rather than from the
    // refused path above, where an attacker who stops at the cap never
    // arrives and the owner's own locked-out attempt would be the one
    // reported. Everything runs after the response, so this 401 takes no
    // longer than any other, and a mail/DB failure never changes it.
    if (accountTry.remaining === 0) {
      const userAgent = await getUserAgent();
      setImmediate(async () => {
        try {
          const alertGate = await checkRateLimit({
            key: `login-fail-alert:${accountKey}`,
            maxAttempts: 1,
            windowSeconds: 3600,
          });
          if (!alertGate.allowed) return;
          await sendNotificationEmail({
            userId: user.id,
            userEmail: user.email,
            type: "security",
            emailContent: failedLoginAttemptsEmail(
              accountLockLimit.maxAttempts,
              ip,
              { ipAddress: ip, userAgent },
            ),
          });
        } catch (err) {
          console.error("Failed to send failed-login alert:", err);
        }
      });
    }
    return ApiResponse.unauthorized(ERROR_MESSAGES.INVALID_CREDENTIALS);
  }

  // The password was correct, so empty the account's bucket, this try
  // included. The bucket exists to stop a brute-force in progress; leaving it standing
  // after the real owner has just proved they hold the password meant a
  // half-full bucket kept counting toward a lockout the owner could do
  // nothing about (there is no unlock-by-email path). The per-IP bucket is
  // deliberately NOT cleared: that one throttles the source address, not
  // the account, and clearing it would let one address reset its own quota
  // by interleaving a valid login.
  await resetRateLimit(`login-fail:${accountKey}`);

  // Check if account is disabled or email not verified
  // `role` rides along for the PAUSE_LOGINS check below rather than costing a
  // second round trip.
  const userInfoResult = await pool.query(
    "SELECT totp_enabled, two_factor_method, disabled_at, email_verified_at, role FROM users WHERE id = $1",
    [user.id],
  );
  const userInfo = userInfoResult.rows[0];
  if (userInfo?.disabled_at) {
    return ApiResponse.forbidden(
      "This account has been suspended. Please contact support.",
    );
  }

  // Check if email is verified
  if (!userInfo?.email_verified_at) {
    return ApiResponse.forbidden(
      "Please verify your email before logging in.",
      {
        unverified: true,
      },
    );
  }

  // PAUSE_LOGINS (and MAINTENANCE_MODE, which implies it). Staff are exempt,
  // which is the property that keeps this switch from locking out the person
  // who has to turn it off.
  //
  // Placed here, after the password has already been verified, rather than at
  // the top of the handler. Gating on the way in would answer "logins are
  // paused" for an unknown address and fall through to the normal flow for a
  // staff address, which turns the pause into a way to enumerate staff
  // accounts. Here, only someone who has already proved they own the account
  // learns anything at all.
  //
  // This refuses a NEW session. It does not revoke existing ones: see the
  // registry help for PAUSE_LOGINS.
  const loginsPaused = await loginsPausedResponseFor(userInfo?.role);
  if (loginsPaused) return loginsPaused;

  // Check if 2FA is enabled
  const has2FA = userInfo?.totp_enabled === true;
  const twoFactorMethod = userInfo?.two_factor_method || "app";

  if (has2FA) {
    // auth: device-trust cookie is an opaque 256-bit random token stored
    // server-side in device_trust. A previous 32-bit hash of
    // `${ip}-${userAgent}` was brute-forceable for any attacker who
    // could read the IP/UA pair (e.g. via login-alert email leakage).
    const userAgent = await getUserAgent();
    const deviceCookie = (request as unknown as NextRequest).cookies?.get?.(
      DEVICE_TRUST_COOKIE_NAME,
    )?.value;

    if (deviceCookie && (await findTrustedDevice(user.id, deviceCookie))) {
      // Device is trusted - create session directly without 2FA
      await createSession(user.id, ip, userAgent);

      // Send new login alert email in background
      setImmediate(() => {
        sendNotificationEmail({
          userId: user.id,
          userEmail: user.email,
          type: "login_alerts",
          emailContent: newLoginEmail("Trusted device", ip, {
            ipAddress: ip,
            userAgent,
          }),
        }).catch((err) => console.error("Failed to send login alert:", err));
      });

      return ApiResponse.success({
        user: { id: user.id, email: user.email, name: user.name },
      });
    }

    // If email 2FA, generate code and queue the email send (non-blocking)
    let maskedEmail: string | undefined;
    if (twoFactorMethod === "email") {
      // Delete old codes
      await pool.query("DELETE FROM email_2fa_codes WHERE user_id = $1", [
        user.id,
      ]);
      // Generate 6-digit code
      const code = randomInt(100000, 999999).toString();
      // L-2: salted hash. Per-row 32-byte random salt + SHA-256 keeps
      // the verification table safe even if the DB leaks — a 6-digit
      // code has only 10^6 ≈ 20 bits of entropy, so an unsalted
      // pre-computed table is trivial to reverse.
      const codeSalt = randomBytes(32).toString("hex");
      const codeHash = createHash("sha256")
        .update(`${codeSalt}:${code}`)
        .digest("hex");
      const codeExpiryMinutes = await getSetting(
        "EMAIL_2FA_CODE_EXPIRY_MINUTES",
      );
      await pool.query(
        "INSERT INTO email_2fa_codes (user_id, code_hash, code_salt, expires_at) VALUES ($1, $2, $3, NOW() + ($4 * INTERVAL '1 minute'))",
        [user.id, codeHash, codeSalt, codeExpiryMinutes],
      );
      // Mask email for UI
      const parts = user.email.split("@");
      maskedEmail = parts[0].substring(0, 2) + "***@" + parts[1];
      // Send email in background - don't block the login response
      const emailContent = email2FACodeEmail(code);
      setImmediate(() => {
        sendEmail({
          to: user.email,
          ...emailContent,
        }).catch((err) => console.error("Failed to send 2FA email code:", err));
      });
    }

    // Device is not trusted - require 2FA
    const response = NextResponse.json({
      requires2FA: true,
      userId: user.id,
      twoFactorMethod: twoFactorMethod,
      maskedEmail,
    });
    // Set a short-lived SIGNED cookie proving the password factor passed. The
    // verify route trusts the userId inside it, so it must not be forgeable
    // (a bare String(user.id) was -- see lib/auth/pending-2fa.ts).
    //
    // Resolved live, not from the compiled AUTH_2FA_PENDING_MAX_AGE constant:
    // the verify route, the email-code sender, and both OAuth callbacks all
    // already read getSetting("2FA_PENDING_MAX_AGE_SECONDS"), so this route
    // handing out a cookie with the shipped default made an admin who
    // lengthened the window get a cookie that expired before the token it
    // carries did, and one who shortened it get a cookie that outlived the
    // token check (AUDIT-009#settings-04).
    const pendingMaxAgeSeconds = await getSetting(
      "2FA_PENDING_MAX_AGE_SECONDS",
    );
    response.cookies.set(
      AUTH_2FA_PENDING_COOKIE,
      signPendingToken({ userId: user.id, ts: Date.now() }),
      {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: pendingMaxAgeSeconds, // seconds
      },
    );
    return response;
  }

  // No 2FA: create session directly
  const ua = await getUserAgent();
  await createSession(user.id, ip, ua);

  // Send new login alert email in background
  setImmediate(() => {
    sendNotificationEmail({
      userId: user.id,
      userEmail: user.email,
      type: "login_alerts",
      emailContent: newLoginEmail("New session", ip, {
        ipAddress: ip,
        userAgent: ua,
      }),
    }).catch((err) => console.error("Failed to send login alert:", err));
  });

  return ApiResponse.success({
    user: { id: user.id, email: user.email, name: user.name },
  });
});
