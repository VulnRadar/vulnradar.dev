/**
 * The week's notice before an API key with an expiry stops working.
 *
 * A key given 30, 90 or 365 days (POST /keys) is refused by validateApiKey the
 * moment it expires, and the first sign of that would otherwise be a red CI
 * run. Once an hour this finds the keys expiring within seven days that have
 * not been warned about, stamps them and mails their owners.
 */
import pool from "@/lib/database/db";
import { APP_NAME, ROUTES } from "@/lib/config/constants";
import { serverAppUrl } from "@/lib/config/server-app-url";
import { apiKeyExpiringEmail } from "@/lib/email/email";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";
import { sendNotificationEmail } from "@/lib/notifications/notifications";
import { logError } from "@/lib/logging/log";
import { globalSingleton } from "@/lib/runtime/global-singleton";

export const API_KEY_EXPIRY_WARNING_INTERVAL_MS = 60 * 60 * 1000;

interface ExpiringKeyRow {
  id: number;
  user_id: number;
  name: string;
  expires_at: Date | string;
  email: string;
}

/**
 * One pass. The UPDATE claims each key and stamps expiry_warning_sent_at in the
 * same statement, so two instances running the pass together cannot both mail
 * the same key, and a key that has been warned never matches again. Returns
 * how many warnings went out.
 *
 * A key is claimed before its mail is sent, so a send that fails is not
 * retried: one missed heads-up costs less than mailing someone every hour.
 */
export async function runApiKeyExpiryWarnings(): Promise<number> {
  const { rows } = await pool.query<ExpiringKeyRow>(
    `UPDATE api_keys ak
        SET expiry_warning_sent_at = NOW()
       FROM users u
      WHERE u.id = ak.user_id
        AND u.disabled_at IS NULL
        AND ak.revoked_at IS NULL
        AND ak.expiry_warning_sent_at IS NULL
        AND ak.expires_at > NOW()
        AND ak.expires_at <= NOW() + INTERVAL '7 days'
      RETURNING ak.id, ak.user_id, ak.name, ak.expires_at, u.email`,
  );
  if (rows.length === 0) return 0;

  const manageUrl = `${await serverAppUrl()}${ROUTES.PROFILE}?tab=developer`;
  let sent = 0;
  for (const row of rows) {
    try {
      // A security notice: a credential is about to stop working, which is
      // not something an unsubscribe from API activity mail should hide.
      const delivered = await sendNotificationEmail({
        userId: row.user_id,
        userEmail: row.email,
        type: "security",
        emailContent: await apiKeyExpiringEmail(
          await resolveRecipientLocale({ userId: row.user_id }),
          row.name,
          row.expires_at,
          manageUrl,
        ),
      });
      if (delivered) sent++;
    } catch (err) {
      logError("api-key-expiry", "could not send a key expiry warning", err, {
        keyId: row.id,
      });
    }
  }
  return sent;
}

const timer = globalSingleton("vulnradar.api-key-expiry.timer", () => ({
  current: null as NodeJS.Timeout | null,
}));

export function schedulePeriodicApiKeyExpiryWarnings(): NodeJS.Timeout {
  if (timer.current) clearInterval(timer.current);
  timer.current = setInterval(async () => {
    try {
      await runApiKeyExpiryWarnings();
    } catch (err) {
      console.error(`[${APP_NAME}] API key expiry warning pass failed:`, err);
    }
  }, API_KEY_EXPIRY_WARNING_INTERVAL_MS);
  timer.current.unref?.();
  return timer.current;
}

export function stopPeriodicApiKeyExpiryWarnings(): void {
  if (timer.current) {
    clearInterval(timer.current);
    timer.current = null;
  }
}
