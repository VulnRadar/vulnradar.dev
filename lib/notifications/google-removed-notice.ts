/**
 * The one email to every account whose only way in was Google sign-in, which
 * 4.0 removed. The data clear (lib/database/schema/google-removal.mjs) marks
 * those accounts auth_provider = 'google_removed'; this tells each of them, at
 * a verified address, how to set a password.
 *
 * Transactional, so it goes through sendEmail rather than
 * sendNotificationEmail: the reminder preferences and the unsubscribe footer
 * are for mail a person can do without, and this is the way back into their
 * account. It is still sent once: each send first claims
 * (user_id, 'google_removed', 'notice') in lifecycle_emails, as the lifecycle
 * jobs do, and a claim is released only when the send throws, so the next
 * pass retries it. With mail off nothing is claimed, so turning mail on later
 * still sends it. Batches of LIFECYCLE_MAIL_MAX_PER_RUN on the lifecycle
 * cadence, and the timer stops once a pass finds nobody left to tell.
 */
import pool from "@/lib/database/db";
import { getSetting } from "@/lib/config/runtime-config";
import { ROUTES } from "@/lib/config/constants";
import { secretLinkAppUrl } from "@/lib/config/server-app-url";
import {
  googleRemovedNoticeEmail,
  isEmailConfigured,
  sendEmail,
} from "@/lib/email/email";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";
import { logError } from "@/lib/logging/log";
import { globalSingleton } from "@/lib/runtime/global-singleton";
import {
  CLAIM_SQL,
  LIFECYCLE_MAIL_INTERVAL_MS,
  LIFECYCLE_MAIL_MAX_PER_RUN,
} from "./lifecycle-constants";

const KIND = "google_removed";
const SUBJECT_KEY = "notice";

export const GOOGLE_REMOVED_RECIPIENTS_SQL = `
  SELECT u.id AS user_id, u.email
    FROM users u
   WHERE u.auth_provider = 'google_removed'
     AND u.password_hash IS NULL
     AND u.email_verified_at IS NOT NULL
     AND u.disabled_at IS NULL
     AND NOT EXISTS (
           SELECT 1 FROM lifecycle_emails le
            WHERE le.user_id = u.id AND le.kind = 'google_removed')
   ORDER BY u.id
   LIMIT $1`;

const RELEASE_SQL = `DELETE FROM lifecycle_emails
  WHERE user_id = $1 AND kind = $2 AND subject_key = $3`;

export interface GoogleRemovedNoticeStats {
  candidates: number;
  sent: number;
  errors: number;
  /** Mail is off, so nothing was looked at or claimed. */
  mailOff: boolean;
}

/**
 * Where the notice's button goes: the sign-in page's set-a-password form.
 * The address is not in the link, because a query string ends up in access
 * and CDN logs; the person types it.
 */
export function setPasswordUrl(appUrl: string): string {
  return `${appUrl}${ROUTES.LOGIN}?notice=google_removed`;
}

/** One pass: at most LIFECYCLE_MAIL_MAX_PER_RUN claims. */
export async function runGoogleRemovedNotice(): Promise<GoogleRemovedNoticeStats> {
  const stats: GoogleRemovedNoticeStats = {
    candidates: 0,
    sent: 0,
    errors: 0,
    mailOff: false,
  };
  if (
    !isEmailConfigured() ||
    !(await getSetting("FEATURE_EMAIL_NOTIFICATIONS"))
  ) {
    stats.mailOff = true;
    return stats;
  }

  const { rows } = await pool.query<{ user_id: number; email: string }>(
    GOOGLE_REMOVED_RECIPIENTS_SQL,
    [LIFECYCLE_MAIL_MAX_PER_RUN],
  );
  stats.candidates = rows.length;
  if (rows.length === 0) return stats;

  const appUrl = secretLinkAppUrl();
  for (const row of rows) {
    let owned = false;
    try {
      const claimed = await pool.query(CLAIM_SQL, [
        row.user_id,
        KIND,
        SUBJECT_KEY,
      ]);
      // Another pass or another instance took it first.
      if (claimed.rows.length === 0) continue;
      owned = true;
      await sendEmail({
        to: row.email,
        ...(await googleRemovedNoticeEmail(
          await resolveRecipientLocale({ userId: row.user_id }),
          setPasswordUrl(appUrl),
        )),
      });
      stats.sent++;
    } catch (err) {
      stats.errors++;
      logError("google-removed-notice", "could not send the notice", err, {
        userId: row.user_id,
      });
      if (owned) {
        await pool
          .query(RELEASE_SQL, [row.user_id, KIND, SUBJECT_KEY])
          .catch((e) =>
            logError(
              "google-removed-notice",
              "could not release a failed claim",
              e,
              {
                userId: row.user_id,
              },
            ),
          );
      }
    }
  }
  return stats;
}

const timer = globalSingleton("vulnradar.google-removed-notice.timer", () => ({
  current: null as NodeJS.Timeout | null,
}));

export function schedulePeriodicGoogleRemovedNotice(): NodeJS.Timeout {
  if (timer.current) clearInterval(timer.current);
  timer.current = setInterval(async () => {
    try {
      const stats = await runGoogleRemovedNotice();
      // Nobody left to tell. A later boot starts it again, which costs one
      // query, so an account restored from a backup is still reached.
      if (!stats.mailOff && stats.candidates === 0) {
        stopPeriodicGoogleRemovedNotice();
      }
    } catch (err) {
      logError("google-removed-notice", "a notice pass failed", err);
    }
  }, LIFECYCLE_MAIL_INTERVAL_MS);
  timer.current.unref?.();
  return timer.current;
}

export function stopPeriodicGoogleRemovedNotice(): void {
  if (timer.current) {
    clearInterval(timer.current);
    timer.current = null;
  }
}
