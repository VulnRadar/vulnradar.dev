import { NextRequest, NextResponse } from "next/server";
import { LOCALE_COOKIE, resolveLocale } from "@/lib/i18n/config";
import { createUser, getUserByEmail } from "@/lib/auth";
import {
  analyzePassword,
  checkPasswordRequirements,
  passwordRequirementsMet,
  unmetRequirementLabels,
  meetsMinimumPasswordScore,
} from "@/lib/auth/password-strength";
import {
  sendEmail,
  emailVerificationEmail,
  signupAttemptOnExistingAccountEmail,
} from "@/lib/email/email";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";
import { hashAuthToken } from "@/lib/auth/token-hash";
import {
  ApiResponse,
  Validate,
  parseBody,
  withErrorHandling,
} from "@/lib/api/api-utils";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limiting/rate-limit";
import { getClientIp, rateLimitIpKey } from "@/lib/api/request-utils";
import { getSettings } from "@/lib/config/runtime-config";
import { secretLinkAppUrl } from "@/lib/config/server-app-url";
import pool from "@/lib/database/db";
import crypto from "crypto";
import {
  ERROR_MESSAGES,
  ROUTES,
  SUCCESS_MESSAGES,
  TURNSTILE_ENABLED,
} from "@/lib/config/constants";
import { signupsPausedResponse } from "@/lib/admin/service-state";
import { logError } from "@/lib/logging/log";
import { verifyTurnstile } from "@/lib/auth/turnstile";
import { deleteAuthCookie } from "@/lib/auth/cookie-names";
import {
  attachReferral,
  pickReferralCode,
  referralCookieName,
} from "@/lib/referrals/attribution";

// Long enough for a slow Gravatar answer, short enough that a
// hung socket cannot hold the signup request open.
const OUTBOUND_TIMEOUT_MS = 10_000;

