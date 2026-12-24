import { randomBytes } from "node:crypto";
import { getUserLocale } from "@/lib/i18n/translate";
import type { PoolClient } from "pg";
import pool from "@/lib/database/db";
import { sendEmail, emailVerificationEmail } from "@/lib/email/email";
import { getSetting } from "@/lib/config/runtime-config";
import { secretLinkAppUrl } from "@/lib/config/server-app-url";
import { hashAuthToken } from "@/lib/auth/token-hash";

/**
 * Mint a fresh single-use email-verification token for a user and send the
 * verification link (fire-and-forget). Stores hashAuthToken(token) (see
 * lib/auth/token-hash.ts) so verify-email matches on the hash, never the raw
 * token. Links already mailed to this same address stay live until they
 * expire: people press "Resend" seconds after signing up and then open
 * whichever email lands first. Links to any other address are dropped.
 *
 * Shared by resend-verification and the profile email-change path so both
 * mint/store/send identically -- previously only resend-verification did
 * this, so changing your email left email_verified_at NULL with no link ever
 * sent, stranding the account until the user manually hit resend.
 *
 * The row records the address the link goes to. verify-email acts on it only
 * while the account still holds that address (it sets email_verified_at) or
 * is waiting to move to it in users.pending_email (it swaps the address in),
 * so the link proves control of one inbox and cannot vouch for any other.
 *
 * Pass `client` to run the token write inside a caller's transaction; omit it
 * to use the shared pool. `awaitSend` waits for the mail server and lets a
 * send failure reach the caller, for a caller that has spent a rate-limit
 * allowance on the send and has to give it back when no mail left.
 */
export async function sendEmailVerification(
  userId: number,
  name: string | null,
  email: string,
  client?: PoolClient,
  options: { awaitSend?: boolean } = {},
): Promise<void> {
  const db = client ?? pool;
  const to = email.toLowerCase().trim();
  const token = randomBytes(32).toString("hex");
  const tokenHash = hashAuthToken(token);
  const emailVerificationHours = await getSetting("EMAIL_VERIFICATION_HOURS");
  const expiresAt = new Date(
    Date.now() + emailVerificationHours * 60 * 60 * 1000,
  );

  await db.query(
    "DELETE FROM email_verification_tokens WHERE user_id = $1 AND email IS DISTINCT FROM $2",
    [userId, to],
  );
  await db.query(
    "INSERT INTO email_verification_tokens (user_id, token_hash, expires_at, email) VALUES ($1, $2, $3, $4)",
    [userId, tokenHash, expiresAt, to],
  );

  const verifyLink = `${secretLinkAppUrl()}/verify-email?token=${token}`;
  const emailContent = await emailVerificationEmail(
    await getUserLocale(userId),
    name ?? "",
    verifyLink,
    emailVerificationHours,
  );
  if (options.awaitSend) {
    await sendEmail({ to, ...emailContent });
    return;
  }
  setImmediate(() => {
    sendEmail({
      to,
      ...emailContent,
    }).catch((err) => {
      console.error("[Email Error] Failed to send verification email:", err);
    });
  });
}
