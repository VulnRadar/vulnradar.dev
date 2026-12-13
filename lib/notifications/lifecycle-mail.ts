/**
 * The two account lifecycle messages: one reminder to watch a site a week
 * after a first scan, and one note to an account that has gone quiet.
 *
 * Same shape as posture-digest.ts and lib/api/api-key-expiry.ts: an unref'd
 * interval armed from lib/database/boot/workers.ts, a failure escalator, and
 * sendNotificationEmail for every send, so the deployment kill switch, the
 * Reminders preference (email_reminders), the verified-address rule and the
 * unsubscribe token all apply.
 *
 * Every message is claimed in lifecycle_emails before it is sent, and sent only
 * when the claim returned a row, so two instances cannot both mail it. A claim
 * stays when the mail is held back on purpose (the message is never retried),
 * and is released when the send throws, so a relay outage retries next pass.
 * The selection repeats the preference and address tests so a claim is rarely
 * spent on a mail that cannot go.
 */
import pool from "@/lib/database/db";
import { getSetting } from "@/lib/config/runtime-config";
import { APP_NAME, ROUTES } from "@/lib/config/constants";
import { serverAppUrl } from "@/lib/config/server-app-url";
import { dormantNoteEmail, watchReminderEmail } from "@/lib/email/email";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";
import type { Locale } from "@/lib/i18n/config";
import { sendNotificationEmail } from "@/lib/notifications/notifications";
import { createFailureEscalator } from "@/lib/admin/failure-escalation";
import { logError } from "@/lib/logging/log";
import { hostOfUrlSql } from "@/lib/database/sql-fragments";
import { globalSingleton } from "@/lib/runtime/global-singleton";
import {
  CLAIM_SQL,
  LIFECYCLE_MAIL_INTERVAL_MS,
  LIFECYCLE_MAIL_MAX_PER_RUN,
} from "./lifecycle-constants";

const HOST = hostOfUrlSql("h.url");

const RELEASE_SQL = `DELETE FROM lifecycle_emails
  WHERE user_id = $1 AND kind = $2 AND subject_key = $3`;

/** A crawl's page rows are part of one scan, not scans of their own. */
const OWN_COMPLETED_SCAN = `h.user_id = u.id AND h.status = 'completed' AND h.crawl_parent_id IS NULL`;

// A former Google-only account cannot reach the signed-in pages these mails
// link to until it sets a password; the one notice it gets is google-removed-notice.
const REACHABLE_RECIPIENT = `u.disabled_at IS NULL
    AND u.email_verified_at IS NOT NULL
    AND NOT (u.auth_provider = 'google_removed' AND u.password_hash IS NULL)
    AND COALESCE((SELECT np.email_reminders FROM notification_preferences np WHERE np.user_id = u.id), true)`;

/**
 * Accounts whose first completed scan was 7 to 14 days ago and that have no
 * schedule at all. The window is the point: on the day this shipped, accounts
 * with older first scans got nothing, so there was no back-catalogue to mail.
 * The site is the host scanned most (the latest of those on a tie), and the
 * grade and counts come from its latest completed scan.
 */
export const WATCH_REMINDER_SQL = `
  WITH due AS MATERIALIZED (
    SELECT u.id, u.email
      FROM users u
     WHERE ${REACHABLE_RECIPIENT}
       AND NOT EXISTS (SELECT 1 FROM scheduled_scans s WHERE s.user_id = u.id)
       AND NOT EXISTS (
             SELECT 1 FROM lifecycle_emails le
              WHERE le.user_id = u.id AND le.kind = 'watch_reminder')
       AND (SELECT MIN(h.scanned_at) FROM scan_history h WHERE ${OWN_COMPLETED_SCAN})
           BETWEEN NOW() - INTERVAL '14 days' AND NOW() - INTERVAL '7 days'
     ORDER BY u.id
     LIMIT $1
  )
  SELECT u.id AS user_id, u.email, top.host, top.scan_count,
         last.url, last.grade, last.critical, last.high
    FROM due u
    CROSS JOIN LATERAL (
      SELECT ${HOST} AS host, COUNT(*)::int AS scan_count
        FROM scan_history h
       WHERE ${OWN_COMPLETED_SCAN} AND ${HOST} IS NOT NULL
       GROUP BY 1
       ORDER BY scan_count DESC, MAX(h.scanned_at) DESC
       LIMIT 1
    ) top
    CROSS JOIN LATERAL (
      SELECT h.url,
             h.result_meta->>'siteGrade' AS grade,
             COALESCE((h.summary->>'critical')::int, 0) AS critical,
             COALESCE((h.summary->>'high')::int, 0) AS high
        FROM scan_history h
       WHERE ${OWN_COMPLETED_SCAN} AND ${HOST} = top.host
       ORDER BY h.scanned_at DESC
       LIMIT 1
    ) last
   ORDER BY u.id`;