export const POST = withErrorHandling(async (request: NextRequest) => {
  // PAUSE_SIGNUPS (and MAINTENANCE_MODE, which implies it). At the top of the
  // handler, before the body is even parsed: the signup form hides itself
  // when this is on, but hiding a form is not a pause, and this endpoint is
  // reachable with curl either way.
  const signupsPaused = await signupsPausedResponse();
  if (signupsPaused) return signupsPaused;

  const parsed = await parseBody<{
    email: string;
    password: string;
    name: string;
    turnstileToken?: string;
    ref?: unknown;
  }>(request);
  if (!parsed.success) return ApiResponse.badRequest(parsed.error);
  const { password, name, turnstileToken } = parsed.data;
  // The address is normalised once, into the form users.email is stored and
  // compared in (createUser writes it this way, and the unique index is on
  // LOWER(email)), and this one value is what the lookup, the account row,
  // the verification mail and the token's bound address all use. The mail
  // used to go to the raw body string while the token was bound to the
  // normalised one.
  const email =
    typeof parsed.data.email === "string"
      ? parsed.data.email.trim().toLowerCase()
      : parsed.data.email;

  const ip = await getClientIp();
  const referralCookie = request.cookies.get(referralCookieName())?.value;
  // The referral cookie is spent by this sign-up either way. Cleared on both
  // the new-account and the existing-account answer, so the response headers
  // say no more about whether the address was registered than the body does.
  const spendReferralCookie = (res: NextResponse) => {
    if (referralCookie !== undefined) {
      deleteAuthCookie(res.cookies, referralCookieName());
    }
    return res;
  };

  // Verify Turnstile captcha only if enabled. verifyTurnstile is the one
  // siteverify call the contact form and support tickets also use: 400 for a
  // missing or rejected token, 503 when Cloudflare gave no usable answer.
  if (TURNSTILE_ENABLED) {
    const captcha = await verifyTurnstile(turnstileToken, ip);
    if (!captcha.ok) return ApiResponse.error(captcha.error, captcha.status);
  }

  // Validate input using centralized validators
  const {
    MAX_NAME_LENGTH: maxNameLength,
    PASSWORD_MIN_LENGTH: minLength,
    EMAIL_VERIFICATION_HOURS: emailVerificationHours,
  } = await getSettings([
    "MAX_NAME_LENGTH",
    "PASSWORD_MIN_LENGTH",
    "EMAIL_VERIFICATION_HOURS",
  ] as const);
  const validationError = Validate.multiple([
    Validate.required(name, "Name"),
    Validate.string(name, "Name", 1, maxNameLength),
    Validate.required(email, "Email"),
    Validate.email(email),
    Validate.required(password, "Password"),
    Validate.password(password, minLength),
  ]);
  if (validationError) return ApiResponse.badRequest(validationError);

  // auth: deeper password-strength check on top of the length floor.
  // Catches common passwords ("password123"), sequences ("abcdef"),
  // and low-entropy strings that pass the length floor but crack in seconds.
  const pwAnalysis = analyzePassword(password);
  if (!meetsMinimumPasswordScore(pwAnalysis.score)) {
    return ApiResponse.badRequest(
      "Password is too weak. " +
        (pwAnalysis.feedback.warnings[0] ||
          "Use a longer phrase or mix character types."),
    );
  }

  // auth: hard requirements (case, digit, symbol, and not built from the
  // user's own email/name/app name), on top of the advisory score above.
  // A password can score well on length and variety alone while still
  // being "Password123!" with the account's own email pasted in front.
  const pwRequirements = checkPasswordRequirements(
    password,
    { email, name },
    minLength,
  );
  if (!passwordRequirementsMet(pwRequirements)) {
    return ApiResponse.badRequest(
      `Password needs: ${unmetRequirementLabels(pwRequirements).join(", ")}.`,
    );
  }

  // auth: per-IP rate limit (existing).
  const rl = await checkRateLimit({
    key: `signup:${rateLimitIpKey(ip)}`,
    ...RATE_LIMITS.signup,
  });
  if (!rl.allowed) {
    const minutes = Math.ceil(rl.retryAfterSeconds / 60);
    return ApiResponse.tooManyRequests(
      ERROR_MESSAGES.TOO_MANY_ATTEMPTS_MINUTES("signup attempts", minutes),
      rl.retryAfterSeconds,
    );
  }
  // auth: per-email rate limit. Without this, an attacker who rotates
  // IPs via residential proxy can enumerate which emails are
  // registered (409 "already in use" vs 200 success differentiates
  // them) and flood the email_verification_tokens table. We use the
  // normalized email so casing variants don't bypass.
  // Named (not inline numbers) so an operator responding to a signup flood can
  // tighten the one bucket that actually stops it from the admin panel
  // (AUDIT-014#magic-08).
  //
  // Keyed on a digest of the address, as login's per-address bucket is. The
  // address itself overflowed rate_limits.key (VARCHAR(255)) for a valid
  // address of 243 characters or more, which answered 500.
  const emailRl = await checkRateLimit({
    key: `signup-email:${crypto.createHash("sha256").update(email).digest("hex")}`,
    ...RATE_LIMITS.signupEmail,
  });
  if (!emailRl.allowed) {
    const minutes = Math.ceil(emailRl.retryAfterSeconds / 60);
    return ApiResponse.tooManyRequests(
      ERROR_MESSAGES.TOO_MANY_ATTEMPTS_MINUTES(
        "signup attempts for this email",
        minutes,
      ),
      emailRl.retryAfterSeconds,
    );
  }

  // auth: a registered address gets the SAME 200 body an unregistered one
  // gets, and an email instead of a row.
  //
  // This used to answer 409 DUPLICATE_EMAIL, which is a free enumeration
  // oracle: one request per address tells an attacker exactly which of a
  // scraped list has accounts here, and the per-email rate limit above does
  // not help at all because the FIRST request already answers the question.
  // Every other route on this surface refuses to leak the same fact (login
  // returns one generic 401 for both no-user and wrong-password, and burns a
  // dummy hash to equalize timing; forgot-password and resend-verification
  // always return the same string), so signup was nullifying all of it.
  //
  // The response is now identical either way and the real disambiguation
  // happens in the inbox, which only the address owner can read. Sending the
  // mail is not optional: a 200 with no mail would strand a real person who
  // forgot they already had an account (AUDIT-012#auth-09).
  const existing = await getUserByEmail(email);
  if (existing) {
    // No token in these two, but each opens a page where the reader types a
    // password, so they come from the same origin a reset link does.
    const appUrl = secretLinkAppUrl();
    const loginLink = `${appUrl}${ROUTES.LOGIN}`;
    const resetLink = `${appUrl}${ROUTES.FORGOT_PASSWORD}`;
    // In the language the existing account saved, never this request's:
    // whoever submitted the form may not be the person who owns the address.
    // Built inside the deferred send, so this branch answers as fast as before.
    setImmediate(() => {
      (async () =>
        sendEmail({
          to: existing.email,
          ...(await signupAttemptOnExistingAccountEmail(
            await resolveRecipientLocale({ userId: existing.id }),
            (existing.name ?? "").trim(),
            loginLink,
            resetLink,
          )),
        }))().catch((err) => {
        logError("auth", "duplicate-signup notice email failed", err, {
          userId: existing.id,
        });
      });
    });
    return spendReferralCookie(
      ApiResponse.success({
        message: SUCCESS_MESSAGES.SIGNUP,
        requiresVerification: true,
      }),
    );
  }

  // Create user
  const user = await createUser(email, password, name);

  // The language this browser is actually in: the choice made with the site's
  // own switcher (its cookie) first, then what the browser asks for. It is
  // saved on the account here, the only moment the cookie and the header are
  // both in hand. This route used to read the header alone for the first email
  // and save nothing, so a visitor who had switched the site to German got an
  // English verification mail, and every later mail (the resend included)
  // came out in English until they found the Language setting and saved it.
  const locale = resolveLocale({
    cookie: request.cookies.get(LOCALE_COOKIE)?.value,
    acceptLanguage: request.headers.get("accept-language"),
  });
  await pool.query("UPDATE users SET locale = $1 WHERE id = $2", [
    locale,
    user.id,
  ]);

  // attachReferral logs its own failures and never throws; the catch is the
  // second line of that promise, because nothing about a referral may cost
  // someone the account they just created.
  try {
    await attachReferral({
      userId: user.id,
      email,
      ip,
      ...pickReferralCode(parsed.data.ref, referralCookie),
    });
  } catch (err) {
    logError("referrals", "referral attach threw", err, { userId: user.id });
  }

  // Try to fetch Gravatar or other avatar services (non-blocking)
  setImmediate(async () => {
    try {
      const emailHash = crypto.createHash("md5").update(email).digest("hex");
      // Check if Gravatar exists (returns 404 if not)
      const gravatarUrl = `https://www.gravatar.com/avatar/${emailHash}?d=404&s=200`;
      const gravatarRes = await fetch(gravatarUrl, {
        method: "HEAD",
        signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
      });
      if (gravatarRes.ok) {
        await pool.query(
          "UPDATE users SET avatar_url = $1 WHERE id = $2 AND avatar_url IS NULL",
          [`https://www.gravatar.com/avatar/${emailHash}?s=200`, user.id],
        );
      }
    } catch {
      // Silently fail - avatar is not critical
    }
  });

  // Generate verification token (raw token is emailed; we store the hash)
  const token = crypto.randomBytes(32).toString("hex");
  // auth: hash the token before storage so a DB dump doesn't yield working
  // verification tokens. Shared HMAC hasher, see lib/auth/token-hash.ts
  // (AUDIT-002#secrets-03).
  const tokenHash = hashAuthToken(token);
  const expiresAt = new Date(
    Date.now() + emailVerificationHours * 60 * 60 * 1000,
  );

  // Delete any existing verification tokens for this user
  await pool.query("DELETE FROM email_verification_tokens WHERE user_id = $1", [
    user.id,
  ]);

  // Store hashed token, bound to the address the link is mailed to (see
  // lib/auth/email-verification.ts for why verify-email needs it).
  await pool.query(
    "INSERT INTO email_verification_tokens (user_id, token_hash, expires_at, email) VALUES ($1, $2, $3, $4)",
    [user.id, tokenHash, expiresAt, email],
  );

  // Create the preferences row and let the schema fill it in. Its column
  // defaults are the one definition of what a new account gets (everything on
  // except Tips & Guides, which is opt-in). A column list spelled out here was
  // a second copy that had to be edited with the schema and only ever
  // repeated it.
  await pool.query(
    "INSERT INTO notification_preferences (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING",
    [user.id],
  );

  // Send verification email in background (don't block the response)
  const verifyLink = `${secretLinkAppUrl()}/verify-email?token=${token}`;
  const emailContent = await emailVerificationEmail(
    locale,
    name.trim(),
    verifyLink,
    emailVerificationHours,
  );

  setImmediate(() => {
    sendEmail({
      to: email,
      ...emailContent,
    }).catch((err) => {
      logError("auth", "verification email failed", err, { userId: user.id });
    });
  });

  return spendReferralCookie(
    ApiResponse.success({
      message: SUCCESS_MESSAGES.SIGNUP,
      requiresVerification: true,
    }),
  );
});
