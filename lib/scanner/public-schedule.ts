import type { ScheduleRow } from "./list-schedules";

const iso = (value: Date | string | null) =>
  value === null ? null : new Date(value).toISOString();

/** A schedule as API v4 answers it: named keys only, never a teammate's id. */
export function publicSchedule(row: ScheduleRow, callerId: number) {
  return {
    id: row.id,
    url: row.url,
    active: row.active,
    frequency: row.frequency,
    preferredHourUtc: row.preferred_hour_utc,
    preferredDayOfWeek: row.preferred_day_of_week,
    preferredDayOfMonth: row.preferred_day_of_month,
    // Null is a schedule nobody chose a visibility for, which runs private.
    isPublic: row.is_public === true,
    mode: row.mode,
    scanners: row.scanners,
    portScan: row.port_scan,
    captureScreenshot: row.capture_screenshot,
    keepLatestOnly: row.keep_latest_only,
    aiReview: row.ai_review,
    owned: row.user_id === callerId,
    lastRunAt: iso(row.last_run_at),
    nextRunAt: iso(row.next_run_at),
    lastOutcome: row.last_outcome,
    lastOutcomeReason: row.last_outcome_reason,
    createdAt: iso(row.created_at),
  };
}
