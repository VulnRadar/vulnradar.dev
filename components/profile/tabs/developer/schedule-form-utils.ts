/**
 * The pure parts of the schedule form and its edit dialog: what a schedule
 * scans, the status line a row shows, and the PATCH body an edit sends.
 * Kept out of schedules-section.tsx so each can be tested without rendering.
 */
import { RUN_NOTES } from "@/lib/scanner/schedule-run-notes";
import { FREQUENCIES } from "@/lib/scanner/schedule-timing";
import type { ScheduleItem } from "@/components/profile/types";
import { englishDevT } from "./english-translator";
import type { DevTranslator } from "./types";
import {
  localHourAndDomToUtc,
  localHourAndDowToUtc,
  localHourToUtc,
} from "./schedule-time-utils";

/** What a schedule scans and who can see the result. */
export interface ScheduleScanOptions {
  isPublic: boolean;
  mode: "quick" | "deep";
  /** null runs every default scanner. */
  scanners: string[] | null;
  portScan: boolean;
  captureScreenshot: boolean;
  /** A finished run deletes this site's earlier scheduled results. */
  keepLatestOnly: boolean;
  /** AI checks a finished run's findings and writes its summary. */
  aiReview: boolean;
}

/** A schedule nobody chose a visibility for is private: nobody is watching a
 *  run at 3am, so the safe answer is the one that publishes nothing. */
export const DEFAULT_SCAN_OPTIONS: ScheduleScanOptions = {
  isPublic: false,
  mode: "quick",
  scanners: null,
  portScan: false,
  captureScreenshot: false,
  keepLatestOnly: false,
  aiReview: false,
};

/** The fields GET /api/v3/schedules returns beyond the shared ScheduleItem. */
export interface ScheduleRowExtras {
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

export type ScheduleRow = ScheduleItem & Partial<ScheduleRowExtras>;

export function scanOptionsOf(sch: ScheduleRow): ScheduleScanOptions {
  return {
    isPublic: sch.is_public === true,
    mode: sch.mode === "deep" ? "deep" : "quick",
    scanners: sch.scanners && sch.scanners.length > 0 ? sch.scanners : null,
    portScan: sch.port_scan === true,
    captureScreenshot: sch.capture_screenshot === true,
    keepLatestOnly: sch.keep_latest_only === true,
    aiReview: sch.ai_review === true,
  };
}

/**
 * The options "Scan this site on a schedule" carries from the scan it was
 * started on (?schedulePublic=1&scheduleMode=deep&scheduleScanners=headers,ssl
 * &schedulePorts=1&scheduleScreenshot=1). Anything absent keeps the default, so
 * a bare ?schedule=<url> still opens a private quick schedule.
 */
export function scanOptionsFromQuery(
  get: (name: string) => string | null,
): ScheduleScanOptions {
  const scanners = (get("scheduleScanners") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    isPublic: get("schedulePublic") === "1",
    mode: get("scheduleMode") === "deep" ? "deep" : "quick",
    scanners: scanners.length > 0 ? scanners : null,
    portScan: get("schedulePorts") === "1",
    captureScreenshot: get("scheduleScreenshot") === "1",
    keepLatestOnly: false,
    aiReview: false,
  };
}

/** The catalog key of the sentence for an outcome the worker gave no reason for. */
const GATED_FALLBACK: Record<string, string> = {
  quota_gated: "status.quota",
  concurrency_gated: "status.concurrency",
  target_gated: "status.target",
  blocked: "status.blocked",
};

/** A cadence's name in the reader's language, or null for a value outside the known set. */
export function frequencyLabel(
  frequency: string,
  t: DevTranslator,
): string | null {
  return frequency in FREQUENCIES ? t(`frequency.${frequency}`) : null;
}

export interface ScheduleStatus {
  kind: "not-running" | "failed";
  text: string;
}

/**
 * The line under a row saying why the last run did not produce a scan. The
 * worker writes the reason as the sentence to show, in English, since it is
 * stored with the row; this adds the translated prefix, a translated fallback
 * for a reason it did not write, and the failure streak. A schedule that last
 * ran fine, or has not come due yet, has no line, unless it left something out
 * (RUN_NOTES).
 */
export function scheduleStatus(
  sch: ScheduleRow,
  t: DevTranslator = englishDevT,
): ScheduleStatus | null {
  const outcome = sch.last_outcome;
  const reason = sch.last_outcome_reason?.trim() || null;
  // What a run that worked can have left out.
  if (outcome === "scanned" && reason) {
    const note = Object.entries(RUN_NOTES).find(([, text]) => text === reason);
    return {
      kind: "not-running",
      text: note ? t(`status.${note[0]}`) : reason,
    };
  }
  if (!outcome || outcome === "scanned") return null;
  if (outcome === "failed" || outcome === "error") {
    const streak = sch.consecutive_failures ?? 0;
    const base = reason ?? t("status.didNotFinish");
    return {
      kind: "failed",
      text:
        streak > 1
          ? t("status.failedStreak", { reason: base, streak })
          : t("status.failed", { reason: base }),
    };
  }
  if (outcome === "plan_gated") {
    const cadence = frequencyLabel(sch.frequency, t) ?? t("status.thisCadence");
    return {
      kind: "not-running",
      text: t("status.notRunning", {
        reason: reason ?? t("status.planGated", { cadence }),
      }),
    };
  }
  const fallback = GATED_FALLBACK[outcome];
  if (!reason && !fallback) return null;
  return {
    kind: "not-running",
    text: t("status.notRunning", { reason: reason ?? t(fallback) }),
  };
}

// Inverse of the helpers in schedule-time-utils.ts: the row stores UTC, the
// pickers show local time. Joint for the same reason as the forward pair, a
// late-night hour can sit on a different local day than its UTC day.

export function utcHourToLocal(hourUtc: number, now: Date = new Date()) {
  return new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      hourUtc,
    ),
  ).getHours();
}

