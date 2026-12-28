import { getTrialNotice } from "@/app/actions/trial";
import { readUiState } from "@/lib/account/ui-state";
import { getGettingStarted } from "@/lib/account/getting-started";
import { getSettings } from "@/lib/config/runtime-config";
import pool from "@/lib/database/db";
import { listSchedules } from "@/lib/scanner/list-schedules";

/** The account facts that decide which dashboard panels show and how tall. */
export async function loadDashboardSeed(userId: number) {
  const [checklist, user, settings, trial] = await Promise.all([
    getGettingStarted(userId),
    pool.query<{ ui_state: unknown; scans_private_by_default: boolean }>(
      "SELECT ui_state, scans_private_by_default FROM users WHERE id = $1",
      [userId],
    ),
    getSettings(["FEATURE_SCHEDULED_SCANS"]),
    getTrialNotice(),
  ]);
  const schedules = settings.FEATURE_SCHEDULED_SCANS
    ? await listSchedules(userId)
    : null;
  // The empty watched panel offers the latest scan's host on its button.
  const latest =
    schedules?.length === 0
      ? await pool.query<{ url: string }>(
          `SELECT url FROM scan_history
            WHERE user_id = $1 AND status = 'completed' AND crawl_parent_id IS NULL
            ORDER BY scanned_at DESC LIMIT 1`,
          [userId],
        )
      : null;
  return {
    uiState: readUiState(user.rows[0]?.ui_state),
    // True when unread, so a failed read never flashes the notice.
    scansPrivateByDefault: user.rows[0]?.scans_private_by_default ?? true,
    checklist,
    // The shape GET /schedules sends: dates as strings.
    schedules: schedules && JSON.parse(JSON.stringify(schedules)),
    latestUrl: latest?.rows[0]?.url ?? null,
    trial,
  };
}

export type DashboardSeedData = Awaited<ReturnType<typeof loadDashboardSeed>>;