/**
 * Accounts with at least one completed scan and no active schedule whose
 * latest scan and newest sign-in are both 60 to 90 days old; impersonated
 * sessions are staff, not the user. subject_key is the newer of the two. An
 * absence is skipped once a note was sent after its last activity, not only
 * when the key matches: pruning the sign-in row mid-absence moves the key back
 * to the scan date, and that must not read as a second absence.
 *
 * shortcut: expired sessions are pruned within minutes, so a sign-in older
 * than the session lifetime is not seen and no sign-in row counts as an old
 * one; a last-sign-in column on users would close that if it ever matters.
 */
export const DORMANT_NOTE_SQL = `
  WITH activity AS MATERIALIZED (
    SELECT u.id, u.email,
           (SELECT MAX(h.scanned_at) FROM scan_history h WHERE h.user_id = u.id) AS last_scan,
           (SELECT MAX(s.created_at) FROM sessions s
             WHERE s.user_id = u.id AND s.impersonated_by IS NULL) AS last_sign_in
      FROM users u
     WHERE ${REACHABLE_RECIPIENT}
       AND EXISTS (SELECT 1 FROM scan_history h WHERE ${OWN_COMPLETED_SCAN})
       AND NOT EXISTS (
             SELECT 1 FROM scheduled_scans s WHERE s.user_id = u.id AND s.active)
  ),
  keyed AS MATERIALIZED (
    SELECT a.id, a.email, GREATEST(a.last_scan, a.last_sign_in) AS last_active,
           to_char(GREATEST(a.last_scan, a.last_sign_in) AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS subject_key
      FROM activity a
     WHERE a.last_scan BETWEEN NOW() - INTERVAL '90 days' AND NOW() - INTERVAL '60 days'
       AND (a.last_sign_in IS NULL
            OR a.last_sign_in BETWEEN NOW() - INTERVAL '90 days' AND NOW() - INTERVAL '60 days')
  ),
  due AS MATERIALIZED (
    SELECT k.id, k.email, k.subject_key
      FROM keyed k
     WHERE NOT EXISTS (
             SELECT 1 FROM lifecycle_emails le
              WHERE le.user_id = k.id AND le.kind = 'dormant_note'
                AND le.sent_at >= k.last_active)
     ORDER BY k.id
     LIMIT $1
  )
  SELECT u.id AS user_id, u.email, u.subject_key,
         last.host, last.url, last.grade, last.scanned_at
    FROM due u
    CROSS JOIN LATERAL (
      SELECT ${HOST} AS host, h.url, h.result_meta->>'siteGrade' AS grade, h.scanned_at
        FROM scan_history h
       WHERE ${OWN_COMPLETED_SCAN}
       ORDER BY h.scanned_at DESC
       LIMIT 1
    ) last
   ORDER BY u.id`;

interface WatchReminderRow {
  user_id: number;
  email: string;
  host: string;
  scan_count: number;
  url: string;
  grade: string | null;
  critical: number;
  high: number;
}

interface DormantNoteRow {
  user_id: number;
  email: string;
  subject_key: string;
  host: string | null;
  url: string;
  grade: string | null;
  scanned_at: Date | string;
}

export interface LifecycleMailStats {
  candidates: number;
  sent: number;
  /** Claimed, then held back by the preference or the address. Not retried. */
  held: number;
  errors: number;
}

type EmailContent = Parameters<typeof sendNotificationEmail>[0]["emailContent"];