export function utcHourAndDowToLocal(
  hourUtc: number,
  dowUtc: number,
  now: Date = new Date(),
): { hourLocal: number; dowLocal: number } {
  const diff = (dowUtc - now.getUTCDay() + 7) % 7;
  const d = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() + diff,
      hourUtc,
    ),
  );
  return { hourLocal: d.getHours(), dowLocal: d.getDay() };
}

export function utcHourAndDomToLocal(
  hourUtc: number,
  domUtc: number,
  now: Date = new Date(),
): { hourLocal: number; domLocal: number } {
  const d = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), domUtc, hourUtc),
  );
  return {
    hourLocal: d.getHours(),
    domLocal: Math.min(28, Math.max(1, d.getDate())),
  };
}

/** The picker values (local time) an edit dialog opens on for a schedule. */
export interface ScheduleEditDraft {
  url: string;
  frequency: string;
  hourLocal: number;
  dayOfWeekLocal: number;
  dayOfMonthLocal: number;
  options: ScheduleScanOptions;
}

export function editDraftOf(
  sch: ScheduleRow,
  now: Date = new Date(),
): ScheduleEditDraft {
  const hourUtc = sch.preferred_hour_utc ?? now.getUTCHours();
  const dowUtc = sch.preferred_day_of_week ?? now.getUTCDay();
  const domUtc = sch.preferred_day_of_month ?? Math.min(now.getUTCDate(), 28);
  // Hour and day are converted together, as on the way out, so an unchanged
  // draft converts back to exactly the UTC values it came from.
  const weekly = utcHourAndDowToLocal(hourUtc, dowUtc, now);
  const monthly = utcHourAndDomToLocal(hourUtc, domUtc, now);
  const hourLocal =
    sch.frequency === "weekly"
      ? weekly.hourLocal
      : sch.frequency === "monthly"
        ? monthly.hourLocal
        : utcHourToLocal(hourUtc, now);
  return {
    url: sch.url,
    frequency: sch.frequency,
    hourLocal,
    dayOfWeekLocal: weekly.dowLocal,
    dayOfMonthLocal: monthly.domLocal,
    options: scanOptionsOf(sch),
  };
}

/** The UTC timing fields a cadence uses, from the local picker values. The
 *  other fields are not sent: an hourly schedule has no time of day. */
function utcTiming(draft: ScheduleEditDraft, now: Date) {
  const timing: Record<string, number> = {};
  if (draft.frequency === "hourly") return timing;
  if (draft.frequency === "weekly") {
    const c = localHourAndDowToUtc(draft.hourLocal, draft.dayOfWeekLocal, now);
    timing.preferredHourUtc = c.hourUtc;
    timing.preferredDayOfWeek = c.dowUtc;
  } else if (draft.frequency === "monthly") {
    const c = localHourAndDomToUtc(draft.hourLocal, draft.dayOfMonthLocal, now);
    timing.preferredHourUtc = c.hourUtc;
    timing.preferredDayOfMonth = c.domUtc;
  } else {
    timing.preferredHourUtc = localHourToUtc(draft.hourLocal, now);
  }
  return timing;
}

const sameScanners = (a: string[] | null, b: string[] | null) =>
  (a ?? []).join(",") === (b ?? []).join(",");

/**
 * The PATCH body for a draft: only what differs from the stored schedule, so
 * saving untouched sends nothing and a teammate's edit of the time never
 * carries the owner-only fields. Empty means there is nothing to save.
 */
export function buildSchedulePatch(
  sch: ScheduleRow,
  draft: ScheduleEditDraft,
  isOwner: boolean,
  now: Date = new Date(),
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  const url = draft.url.trim();
  if (isOwner && url !== sch.url) patch.url = url;
  if (draft.frequency !== sch.frequency) patch.frequency = draft.frequency;

  const stored: Record<string, number | undefined> = {
    preferredHourUtc: sch.preferred_hour_utc,
    preferredDayOfWeek: sch.preferred_day_of_week,
    preferredDayOfMonth: sch.preferred_day_of_month,
  };
  for (const [key, value] of Object.entries(utcTiming(draft, now))) {
    if (value !== stored[key]) patch[key] = value;
  }

  if (isOwner) {
    const before = scanOptionsOf(sch);
    const after = draft.options;
    if (after.isPublic !== before.isPublic) patch.isPublic = after.isPublic;
    if (after.mode !== before.mode) patch.mode = after.mode;
    if (!sameScanners(after.scanners, before.scanners))
      patch.scanners = after.scanners;
    if (after.portScan !== before.portScan) patch.portScan = after.portScan;
    if (after.captureScreenshot !== before.captureScreenshot)
      patch.captureScreenshot = after.captureScreenshot;
    if (after.keepLatestOnly !== before.keepLatestOnly)
      patch.keepLatestOnly = after.keepLatestOnly;
    if (after.aiReview !== before.aiReview) patch.aiReview = after.aiReview;
  }
  return patch;
}
