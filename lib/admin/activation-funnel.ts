import pool from "@/lib/database/db";

/**
 * Whether new accounts come back, read from rows the product already keeps.
 *
 * The stats strip counts totals, which only ever go up and so cannot say
 * whether the watch reminder or the dormant note did anything. These can: of
 * the accounts created in the last 30 days, how many got as far as a scan, a
 * schedule, a webhook, two-factor, and a second scan a week or more after the
 * first; and of the lifecycle mail sent in the same window, how many of the
 * accounts it went to acted on it. No event tracking: every figure is a COUNT
 * over scan_history, scheduled_scans, webhooks, users and lifecycle_emails.
 *
 * A return is a completed scan the person started. Scheduled runs are left
 * out (source 'scheduled'), or an account with a schedule would "come back"
 * every week without anyone opening the site. Each window is open at its far
 * end and closed at its near one: created 30 days ago to the second is out, a
 * scan 7 days after the first to the second is in. `at` lets the integration
 * tier put the window where no other suite's rows are; the panel passes
 * nothing and gets NOW().
 */
export interface ActivationFunnel {
  /** Accounts created in the last 30 days: the cohort the next five are of. */
  new_accounts_30d: number;
  with_completed_scan: number;
  with_active_schedule: number;
  with_active_webhook: number;
  /** Scanned again 7 or more days after their first scan. */
  returned_after_7d: number;
  with_two_factor: number;
  /** Accounts sent a watch reminder in the last 30 days. */
  watch_reminded: number;
  /** Of those, the accounts that created a schedule within 7 days of one. */
  watch_reminded_scheduled: number;
  /** Accounts sent a dormant note in the last 30 days. */
  dormant_noted: number;
  /** Of those, the accounts that ran a scan within 14 days of one. */
  dormant_noted_returned: number;
}

const ACTIVATION_SQL = `
  WITH t AS (SELECT COALESCE($1::timestamptz, NOW()) AS now),
  cohort AS (
    SELECT u.id, (u.totp_enabled OR u.two_factor_method = 'email') IS TRUE AS two_factor
    FROM users u, t
    WHERE u.created_at > t.now - INTERVAL '30 days' AND u.created_at <= t.now
  ),
  sent AS (
    SELECT le.user_id, le.kind, le.sent_at
    FROM lifecycle_emails le, t
    WHERE le.kind IN ('watch_reminder', 'dormant_note')
      AND le.sent_at > t.now - INTERVAL '30 days' AND le.sent_at <= t.now
  )
  SELECT
    (SELECT COUNT(*)::int FROM cohort) AS new_accounts_30d,
    (SELECT COUNT(*)::int FROM cohort c WHERE EXISTS (
      SELECT 1 FROM scan_history s WHERE s.user_id = c.id AND s.status = 'completed'
    )) AS with_completed_scan,
    (SELECT COUNT(*)::int FROM cohort c WHERE EXISTS (
      SELECT 1 FROM scheduled_scans ss WHERE ss.user_id = c.id AND ss.active = true
    )) AS with_active_schedule,
    (SELECT COUNT(*)::int FROM cohort c WHERE EXISTS (
      SELECT 1 FROM webhooks w WHERE w.user_id = c.id AND w.active = true
    )) AS with_active_webhook,
    (SELECT COUNT(*)::int FROM cohort c WHERE (
      SELECT MAX(s.scanned_at) - MIN(s.scanned_at) FROM scan_history s
      WHERE s.user_id = c.id AND s.status = 'completed' AND s.source <> 'scheduled'
    ) >= INTERVAL '7 days') AS returned_after_7d,
    (SELECT COUNT(*)::int FROM cohort WHERE two_factor) AS with_two_factor,
    (SELECT COUNT(DISTINCT user_id)::int FROM sent WHERE kind = 'watch_reminder') AS watch_reminded,
    (SELECT COUNT(DISTINCT se.user_id)::int FROM sent se
      WHERE se.kind = 'watch_reminder' AND EXISTS (
        SELECT 1 FROM scheduled_scans ss WHERE ss.user_id = se.user_id
          AND ss.created_at >= se.sent_at AND ss.created_at <= se.sent_at + INTERVAL '7 days'
      )) AS watch_reminded_scheduled,
    (SELECT COUNT(DISTINCT user_id)::int FROM sent WHERE kind = 'dormant_note') AS dormant_noted,
    (SELECT COUNT(DISTINCT se.user_id)::int FROM sent se
      WHERE se.kind = 'dormant_note' AND EXISTS (
        SELECT 1 FROM scan_history s WHERE s.user_id = se.user_id
          AND s.status = 'completed' AND s.source <> 'scheduled'
          AND s.scanned_at > se.sent_at AND s.scanned_at <= se.sent_at + INTERVAL '14 days'
      )) AS dormant_noted_returned
`;

export async function readActivationFunnel(
  at: Date | null = null,
): Promise<ActivationFunnel> {
  const { rows } = await pool.query<ActivationFunnel>(ACTIVATION_SQL, [at]);
  return rows[0];
}