async function claimAndSend(
  stats: LifecycleMailStats,
  userId: number,
  email: string,
  kind: "watch_reminder" | "dormant_note",
  subjectKey: string,
  build: (locale: Locale) => Promise<EmailContent>,
): Promise<void> {
  let owned = false;
  try {
    const claimed = await pool.query(CLAIM_SQL, [userId, kind, subjectKey]);
    // Another pass or another instance took it first.
    if (claimed.rows.length === 0) return;
    owned = true;
    const delivered = await sendNotificationEmail({
      userId,
      userEmail: email,
      type: "reminders",
      emailContent: await build(await resolveRecipientLocale({ userId })),
    });
    if (delivered) stats.sent++;
    else stats.held++;
  } catch (err) {
    stats.errors++;
    logError("lifecycle-mail", "could not send a lifecycle message", err, {
      userId,
      kind,
    });
    // A send that threw never reached the user, so the next pass retries it.
    if (owned) {
      await pool.query(RELEASE_SQL, [userId, kind, subjectKey]).catch((e) =>
        logError("lifecycle-mail", "could not release a failed claim", e, {
          userId,
          kind,
        }),
      );
    }
  }
}

/** One pass over both messages, at most LIFECYCLE_MAIL_MAX_PER_RUN claims. */
export async function runLifecycleMail(): Promise<LifecycleMailStats> {
  const stats: LifecycleMailStats = {
    candidates: 0,
    sent: 0,
    held: 0,
    errors: 0,
  };
  // Checked here as well as in sendNotificationEmail so nothing is claimed
  // while mail is off: turning it on later must not find accounts already
  // marked as reminded.
  if (!(await getSetting("FEATURE_EMAIL_NOTIFICATIONS"))) return stats;

  const appUrl = await serverAppUrl();
  let budget = LIFECYCLE_MAIL_MAX_PER_RUN;

  // The reminder's one button opens the schedule form, so it only goes out
  // where schedules exist.
  if (await getSetting("FEATURE_SCHEDULED_SCANS")) {
    const { rows } = await pool.query<WatchReminderRow>(WATCH_REMINDER_SQL, [
      budget,
    ]);
    stats.candidates += rows.length;
    budget -= rows.length;
    for (const row of rows) {
      const watchUrl = `${appUrl}${ROUTES.SCHEDULES}?schedule=${encodeURIComponent(row.url)}`;
      await claimAndSend(
        stats,
        row.user_id,
        row.email,
        "watch_reminder",
        "first",
        (locale) =>
          watchReminderEmail(
            locale,
            {
              host: row.host,
              url: row.url,
              grade: row.grade,
              scanCount: row.scan_count,
              criticalCount: row.critical,
              highCount: row.high,
            },
            watchUrl,
          ),
      );
    }
  }

  if (budget > 0) {
    const { rows } = await pool.query<DormantNoteRow>(DORMANT_NOTE_SQL, [
      budget,
    ]);
    stats.candidates += rows.length;
    for (const row of rows) {
      const rescanUrl = `${appUrl}${ROUTES.DASHBOARD}?url=${encodeURIComponent(row.url)}`;
      await claimAndSend(
        stats,
        row.user_id,
        row.email,
        "dormant_note",
        row.subject_key,
        (locale) =>
          dormantNoteEmail(
            locale,
            {
              host: row.host ?? row.url,
              url: row.url,
              grade: row.grade,
              scannedAt: row.scanned_at,
            },
            rescanUrl,
          ),
      );
    }
  }

  return stats;
}

const timer = globalSingleton("vulnradar.lifecycle-mail.timer", () => ({
  current: null as NodeJS.Timeout | null,
}));

export function schedulePeriodicLifecycleMail(): NodeJS.Timeout {
  if (timer.current) clearInterval(timer.current);
  const escalator = createFailureEscalator("lifecycle_mail_worker_failing");
  timer.current = setInterval(async () => {
    try {
      const stats = await runLifecycleMail();
      // Work was due, none of it went, and something threw: the same rule the
      // posture digest uses, so a pass where every send fails is not a success.
      if (stats.candidates > 0 && stats.sent === 0 && stats.errors > 0) {
        escalator.recordFailure(
          "Every lifecycle message is failing: no watch reminder or dormant note has gone out across consecutive passes",
          { candidates: stats.candidates, errors: stats.errors },
        );
      } else {
        escalator.recordSuccess();
      }
    } catch (err) {
      console.error(`[${APP_NAME}] Lifecycle mail pass failed:`, err);
      escalator.recordFailure(
        "The lifecycle mail worker is failing on every pass: watch reminders and dormant notes are not being sent",
      );
    }
  }, LIFECYCLE_MAIL_INTERVAL_MS);
  timer.current.unref?.();
  return timer.current;
}

export function stopPeriodicLifecycleMail(): void {
  if (timer.current) {
    clearInterval(timer.current);
    timer.current = null;
  }
}
