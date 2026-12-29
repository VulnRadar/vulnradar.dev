/**
 * Making, changing and deleting a recurring scan. The website
 * (app/api/internal/schedules) and API v4 (/schedules) both go through here,
 * so a key meets the same plan limits, ownership and target checks its owner
 * does.
 */
import { parseRowId } from "@/lib/teams/parse-id";
import pool from "@/lib/database/db";
import { sendNotificationEmail } from "@/lib/notifications/notifications";
import { scheduleCreatedEmail, scheduleDeletedEmail } from "@/lib/email/email";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";
import { getSetting } from "@/lib/config/runtime-config";
import { validateScanTarget } from "@/lib/scanner/safe-fetch";
import { parseScannerSelection } from "@/lib/scanner/scanner-selection";
import { requestsActiveProbing } from "@/lib/scanner/active-probe-catalog";
import { isUrlOwnedByUser } from "@/lib/domains/scope";
import { urlForms } from "@/lib/scanner/previous-scan";
import { getClientIp } from "@/lib/api/request-utils";
import {
  getUserPlanLimits,
  withinPlanLimit,
  planLimitMessage,
  userMeetsScheduleFrequency,
} from "@/lib/billing/plan-limits";
import {
  FREQUENCIES,
  isScheduleFrequency,
  computeNextRunAt,
  type ScheduleFrequency,
} from "@/lib/scanner/schedule-timing";
import {
  SCHEDULE_COLUMNS,
  type ScheduleRow,
} from "@/lib/scanner/list-schedules";
import {
  getTeamResourceAccess,
  getAssignableTeamIds,
} from "@/lib/auth/team-resource-access";

/** Who is asking: a signed-in session or an API key's owner. */
export interface ScheduleActor {
  userId: number;
  email: string;
}

/** Clamp a request-supplied field to its valid range, falling back to a
 *  sensible default derived from `now` when omitted or out of range —
 *  same "the current moment" default a plain `NOW() + interval` used to
 *  produce implicitly, now made explicit so it survives into next_run_at
 *  recomputation on every later run (see schedule-timing.ts). */
