import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { getSession, hashPassword } from "@/lib/auth";
import { reauthRefusal, verifyReauthPassword } from "@/lib/auth/reauth";
import { TOO_MANY_ATTEMPTS } from "@/lib/api/retry-in";
import { backupCodesRegeneratedEmail } from "@/lib/email/email";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";
import { sendNotificationEmail } from "@/lib/notifications/notifications";
import pool from "@/lib/database/db";
import { ERROR_MESSAGES } from "@/lib/config/constants";
import { getClientIp, getUserAgent } from "@/lib/api/request-utils";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limiting/rate-limit";
import { refuseWhileImpersonating } from "@/lib/auth/impersonation-guard";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";

function generateBackupCodes(count = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    // 10 bytes (80 bits) per code. The
    // previous `randomBytes(4)` (32 bits) is below NIST 800-63B
    // guidance for backup verification codes.
    const code = crypto.randomBytes(10).toString("hex").toUpperCase();
    // 20 hex chars, split as XXXXX-XXXXX-XXXXX-XXXXX.
    codes.push(
      `${code.slice(0, 5)}-${code.slice(5, 10)}-${code.slice(10, 15)}-${code.slice(15, 20)}`,
    );
  }
  return codes;
}

// GET: Get remaining backup code count
export const GET = withErrorHandling(async () => {
  const session = await getSession();
  if (!session)
    return NextResponse.json(
      { error: ERROR_MESSAGES.UNAUTHORIZED },
      { status: 401 },
    );

  const result = await pool.query(
    "SELECT backup_codes, totp_enabled FROM users WHERE id = $1",
    [session.userId],
  );
  const user = result.rows[0];
  if (!user || !user.totp_enabled) {
    return NextResponse.json({ remaining: 0 });
  }

  // Guard the parse: a corrupted backup_codes value must not turn this
  // read-only count into a 500 (every other reader guards it too).
  let remaining = 0;
  if (user.backup_codes) {
    try {
      const codes = JSON.parse(user.backup_codes);
      if (Array.isArray(codes)) remaining = codes.length;
    } catch {
      remaining = 0;
    }
  }
  return NextResponse.json({ remaining });
});

// POST: Regenerate backup codes (requires password)
export const POST = withErrorHandling(async (request: NextRequest) => {
  const session = await getSession();
  if (!session)
    return NextResponse.json(
      { error: ERROR_MESSAGES.UNAUTHORIZED },
      { status: 401 },
    );
  // Regenerating invalidates the codes the account holder wrote down, which
  // is not something a session opened by staff should be able to do to them.
  const refused = refuseWhileImpersonating(
    session,
    "Regenerating the account's backup codes",
  );
  if (refused) return refused;

  // auth: rate-limit password verification so a stolen session cookie
  // cannot be used to brute-force the account password through this
  // endpoint. Same cap as login (5 attempts / 15 min).
  const ip = await getClientIp();
  const rl = await checkRateLimit({
    key: `backup-codes:${session.userId}:${ip}`,
    ...RATE_LIMITS.login,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: TOO_MANY_ATTEMPTS("attempts", rl.retryAfterSeconds) },
      {
        status: 429,
        headers: { "Retry-After": String(rl.retryAfterSeconds) },
      },
    );
  }

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const { password } = parsed.data;

  const result = await pool.query(
    "SELECT totp_enabled FROM users WHERE id = $1",
    [session.userId],
  );
  const user = result.rows[0];
  if (!user || !user.totp_enabled) {
    return NextResponse.json({ error: "2FA is not enabled." }, { status: 400 });
  }

  // An OAuth-only account has no password to re-enter, so it confirms with
  // the mailed step-up instead (see verifyReauthPassword). New codes are a
  // way back into the account, so its session alone is not enough.
  const reauth = await verifyReauthPassword(
    session.userId,
    password,
    {
      missing: "Password is required to regenerate backup codes.",
      wrong: "Incorrect password.",
    },
    { gate: "new backup codes", actor: "user" },
  );
  if (!reauth.ok) return reauthRefusal(reauth, 401);

  const backupCodes = generateBackupCodes(8);
  const hashedCodes = await Promise.all(
    backupCodes.map((code) =>
      hashPassword(code.replace(/-/g, "").toUpperCase()),
    ),
  );
  await pool.query("UPDATE users SET backup_codes = $1 WHERE id = $2", [
    JSON.stringify(hashedCodes),
    session.userId,
  ]);

  // Send 2FA change notification email (don't await)
  const userAgent = (await getUserAgent()) || "Unknown";

  const emailContent = await backupCodesRegeneratedEmail(
    await resolveRecipientLocale({ userId: session.userId }),
    {
      ipAddress: ip,
      userAgent,
    },
  );
  sendNotificationEmail({
    userId: session.userId,
    userEmail: session.email,
    type: "two_factor_changes",
    emailContent,
  }).catch((err) =>
    console.error("Failed to send backup codes regenerated notification:", err),
  );

  return NextResponse.json({ backupCodes });
});
