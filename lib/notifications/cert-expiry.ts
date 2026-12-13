/**
 * Certificate expiry warnings for watched sites.
 *
 * Every scan records the leaf certificate's end date in
 * result_meta.tlsNotAfter (lib/scanner/ssl-grade.ts, execute-scan.ts). For
 * each host with an active schedule this reads that date from the schedule
 * owner's latest completed scan of the host and warns at 14, 7 and 1 days
 * before it: the most urgent of those the date has reached, once. The claim's
 * key carries the end date, so a renewed certificate starts clean and is never
 * warned about twice. A certificate already past its end date is left to the
 * scan's own critical finding.
 *
 * Each warning goes to the bell and, through sendNotificationEmail, to the
 * inbox under the Certificate expiry preference. Same claim-then-send rule as
 * lifecycle-mail.ts: a claim that was then held back is not retried.
 */
import pool from "@/lib/database/db";
import { getSetting } from "@/lib/config/runtime-config";
import { APP_NAME } from "@/lib/config/constants";
import { certExpiryEmail } from "@/lib/email/email";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";
import { sendNotificationEmail } from "@/lib/notifications/notifications";
import { createUserNotification } from "@/lib/notifications/user-notifications";
import { createFailureEscalator } from "@/lib/admin/failure-escalation";
import { logError } from "@/lib/logging/log";
import { hostOfUrlSql } from "@/lib/database/sql-fragments";
import { globalSingleton } from "@/lib/runtime/global-singleton";
import { formatDate } from "@/lib/ui/format-date";
import { pluralize } from "@/lib/ui/plural";
import {
  CERT_EXPIRY_INTERVAL_MS,
  CLAIM_SQL,
  LIFECYCLE_MAIL_MAX_PER_RUN,
} from "./lifecycle-constants";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The due warnings, one per owner and host. The ISO shape test runs in a
 * materialized step before the cast, so a malformed value is skipped rather
 * than failing the whole pass.
 */
export const CERT_EXPIRY_SQL = `
  WITH watched AS MATERIALIZED (
    SELECT DISTINCT s.user_id, u.email, ${hostOfUrlSql("s.url")} AS host
      FROM scheduled_scans s
      JOIN users u ON u.id = s.user_id
     WHERE s.active AND u.disabled_at IS NULL
  ),
  latest AS MATERIALIZED (
    SELECT w.user_id, w.email, w.host, last.not_after
      FROM watched w
      CROSS JOIN LATERAL (
        SELECT h.result_meta->>'tlsNotAfter' AS not_after
          FROM scan_history h
         WHERE h.user_id = w.user_id AND h.status = 'completed'
           AND h.crawl_parent_id IS NULL
           AND ${hostOfUrlSql("h.url")} = w.host
         ORDER BY h.scanned_at DESC
         LIMIT 1
      ) last
     WHERE w.host IS NOT NULL
       AND last.not_after ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$'
  ),
  due AS (
    SELECT l.user_id, l.email, l.host, l.not_after,
           CASE WHEN l.not_after::timestamptz <= NOW() + INTERVAL '1 day' THEN 1
                WHEN l.not_after::timestamptz <= NOW() + INTERVAL '7 days' THEN 7
                ELSE 14 END AS threshold
      FROM latest l
     WHERE l.not_after::timestamptz > NOW()
       AND l.not_after::timestamptz <= NOW() + INTERVAL '14 days'
  )
  SELECT d.user_id, d.email, d.host, d.not_after, d.threshold,
         d.host || '|' || d.not_after || '|' || d.threshold AS subject_key
    FROM due d
   WHERE NOT EXISTS (
           SELECT 1 FROM lifecycle_emails le
            WHERE le.user_id = d.user_id AND le.kind = 'cert_expiry'
              AND le.subject_key = d.host || '|' || d.not_after || '|' || d.threshold)
   ORDER BY d.user_id, d.host
   LIMIT $1`;

interface CertExpiryRow {
  user_id: number;
  email: string;
  host: string;
  not_after: string;
  threshold: number;
  subject_key: string;
}

export interface CertExpiryStats {
  candidates: number;
  sent: number;
  held: number;
  errors: number;
}

export async function runCertExpiryWarnings(
  now: Date = new Date(),
): Promise<CertExpiryStats> {
  const stats: CertExpiryStats = {
    candidates: 0,
    sent: 0,
    held: 0,
    errors: 0,
  };
  // Nothing is claimed while mail is off, so turning it on later does not
  // find certificates already marked as warned.
  if (!(await getSetting("FEATURE_EMAIL_NOTIFICATIONS"))) return stats;

  const { rows } = await pool.query<CertExpiryRow>(CERT_EXPIRY_SQL, [
    LIFECYCLE_MAIL_MAX_PER_RUN,
  ]);
  stats.candidates = rows.length;

  for (const row of rows) {
    try {
      const claimed = await pool.query(CLAIM_SQL, [
        row.user_id,
        "cert_expiry",
        row.subject_key,
      ]);
      if (claimed.rows.length === 0) continue;

      const daysLeft = Math.max(
        0,
        Math.floor(
          (new Date(row.not_after).getTime() - now.getTime()) / DAY_MS,
        ),
      );
      const left =
        daysLeft < 1 ? "Less than a day" : pluralize(daysLeft, "day");

      // The bell is not an email preference, so it lands even when the mail
      // below is held back.
      try {
        await createUserNotification({
          userId: row.user_id,
          type: "cert_expiry",
          title: "A TLS certificate is about to expire",
          message: `The certificate for ${row.host} expires on ${formatDate(row.not_after)}. ${left} left to renew it before browsers start blocking the site.`,
        });
      } catch (err) {
        logError("cert-expiry", "could not add the bell notification", err, {
          userId: row.user_id,
        });
      }

      const delivered = await sendNotificationEmail({
        userId: row.user_id,
        userEmail: row.email,
        type: "cert_expiry",
        emailContent: await certExpiryEmail(
          await resolveRecipientLocale({ userId: row.user_id }),
          row.host,
          row.not_after,
          daysLeft,
        ),
      });
      if (delivered) stats.sent++;
      else stats.held++;
    } catch (err) {
      stats.errors++;
      logError("cert-expiry", "could not send a certificate warning", err, {
        userId: row.user_id,
      });
    }
  }
  return stats;
}

const timer = globalSingleton("vulnradar.cert-expiry.timer", () => ({
  current: null as NodeJS.Timeout | null,
}));

export function schedulePeriodicCertExpiryWarnings(): NodeJS.Timeout {
  if (timer.current) clearInterval(timer.current);
  const escalator = createFailureEscalator("cert_expiry_worker_failing");
  timer.current = setInterval(async () => {
    try {
      const stats = await runCertExpiryWarnings();
      if (stats.candidates > 0 && stats.sent === 0 && stats.errors > 0) {
        escalator.recordFailure(
          "Every certificate expiry warning is failing across consecutive passes",
          { candidates: stats.candidates, errors: stats.errors },
        );
      } else {
        escalator.recordSuccess();
      }
    } catch (err) {
      console.error(`[${APP_NAME}] Certificate expiry pass failed:`, err);
      escalator.recordFailure(
        "The certificate expiry worker is failing on every pass: no expiry warnings are being sent",
      );
    }
  }, CERT_EXPIRY_INTERVAL_MS);
  timer.current.unref?.();
  return timer.current;
}

export function stopPeriodicCertExpiryWarnings(): void {
  if (timer.current) {
    clearInterval(timer.current);
    timer.current = null;
  }
}