function clampInt(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

const SCHEDULE_MODES = ["quick", "deep"] as const;
type ScheduleMode = (typeof SCHEDULE_MODES)[number];

interface ScanSettingsPatch {
  isPublic?: boolean;
  mode?: ScheduleMode;
  scanners?: string[] | null;
  portScan?: boolean;
  captureScreenshot?: boolean;
  keepLatestOnly?: boolean;
  aiReview?: boolean;
}

/** What the website can put into words of its own, in the reader's language. */
export type ScheduleRefusal = "url" | "unverified" | "plan";

export interface ScheduleFailure {
  ok: false;
  status: number;
  error: string;
  reason?: ScheduleRefusal;
}

export type ScheduleResult =
  | {
      ok: true;
      status: 200 | 201;
      row: ScheduleRow;
      /** The site already had a running schedule, and this is that one. */
      existing?: true;
    }
  | ScheduleFailure;

const bad = (error: string, status = 400): ScheduleFailure => ({
  ok: false,
  status,
  error,
});

const refusedFor = (
  reason: ScheduleRefusal,
  error: string,
): ScheduleFailure => ({ ...bad(error), reason });

/** "example.com" is how people write a site, so it means https://example.com. */
const withScheme = (url: string): string => {
  const typed = url.trim();
  // Not an address. The length check refuses it.
  if (typed.length > 4096) return typed;
  return /^[^\s/:?#@]+\.[^\s/:?#@]+(?:[/:?#]|$)/.test(typed)
    ? `https://${typed}`
    : typed;
};

/** The scan options a schedule carries, shared by POST and PATCH so the two
 *  cannot accept different things. Only the keys the body actually holds come
 *  back, which is what lets PATCH leave the rest alone. */
function parseScanSettings(
  data: Record<string, unknown>,
): { ok: true; settings: ScanSettingsPatch } | ScheduleFailure {
  const settings: ScanSettingsPatch = {};
  if (data.isPublic !== undefined) {
    if (typeof data.isPublic !== "boolean")
      return bad("isPublic must be a boolean");
    settings.isPublic = data.isPublic;
  }
  if (data.mode !== undefined) {
    if (!SCHEDULE_MODES.includes(data.mode as ScheduleMode))
      return bad("mode must be quick or deep");
    settings.mode = data.mode as ScheduleMode;
  }
  if (data.scanners !== undefined) {
    const selection = parseScannerSelection(data.scanners);
    if (!selection.ok) return bad(selection.error);
    settings.scanners = selection.scanners;
  }
  for (const key of [
    "portScan",
    "captureScreenshot",
    "keepLatestOnly",
    "aiReview",
  ] as const) {
    if (data[key] === undefined) continue;
    if (typeof data[key] !== "boolean") return bad(`${key} must be a boolean`);
    settings[key] = data[key] as boolean;
  }
  return { ok: true, settings };
}

/** A port sweep and the active probes make this server the source of
 *  intrusive traffic, so a schedule gets the same verified-domain gate a
 *  manual scan does (app/api/v3/scan/route.ts). Returns the refusal, or null. */
async function intrusiveScanRefusal(
  userId: number,
  url: string,
  portScan: boolean,
  scanners: string[] | null,
): Promise<ScheduleFailure | null> {
  if (!portScan && !requestsActiveProbing(scanners)) return null;
  if (await isUrlOwnedByUser(url, userId)) return null;
  return refusedFor(
    "unverified",
    "Port scans and active probes only run against a domain you have verified.",
  );
}

/** The length, syntax and SSRF checks on a schedule's URL, in the order POST
 *  always ran them. Returns the refusal, or null when the URL may be stored. */
async function scheduleUrlRefusal(
  url: string,
): Promise<ScheduleFailure | null> {
  // api: cap URL length on scheduled scans to prevent DoS / log abuse.
  // Shares the single MAX_URL_LENGTH setting every other scan-submission
  // route (scan, crawl, discover) already resolves live, so an admin edit
  // applies here too instead of this route quietly keeping its own copy.
  const maxScheduleUrlLength = await getSetting("MAX_URL_LENGTH");
  if (url.length > maxScheduleUrlLength) {
    return refusedFor(
      "url",
      `URL exceeds maximum length of ${maxScheduleUrlLength}`,
    );
  }
  try {
    new URL(url);
  } catch {
    return refusedFor("url", "Invalid URL");
  }
  // ssrf: validate the URL is a public HTTP(S) target before storing
  // it. The scheduled scan worker will fetch this URL — we must not
  // allow private/loopback/link-local/metadata targets.
  const targetCheck = await validateScanTarget(url);
  if (!targetCheck.safe)
    return refusedFor("url", targetCheck.reason || "URL blocked");
  return null;
}

/**
 * Every stored spelling of the site `url` names, over both schemes. One site
 * is one schedule: watching http://example.com after https://example.com is
 * the same request twice, and a second schedule would scan and mail it twice.
 */
function sameSiteForms(url: string): string[] {
  const other = url.replace(/^(https?):/i, (_m, scheme: string) =>
    scheme.toLowerCase() === "https" ? "http:" : "https:",
  );
  return [...new Set([url, ...urlForms(url), ...urlForms(other)])];
}

/** The one-click watch: a weekly quick scan nobody else can see. */
const WATCH_SETTINGS: ScanSettingsPatch = {
  isPublic: false,
  mode: "quick",
  scanners: null,
  portScan: false,
  captureScreenshot: false,
  keepLatestOnly: false,
  aiReview: false,
};

/** A deep schedule crawls, and a plan whose crawl page cap is 0 has no crawl
 *  to give. Any other cap is applied by the run itself. */
async function deepRefusal(
  userId: number,
  mode: string,
): Promise<ScheduleFailure | null> {
  if (mode !== "deep") return null;
  const limits = await getUserPlanLimits(userId);
  if (limits && limits.crawlPages === 0) {
    return refusedFor("plan", "Your plan does not include deep scans.");
  }
  return null;
}

/** 200 rather than 201, and no "schedule created" mail: nothing was made. */
async function existingSchedule(id: number): Promise<ScheduleResult> {
  const { rows } = await pool.query<ScheduleRow>(
    `SELECT ${SCHEDULE_COLUMNS} FROM scheduled_scans WHERE id = $1`,
    [id],
  );
  return { ok: true, status: 200, row: rows[0], existing: true };
}

export async function createSchedule(
  actor: ScheduleActor,
  data: Record<string, unknown>,
  request: Request,
): Promise<ScheduleResult> {
  if (!(await getSetting("FEATURE_SCHEDULED_SCANS"))) {
    return bad("Scheduled scans are disabled on this deployment.", 403);
  }

  const { url: rawUrl, watch } = data;
  if (!rawUrl || typeof rawUrl !== "string") {
    return refusedFor("url", "URL is required");
  }
  const url = withScheme(rawUrl);
  if (watch !== undefined && typeof watch !== "boolean") {
    return bad("watch must be a boolean");
  }
  // The watch shorthand fixes every option whatever else the body says, so one
  // click can never publish a result or start a port sweep. Leaving the
  // preferred times out makes them today's hour and weekday.
  const {
    frequency,
    preferredHourUtc,
    preferredDayOfWeek,
    preferredDayOfMonth,
  }: Record<string, unknown> = watch ? { frequency: "weekly" } : data;

  const urlRefusal = await scheduleUrlRefusal(url);
  if (urlRefusal) return urlRefusal;

  const scanSettings = watch
    ? { ok: true as const, settings: WATCH_SETTINGS }
    : parseScanSettings(data);
  if (!scanSettings.ok) return scanSettings;
  // is_public stays NULL when the caller says nothing: the worker reads NULL as
  // private, so a schedule nobody chose a visibility for never publishes.
  const {
    isPublic = null,
    mode = "quick",
    scanners = null,
    portScan = false,
    captureScreenshot = false,
    keepLatestOnly = false,
    aiReview = false,
  } = scanSettings.settings;
  const refusal =
    (await intrusiveScanRefusal(actor.userId, url, portScan, scanners)) ??
    (await deepRefusal(actor.userId, mode));
  if (refusal) return refusal;

  const freq: ScheduleFrequency = isScheduleFrequency(frequency)
    ? frequency
    : "weekly";
  const freqDef = FREQUENCIES[freq];

  const now = new Date();
  const hourUtc = clampInt(preferredHourUtc, 0, 23, now.getUTCHours());
  const dayOfWeekUtc = clampInt(preferredDayOfWeek, 0, 6, now.getUTCDay());
  const dayOfMonthUtc = clampInt(
    preferredDayOfMonth,
    1,
    28,
    Math.min(now.getUTCDate(), 28),
  );

  // The same owner already watching this site gets that schedule back rather
  // than a second one. Checked before the plan cap, so a repeat at the cap
  // answers with the schedule it already has instead of an upgrade message.
  const siteForms = sameSiteForms(url);
  const countRes = await pool.query<{
    count: number;
    existing_id: number | null;
  }>(
    `SELECT COUNT(*)::int AS count,
            (SELECT id FROM scheduled_scans
              WHERE user_id = $1 AND active AND url = ANY($2::text[])
              ORDER BY created_at LIMIT 1) AS existing_id
       FROM scheduled_scans WHERE user_id = $1`,
    [actor.userId, siteForms],
  );
  if (countRes.rows[0].existing_id) {
    return existingSchedule(countRes.rows[0].existing_id);
  }
  const planLimits = await getUserPlanLimits(actor.userId);
  if (
    planLimits &&
    !withinPlanLimit(countRes.rows[0].count, planLimits.scheduledScans)
  ) {
    return refusedFor(
      "plan",
      planLimitMessage("Scheduled scans", planLimits.scheduledScans),
    );
  }

  // How often a schedule may run is a plan limit too (weekly on Free up to
  // hourly on Business). Checked here (create time) and again by the worker
  // at run time, since a plan can be downgraded after a schedule exists.
  if (!(await userMeetsScheduleFrequency(actor.userId, freqDef.hours))) {
    return refusedFor(
      "plan",
      `${freqDef.label} scans require a higher plan. Upgrade to unlock this frequency.`,
    );
  }

  // Insert first so the DB-assigned id exists (jitter is derived from the
  // schedule's own id, see computeNextRunAt), then compute the real
  // next_run_at and apply it in a second write. next_run_at starts at NOW()
  // as a placeholder so the row is never left with a NULL value between the
  // two statements.
  //
  // The plan cap is re-checked INSIDE the INSERT, not just by the count
  // above. The count-then-insert on its own is check-then-act: two requests
  // that both read the same count before either inserts both pass the gate
  // and the account ends up over its plan's scheduledScans cap. The guarded
  // form is the same shape lib/rate-limiting/daily-limits.ts uses to close
  // this race for the scan counter. `null` for the limit means unlimited
  // (billing off, or the plan's own -1), and the WHERE then always holds.
  const scheduleCap =
    planLimits && planLimits.scheduledScans !== -1
      ? planLimits.scheduledScans
      : null;
  //
  // The duplicate check is repeated in the same statement for the same reason:
  // two clicks on Watch that both passed the check above would otherwise both
  // insert. One that loses to a committed twin gets the twin's id back.
  //
  // Neither guard holds on its own under READ COMMITTED: a racing twin that has
  // inserted but not committed is invisible to this statement's snapshot. The
  // per-owner advisory lock makes the twin commit first, and the INSERT, run
  // after the lock is granted, takes a fresh snapshot that sees it.
  const client = await pool.connect();
  let insertRes: { rows: { id: number; existing?: boolean }[] };
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      `schedule-create:${actor.userId}`,
    ]);
    insertRes = await client.query<{ id: number; existing?: boolean }>(
      `WITH dup AS (
       SELECT id FROM scheduled_scans
        WHERE user_id = $1 AND active AND url = ANY($13::text[])
        ORDER BY created_at LIMIT 1
     ), ins AS (
       INSERT INTO scheduled_scans
         (user_id, url, frequency, preferred_hour_utc, preferred_day_of_week, preferred_day_of_month, next_run_at,
          is_public, mode, scanners, port_scan, capture_screenshot, watch, keep_latest_only, ai_review)
       SELECT $1, $2, $3, $4, $5, $6, NOW(), $8, $9, $10::jsonb, $11, $12, $14, $15, $16
       WHERE NOT EXISTS (SELECT 1 FROM dup)
         AND ($7::int IS NULL
              OR (SELECT COUNT(*) FROM scheduled_scans WHERE user_id = $1) < $7::int)
       RETURNING id
     )
     SELECT id, false AS existing FROM ins
     UNION ALL SELECT id, true AS existing FROM dup`,
      [
        actor.userId,
        url,
        freq,
        hourUtc,
        dayOfWeekUtc,
        dayOfMonthUtc,
        scheduleCap,
        isPublic,
        mode,
        scanners === null ? null : JSON.stringify(scanners),
        portScan,
        captureScreenshot,
        siteForms,
        watch === true,
        keepLatestOnly,
        aiReview,
      ],
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  if (insertRes.rows[0]?.existing) {
    return existingSchedule(insertRes.rows[0].id);
  }
  if (insertRes.rows.length === 0) {
    // The guard refused: another request took the last slot between the
    // count above and this statement.
    return refusedFor(
      "plan",
      planLimitMessage("Scheduled scans", planLimits?.scheduledScans ?? 0),
    );
  }
  const scheduleId = insertRes.rows[0].id;

  const nextRunAt = computeNextRunAt(
    scheduleId,
    {
      frequency: freq,
      preferredHourUtc: hourUtc,
      preferredDayOfWeek: dayOfWeekUtc,
      preferredDayOfMonth: dayOfMonthUtc,
    },
    now,
  );

  const updateRes = await pool.query<ScheduleRow>(
    `UPDATE scheduled_scans SET next_run_at = $1 WHERE id = $2
     RETURNING ${SCHEDULE_COLUMNS}`,
    [nextRunAt.toISOString(), scheduleId],
  );

  // Send notification email
  // audit-log: trusted client IP only.
  const ip = (await getClientIp()) || "Unknown";
  const userAgent = request.headers.get("user-agent") || "Unknown";
  const emailContent = await scheduleCreatedEmail(
    await resolveRecipientLocale({ userId: actor.userId }),
    url,
    freq,
    {
      ipAddress: ip,
      userAgent,
    },
  );

  sendNotificationEmail({
    userId: actor.userId,
    userEmail: actor.email,
    type: "schedules",
    emailContent,
  }).catch((err) =>
    console.error("Failed to send schedule created notification:", err),
  );

  return { ok: true, status: 201, row: updateRes.rows[0] };
}

/** Pause/resume a schedule, and/or assign or clear the team it's shared
 *  with. `active` alone is scoped to whatever the caller's access level
 *  grants (owner, or a team co-member with a manage_scans-granting role --
 *  see lib/auth/team-resource-access.ts); reassigning `teamId` itself is
 *  narrower, restricted to the schedule's actual owner, since handing a
 *  resource to a different team is more sensitive than toggling it. The
 *  worker (scheduled-scans-worker.ts) flips `active` to false itself when a
 *  target starts failing validateScanTarget -- until now the only way for
 *  the owner to recover from that was delete + recreate. */
export async function updateSchedule(
  actor: ScheduleActor,
  data: Record<string, unknown>,
): Promise<ScheduleResult> {
  const {
    id: rawId,
    active,
    teamId: rawTeamId,
    frequency: rawFrequency,
    url: rawUrl,
  } = data;

  if (rawId === undefined || rawId === null) {
    return bad("id is required");
  }
  const id = parseRowId(rawId);
  if (id === null) {
    return bad("Invalid schedule id.");
  }
  const hasActive = active !== undefined;
  const hasTeamId = rawTeamId !== undefined;
  const timing: Partial<
    Record<
      "preferredHourUtc" | "preferredDayOfWeek" | "preferredDayOfMonth",
      number
    >
  > = {};
  for (const [key, min, max] of [
    ["preferredHourUtc", 0, 23],
    ["preferredDayOfWeek", 0, 6],
    ["preferredDayOfMonth", 1, 28],
  ] as const) {
    if (data[key] === undefined) continue;
    const n = data[key];
    if (typeof n !== "number" || !Number.isInteger(n) || n < min || n > max) {
      return bad(`${key} must be a whole number from ${min} to ${max}`);
    }
    timing[key] = n;
  }
  if (rawFrequency !== undefined && !isScheduleFrequency(rawFrequency)) {
    return bad(
      `frequency must be one of ${Object.keys(FREQUENCIES).join(", ")}`,
    );
  }
  if (rawUrl !== undefined && (typeof rawUrl !== "string" || rawUrl === "")) {
    return bad("url must be a non-empty string");
  }
  const scanSettings = parseScanSettings(data);
  if (!scanSettings.ok) return scanSettings;
  const settings = scanSettings.settings;
  const changesTiming =
    rawFrequency !== undefined || Object.keys(timing).length > 0;
  const changesScan = rawUrl !== undefined || Object.keys(settings).length > 0;
  if (!hasActive && !hasTeamId && !changesTiming && !changesScan) {
    return bad("Nothing to update");
  }
  if (hasActive && typeof active !== "boolean") {
    return bad("active must be a boolean");
  }
  if (hasTeamId && rawTeamId !== null && typeof rawTeamId !== "number") {
    return bad("teamId must be a number or null");
  }
  const teamId = rawTeamId === null ? null : parseRowId(rawTeamId);
  if (hasTeamId && rawTeamId !== null && teamId === null) {
    return bad("Invalid team id.");
  }

  const currentRes = await pool.query<{
    user_id: number;
    team_id: number | null;
    active: boolean;
    url: string;
    frequency: string;
    preferred_hour_utc: number;
    preferred_day_of_week: number;
    preferred_day_of_month: number;
    scanners: string[] | null;
    port_scan: boolean;
  }>(
    `SELECT user_id, team_id, active, url, frequency, preferred_hour_utc,
            preferred_day_of_week, preferred_day_of_month, scanners, port_scan
       FROM scheduled_scans WHERE id = $1`,
    [id],
  );
  const schedule = currentRes.rows[0];
  if (!schedule) {
    return bad("Schedule not found", 404);
  }

  const access = await getTeamResourceAccess(
    actor.userId,
    schedule.user_id,
    schedule.team_id,
  );
  // Not found for a caller with zero relationship to this schedule (not
  // the owner, not a co-member of its team, if any) -- same anti-
  // enumeration reasoning as every other per-resource route in this
  // codebase: a stranger must not learn this id exists at all.
  if (!access.canRead) {
    return bad("Schedule not found", 404);
  }
  if (!access.canWrite) {
    return bad("You don't have permission to update this schedule.", 403);
  }

  if (hasTeamId) {
    if (actor.userId !== schedule.user_id) {
      return bad("Only the schedule's owner can change its team.", 403);
    }
    if (teamId !== null) {
      const assignable = await getAssignableTeamIds(actor.userId);
      if (!assignable.includes(teamId)) {
        return bad("You cannot assign this schedule to that team.");
      }
    }
  }

  // What the schedule scans is the owner's call, like its team: the runs are
  // billed to the owner's plan and allowance, and a teammate who may pause it
  // must not be able to repoint it or publish what it finds.
  if (changesScan && actor.userId !== schedule.user_id) {
    return bad("Only the schedule's owner can change what it scans.", 403);
  }

  const newUrl = typeof rawUrl === "string" ? withScheme(rawUrl) : undefined;
  const newFrequency = isScheduleFrequency(rawFrequency)
    ? rawFrequency
    : undefined;
  const frequencyChanged =
    newFrequency !== undefined && newFrequency !== schedule.frequency;
  const urlChanged = newUrl !== undefined && newUrl !== schedule.url;
  // The plan that matters is the owner's, since that is whose plan the worker
  // checks at run time. Only a frequency that is actually changing is gated: a
  // downgraded owner can still adjust the time of a schedule they already hold.
  if (
    frequencyChanged &&
    !(await userMeetsScheduleFrequency(
      schedule.user_id,
      FREQUENCIES[newFrequency].hours,
    ))
  ) {
    return refusedFor(
      "plan",
      `${FREQUENCIES[newFrequency].label} scans require a higher plan. Upgrade to unlock this frequency.`,
    );
  }
  if (urlChanged) {
    const urlRefusal = await scheduleUrlRefusal(newUrl);
    if (urlRefusal) return urlRefusal;
  }
  if (settings.mode !== undefined) {
    const refusal = await deepRefusal(schedule.user_id, settings.mode);
    if (refusal) return refusal;
  }
  const effectivePortScan = settings.portScan ?? schedule.port_scan;
  const effectiveScanners =
    settings.scanners !== undefined ? settings.scanners : schedule.scanners;
  if (
    urlChanged ||
    settings.portScan !== undefined ||
    settings.scanners !== undefined
  ) {
    const refusal = await intrusiveScanRefusal(
      schedule.user_id,
      newUrl ?? schedule.url,
      effectivePortScan,
      effectiveScanners,
    );
    if (refusal) return refusal;
  }

  const setClauses: string[] = [];
  const values: unknown[] = [];
  const set = (column: string, value: unknown, cast = "") => {
    values.push(value);
    setClauses.push(`${column} = $${values.length}${cast}`);
  };
  if (hasActive) set("active", active);
  if (urlChanged) set("url", newUrl);
  if (frequencyChanged) set("frequency", newFrequency);
  if (timing.preferredHourUtc !== undefined)
    set("preferred_hour_utc", timing.preferredHourUtc);
  if (timing.preferredDayOfWeek !== undefined)
    set("preferred_day_of_week", timing.preferredDayOfWeek);
  if (timing.preferredDayOfMonth !== undefined)
    set("preferred_day_of_month", timing.preferredDayOfMonth);
  if (settings.isPublic !== undefined) set("is_public", settings.isPublic);
  if (settings.mode !== undefined) set("mode", settings.mode);
  if (settings.scanners !== undefined)
    set(
      "scanners",
      settings.scanners === null ? null : JSON.stringify(settings.scanners),
      "::jsonb",
    );
  if (settings.portScan !== undefined) set("port_scan", settings.portScan);
  if (settings.captureScreenshot !== undefined)
    set("capture_screenshot", settings.captureScreenshot);
  if (settings.keepLatestOnly !== undefined)
    set("keep_latest_only", settings.keepLatestOnly);
  if (settings.aiReview !== undefined) set("ai_review", settings.aiReview);
  // A different site or cadence makes the last outcome and failure streak a
  // statement about something the schedule no longer is: the status line would
  // keep saying "Hourly needs Elite" after the owner switched to daily.
  if (urlChanged || frequencyChanged) {
    setClauses.push(
      "last_outcome = NULL",
      "last_outcome_reason = NULL",
      "skipped_streak = 0",
    );
  }
  if (urlChanged) setClauses.push("consecutive_failures = 0");

  // Resuming recomputes when the next run is due.
  //
  // next_run_at keeps whatever value it had when the schedule was paused, and
  // pausing does not stop time. A weekly scan paused for a month came back
  // with a due date four weeks in the past, so the worker picked it up on its
  // next two-minute tick: resuming a schedule scanned the site immediately and
  // spent a scan from the daily allowance, rather than waiting for the next
  // occurrence of the cadence the owner chose.
  //
  // Only on the false -> true edge. Recomputing whenever active:true is sent
  // would let a caller postpone a due schedule indefinitely by re-enabling an
  // already-enabled one.
  //
  // Editing the cadence or the time of day recomputes it the same way, from
  // the merged values, so the schedule runs at the time it now says.
  const mergedPrefs = {
    frequency: newFrequency ?? (schedule.frequency as ScheduleFrequency),
    preferredHourUtc: timing.preferredHourUtc ?? schedule.preferred_hour_utc,
    preferredDayOfWeek:
      timing.preferredDayOfWeek ?? schedule.preferred_day_of_week,
    preferredDayOfMonth:
      timing.preferredDayOfMonth ?? schedule.preferred_day_of_month,
  };
  // Only a real change, for the same reason as the resume edge: saving the
  // form untouched must not push a due schedule back.
  const timingChanged =
    frequencyChanged ||
    mergedPrefs.preferredHourUtc !== schedule.preferred_hour_utc ||
    mergedPrefs.preferredDayOfWeek !== schedule.preferred_day_of_week ||
    mergedPrefs.preferredDayOfMonth !== schedule.preferred_day_of_month;
  if (
    (hasActive && active === true && schedule.active === false) ||
    timingChanged
  ) {
    set("next_run_at", computeNextRunAt(id, mergedPrefs).toISOString());
  }
  if (hasTeamId) set("team_id", teamId);
  if (setClauses.length === 0) {
    // The form saved with nothing different from what is stored.
    const unchanged = await pool.query<ScheduleRow>(
      `SELECT ${SCHEDULE_COLUMNS} FROM scheduled_scans WHERE id = $1`,
      [id],
    );
    return { ok: true, status: 200, row: unchanged.rows[0] };
  }
  values.push(id);

  const result = await pool.query<ScheduleRow>(
    `UPDATE scheduled_scans SET ${setClauses.join(", ")} WHERE id = $${values.length}
     RETURNING ${SCHEDULE_COLUMNS}`,
    values,
  );

  return { ok: true, status: 200, row: result.rows[0] };
}

/**
 * Make a schedule due now. Its owner's alone, since the run spends the owner's
 * allowance. The worker runs it like any other occurrence, then works out the
 * next one from the cadence, so the usual run still comes.
 */
export async function runScheduleNow(
  userId: number,
  rawId: unknown,
): Promise<{ ok: true } | ScheduleFailure> {
  const id = parseRowId(rawId);
  if (id === null) return bad("Invalid schedule id.");
  const { rows } = await pool.query<{ active: boolean }>(
    `UPDATE scheduled_scans
        SET next_run_at = CASE WHEN active THEN NOW() ELSE next_run_at END
      WHERE id = $1 AND user_id = $2
      RETURNING active`,
    [id, userId],
  );
  if (!rows[0]) return bad("Schedule not found", 404);
  if (!rows[0].active) return bad("Resume this schedule first.", 409);
  return { ok: true };
}

/** `found` is false when there is no such schedule the caller may see. */
export async function deleteSchedule(
  actor: ScheduleActor,
  rawId: unknown,
  request: Request,
): Promise<{ ok: true; found: boolean } | ScheduleFailure> {
  if (rawId === undefined || rawId === null) {
    return bad("id is required");
  }
  const id = parseRowId(rawId);
  if (id === null) {
    return bad("Invalid schedule id.");
  }

  // Get schedule details before deleting for the email, and for the
  // team-access check below.
  const scheduleResult = await pool.query<{
    url: string;
    user_id: number;
    team_id: number | null;
  }>("SELECT url, user_id, team_id FROM scheduled_scans WHERE id = $1", [id]);
  const schedule = scheduleResult.rows[0];

  if (schedule) {
    const access = await getTeamResourceAccess(
      actor.userId,
      schedule.user_id,
      schedule.team_id,
    );
    // No read access at all (not the owner, not a co-member of its team):
    // treat exactly like "doesn't exist" below, a stranger must not learn
    // this id belongs to someone else.
    if (!access.canRead) {
      return { ok: true, found: false };
    }
    if (!access.canWrite) {
      return bad("You don't have permission to delete this schedule.", 403);
    }
  }

  await pool.query("DELETE FROM scheduled_scans WHERE id = $1", [id]);

  // Send notification email if schedule was found
  if (schedule) {
    // audit-log: trusted client IP only.
    const ip = (await getClientIp()) || "Unknown";
    const userAgent = request.headers.get("user-agent") || "Unknown";
    const emailContent = await scheduleDeletedEmail(
      await resolveRecipientLocale({ userId: actor.userId }),
      scheduleResult.rows[0].url,
      {
        ipAddress: ip,
        userAgent,
      },
    );

    sendNotificationEmail({
      userId: actor.userId,
      userEmail: actor.email,
      type: "schedules",
      emailContent,
    }).catch((err) =>
      console.error("Failed to send schedule deleted notification:", err),
    );
  }

  return { ok: true, found: schedule !== undefined };
}
