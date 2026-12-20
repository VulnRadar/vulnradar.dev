/**
 * Sends again the mail that failed on our side (lib/email/retry-policy.ts).
 *
 * Same shape as lib/api/api-key-expiry.ts: an unref'd interval armed from
 * lib/database/boot/workers.ts. The rows are the Email Logs rows sendEmail
 * wrote, so the admin panel shows each message's attempts and next try without
 * a second table to keep in step.
 *
 * Every process runs this pass, so a row is claimed before it is sent: one
 * UPDATE picks the due rows with FOR UPDATE SKIP LOCKED, counts the attempt and
 * moves next_retry_at past the time a send can take. A second process running
 * the same pass skips the locked rows and then no longer sees them as due, so
 * it never sends the same message. If this process dies mid-send, the row comes
 * due again when that lease runs out and goes with the same Message-ID, which
 * is the one duplicate this cannot rule out.
 */
import pool from "@/lib/database/db";
import { APP_NAME } from "@/lib/config/constants";
import { resendStoredMessage } from "@/lib/email/email";
import {
  EMAIL_MAX_ATTEMPTS,
  isRetryableSendError,
  retryDelayAfter,
  type StoredEmail,
} from "@/lib/email/retry-policy";
import { logError } from "@/lib/logging/log";
import { globalSingleton } from "@/lib/runtime/global-singleton";

export const EMAIL_RETRY_INTERVAL_MS = 60_000;

/** Rows per pass, so a backlog after an outage drains without a burst the
 *  relay would throttle. */
const EMAIL_RETRY_BATCH = 20;

/** How long a claimed row is held before it counts as abandoned. Longer than
 *  nodemailer's own connection, greeting and socket timeouts together. */
const EMAIL_RETRY_LEASE_MS = 15 * 60_000;

export const CLAIM_RETRIES_SQL = `
  UPDATE email_logs
     SET attempts = attempts + 1,
         next_retry_at = NOW() + $2::float8 * INTERVAL '1 millisecond'
   WHERE id IN (
           SELECT id FROM email_logs
            WHERE next_retry_at <= NOW() AND retry_payload IS NOT NULL
            ORDER BY next_retry_at
            LIMIT $1
            FOR UPDATE SKIP LOCKED)
  RETURNING id, attempts, retry_payload`;

/**
 * The outcome of one attempt. A NULL delay gives up: next_retry_at and the
 * stored message are cleared together, so nothing is kept once it cannot be
 * used.
 */
export const FINISH_RETRY_SQL = `
  UPDATE email_logs
     SET status = $2,
         error_message = $3,
         smtp_code = $4,
         smtp_command = $5,
         smtp_response = $6,
         error_code = $7,
         message_id = COALESCE($8, message_id),
         next_retry_at = NOW() + $9::float8 * INTERVAL '1 millisecond',
         retry_payload = CASE WHEN $9::float8 IS NULL THEN NULL ELSE retry_payload END
   WHERE id = $1`;

const ABANDON_RETRY_SQL = `
  UPDATE email_logs SET next_retry_at = NULL, retry_payload = NULL WHERE id = $1`;

interface ClaimedRetry {
  id: number;
  attempts: number;
  retry_payload: StoredEmail;
}

export interface EmailRetryPassResult {
  sent: number;
  rescheduled: number;
  gaveUp: number;
}

/** One pass: claim what is due, send it, write down how it went. */
export async function runEmailRetryPass(): Promise<EmailRetryPassResult> {
  const result: EmailRetryPassResult = { sent: 0, rescheduled: 0, gaveUp: 0 };
  const { rows } = await pool.query<ClaimedRetry>(CLAIM_RETRIES_SQL, [
    EMAIL_RETRY_BATCH,
    EMAIL_RETRY_LEASE_MS,
  ]);

  for (const row of rows) {
    try {
      // Only reachable after a process died holding the row.
      if (row.attempts > EMAIL_MAX_ATTEMPTS) {
        await pool.query(ABANDON_RETRY_SQL, [row.id]);
        result.gaveUp++;
        continue;
      }
      const outcome = await resendStoredMessage(row.retry_payload);
      const { delivery } = outcome;
      if (outcome.sent) {
        await pool.query(FINISH_RETRY_SQL, [
          row.id,
          "sent",
          null,
          delivery.smtpCode ?? null,
          delivery.smtpCommand ?? null,
          delivery.smtpResponse ?? null,
          null,
          delivery.messageId ?? null,
          null,
        ]);
        result.sent++;
        continue;
      }
      const delay = isRetryableSendError(outcome.error)
        ? retryDelayAfter(row.attempts)
        : null;
      await pool.query(FINISH_RETRY_SQL, [
        row.id,
        "failed",
        outcome.error instanceof Error
          ? outcome.error.message
          : String(outcome.error),
        delivery.smtpCode ?? null,
        delivery.smtpCommand ?? null,
        delivery.smtpResponse ?? null,
        delivery.errorCode ?? null,
        null,
        delay,
      ]);
      if (delay === null) result.gaveUp++;
      else result.rescheduled++;
    } catch (err) {
      // The row keeps its lease and comes due again when it runs out.
      logError("email-retry", "could not retry an email", err, {
        emailLogId: row.id,
      });
    }
  }
  return result;
}

const timer = globalSingleton("vulnradar.email-retry.timer", () => ({
  current: null as NodeJS.Timeout | null,
}));

export function schedulePeriodicEmailRetries(): NodeJS.Timeout {
  if (timer.current) clearInterval(timer.current);
  timer.current = setInterval(async () => {
    try {
      await runEmailRetryPass();
    } catch (err) {
      console.error(`[${APP_NAME}] Email retry pass failed:`, err);
    }
  }, EMAIL_RETRY_INTERVAL_MS);
  timer.current.unref?.();
  return timer.current;
}

export function stopPeriodicEmailRetries(): void {
  if (timer.current) {
    clearInterval(timer.current);
    timer.current = null;
  }
}
