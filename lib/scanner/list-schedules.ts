import pool from "@/lib/database/db";

// user_id is in here because GET mixes the caller's own schedules with any
// their teams share, and PATCH refuses a team change from anyone but the
// owner. A client that cannot tell whose row it is holding has to either hide
// the team control from the owner or offer everyone one that answers 403.
export const SCHEDULE_COLUMNS =
  "id, url, frequency, active, last_run_at, next_run_at, created_at, user_id, team_id, " +
  "preferred_hour_utc, preferred_day_of_week, preferred_day_of_month, " +
  "last_outcome, last_outcome_reason, consecutive_failures, is_public, " +
  "mode, scanners, port_scan, capture_screenshot, keep_latest_only, ai_review";

/** A SCHEDULE_COLUMNS row as the driver returns it. */
export interface ScheduleRow {
  id: number;
  url: string;
  frequency: string;
  active: boolean;
  last_run_at: Date | string | null;
  next_run_at: Date | string | null;
  created_at: Date | string;
  user_id: number;
  team_id: number | null;
  preferred_hour_utc: number;
  preferred_day_of_week: number;
  preferred_day_of_month: number;
  last_outcome: string | null;
  last_outcome_reason: string | null;
  consecutive_failures: number;
  is_public: boolean | null;
  mode: string;
  scanners: string[] | null;
  port_scan: boolean;
  capture_screenshot: boolean;
  keep_latest_only: boolean;
  ai_review: boolean;
}

/** What GET /schedules lists, also read for the dashboard's first paint. */
export async function listSchedules(userId: number) {
  // last_grade is the caller's own latest completed scan of the URL, never a
  // teammate's: a team schedule must not reveal the grade of a scan its creator
  // kept private. A schedule keeps the URL as typed and scan_history the
  // canonical one, which writes a bare root with its slash, so a root is
  // matched in both spellings. A crawl's page rows are not scans of their own.
  const result = await pool.query(
    `SELECT s.*, g.last_grade
       FROM (SELECT ${SCHEDULE_COLUMNS} FROM scheduled_scans
              WHERE user_id = $1 OR team_id IN (SELECT team_id FROM team_members WHERE user_id = $1)) s
       LEFT JOIN LATERAL (
         SELECT h.result_meta->>'siteGrade' AS last_grade
           FROM scan_history h
          WHERE h.user_id = $1 AND h.status = 'completed' AND h.crawl_parent_id IS NULL
            AND h.url IN (s.url, regexp_replace(s.url, '^(https?://[^/?#]+)$', '\\1/'))
          ORDER BY h.scanned_at DESC
          LIMIT 1
       ) g ON true
      ORDER BY s.created_at DESC`,
    [userId],
  );
  return result.rows;
}
