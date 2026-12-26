import { NextRequest, NextResponse } from "next/server";
import { randomInt, randomBytes } from "node:crypto";
import { ApiResponse, withErrorHandling } from "@/lib/api/api-utils";
import { getSession } from "@/lib/auth";
import pool from "@/lib/database/db";
import { billingVerificationCodeEmail, sendEmail } from "@/lib/email/email";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";
import { getSetting } from "@/lib/config/runtime-config";
import { hashOneTimeCode } from "@/lib/auth/one-time-code";

// POST /api/v3/billing/verify/send - Send billing verification code
export const POST = withErrorHandling(async (_request: NextRequest) => {
  const session = await getSession();
  if (!session) {
    return ApiResponse.unauthorized();
  }

  try {
    // Get user email
    const userResult = await pool.query(
      "SELECT email FROM users WHERE id = $1",
      [session.userId],
    );
    const user = userResult.rows[0];
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // Check if a code was recently sent (rate limit: 1 per 60 seconds)
    const recentCode = await pool.query(
      `SELECT created_at FROM billing_verification_codes 
       WHERE user_id = $1 AND created_at > NOW() - INTERVAL '60 seconds' 
       ORDER BY created_at DESC LIMIT 1`,
      [session.userId],
    );
    if (recentCode.rows.length > 0) {
      const createdAt = new Date(recentCode.rows[0].created_at);
      const secondsRemaining = Math.ceil(
        60 - (Date.now() - createdAt.getTime()) / 1000,
      );
      return NextResponse.json(
        {
          error: `Please wait ${secondsRemaining} seconds before requesting another code.`,
        },
        { status: 429 },
      );
    }

    // Delete old codes for this user
    await pool.query(
      "DELETE FROM billing_verification_codes WHERE user_id = $1",
      [session.userId],
    );

    // Generate 6-digit code
    const code = randomInt(100000, 999999).toString();

    // crypto: per-row random salt so a DB leak cannot be reversed via a
    // pre-computed table over the 10^6 possible 6-digit codes (AUDIT-005#secrets-01).
    const salt = randomBytes(32).toString("hex");

    // Store the keyed digest with an admin-configurable expiry. Hashed here
    // rather than in SQL: a salted sha256 next to its salt gave the code back
    // to anyone who could read the row (enc-13), and the raw code was a query
    // parameter, so it reached the database at all.
    const codeExpiryMinutes = await getSetting(
      "BILLING_VERIFY_CODE_EXPIRY_MINUTES",
    );
    await pool.query(
      `INSERT INTO billing_verification_codes (user_id, code_hash, salt, expires_at)
       VALUES ($1, $2, $3, NOW() + ($4 * INTERVAL '1 minute'))`,
      [session.userId, hashOneTimeCode(salt, code), salt, codeExpiryMinutes],
    );

    // The lifetime the code was just stored with, so the email quotes what
    // an admin configured rather than the shipped default.
    const emailContent = await billingVerificationCodeEmail(
      await resolveRecipientLocale({ userId: session.userId }),
      code,
      codeExpiryMinutes,
    );
    await sendEmail({
      to: user.email,
      ...emailContent,
    });

    // Mask email for UI
    const parts = user.email.split("@");
    const masked = parts[0].substring(0, 2) + "***@" + parts[1];

    return NextResponse.json({
      success: true,
      message: "Verification code sent to your email.",
      maskedEmail: masked,
    });
  } catch (error) {
    console.error("[Billing] Error sending verification code:", error);
    return NextResponse.json(
      { error: "Failed to send verification code" },
      { status: 500 },
    );
  }
});
