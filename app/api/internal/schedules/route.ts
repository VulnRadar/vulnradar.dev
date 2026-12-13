import { NextRequest, NextResponse } from "next/server";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import { parseRowId } from "@/lib/teams/parse-id";
import { getSession } from "@/lib/auth";
import pool from "@/lib/database/db";
import { sendNotificationEmail } from "@/lib/notifications/notifications";
import { scheduleCreatedEmail, scheduleDeletedEmail } from "@/lib/email/email";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";
import { ERROR_MESSAGES } from "@/lib/config/constants";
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
  getTeamResourceAccess,
  getAssignableTeamIds,
} from "@/lib/auth/team-resource-access";

// user_id is in here because GET mixes the caller's own schedules with any
// their teams share, and PATCH refuses a team change from anyone but the
// owner. A client that cannot tell whose row it is holding has to either hide
// the team control from the owner or offer everyone one that answers 403.
const SCHEDULE_COLUMNS =
  "id, url, frequency, active, last_run_at, next_run_at, created_at, user_id, team_id, " +
  "preferred_hour_utc, preferred_day_of_week, preferred_day_of_month, " +
  "last_outcome, last_outcome_reason, consecutive_failures, is_public, " +
  "mode, scanners, port_scan, capture_screenshot";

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
}

const bad = (error: string) => NextResponse.json({ error }, { status: 400 });

/** The scan options a schedule carries, shared by POST and PATCH so the two
 *  cannot accept different things. Only the keys the body actually holds come
 *  back, which is what lets PATCH leave the rest alone. */
function parseScanSettings(
  data: Record<string, unknown>,
):
  | { ok: true; settings: ScanSettingsPatch }
  | { ok: false; response: NextResponse } {
  const settings: ScanSettingsPatch = {};
  if (data.isPublic !== undefined) {
    if (typeof data.isPublic !== "boolean")
      return { ok: false, response: bad("isPublic must be a boolean") };
    settings.isPublic = data.isPublic;
  }
  if (data.mode !== undefined) {
    if (!SCHEDULE_MODES.includes(data.mode as ScheduleMode))
      return { ok: false, response: bad("mode must be quick or deep") };
    settings.mode = data.mode as ScheduleMode;
  }
  if (data.scanners !== undefined) {
    const selection = parseScannerSelection(data.scanners);
    if (!selection.ok) return { ok: false, response: bad(selection.error) };
    settings.scanners = selection.scanners;
  }
  for (const key of ["portScan", "captureScreenshot"] as const) {
    if (data[key] === undefined) continue;
    if (typeof data[key] !== "boolean")
      return { ok: false, response: bad(`${key} must be a boolean`) };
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
): Promise<NextResponse | null> {
  if (!portScan && !requestsActiveProbing(scanners)) return null;
  if (await isUrlOwnedByUser(url, userId)) return null;
  return bad(
    "Port scans and active probes only run against a domain you have verified.",
  );
}

/** The length, syntax and SSRF checks on a schedule's URL, in the order POST
 *  always ran them. Returns the refusal, or null when the URL may be stored. */
async function scheduleUrlRefusal(url: string): Promise<NextResponse | null> {
  // api: cap URL length on scheduled scans to prevent DoS / log abuse.
  // Shares the single MAX_URL_LENGTH setting every other scan-submission
  // route (scan, crawl, discover) already resolves live, so an admin edit
  // applies here too instead of this route quietly keeping its own copy.
  const maxScheduleUrlLength = await getSetting("MAX_URL_LENGTH");
  if (url.length > maxScheduleUrlLength) {
    return bad(`URL exceeds maximum length of ${maxScheduleUrlLength}`);
  }
  try {
    new URL(url);
  } catch {
    return bad("Invalid URL");
  }
  // ssrf: validate the URL is a public HTTP(S) target before storing
  // it. The scheduled scan worker will fetch this URL — we must not
  // allow private/loopback/link-local/metadata targets.
  const targetCheck = await validateScanTarget(url);
  if (!targetCheck.safe) return bad(targetCheck.reason || "URL blocked");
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
};

/** A deep schedule crawls, and a plan whose crawl page cap is 0 has no crawl
 *  to give. Any other cap is applied by the run itself. */
async function deepRefusal(
  userId: number,
  mode: string,
): Promise<NextResponse | null> {
  if (mode !== "deep") return null;
  const limits = await getUserPlanLimits(userId);
  if (limits && limits.crawlPages === 0) {
    return bad("Your plan does not include deep scans.");
  }
  return null;
}

/** 200 rather than 201, and no "schedule created" mail: nothing was made. */
async function existingSchedule(id: number): Promise<NextResponse> {
  const { rows } = await pool.query(
    `SELECT ${SCHEDULE_COLUMNS} FROM scheduled_scans WHERE id = $1`,
    [id],
  );
  return NextResponse.json({ schedule: rows[0], existing: true });
}

export const GET = withErrorHandling(async () => {
  const session = await getSession();
  if (!session)
    return NextResponse.json(
      { error: ERROR_MESSAGES.UNAUTHORIZED },
      { status: 401 },
    );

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
    [session.userId],
  );
  // Named-key envelope, matching every other collection endpoint
  // ({ shares }, { teams }, { tickets }, ...). This used to return the bare
  // array, which is the one shape that can never gain a sibling field: no
  // total, no truncation flag, no pagination, without breaking every caller.
  // app/profile/page.tsx already reads either shape.
  return NextResponse.json({ schedules: result.rows });
});

export const POST = withErrorHandling(async (request: NextRequest) => {
  const session = await getSession();
  if (!session)
    return NextResponse.json(
      { error: ERROR_MESSAGES.UNAUTHORIZED },
      { status: 401 },
    );

  if (!(await getSetting("FEATURE_SCHEDULED_SCANS"))) {
    return NextResponse.json(
      { error: "Scheduled scans are disabled on this deployment." },
      { status: 403 },
    );
  }

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const { url, watch } = parsed.data;
  if (!url || typeof url !== "string") {
    return NextResponse.json({ error: "URL is required" }, { status: 400 });
  }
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
  }: Record<string, unknown> = watch ? { frequency: "weekly" } : parsed.data;

  const urlRefusal = await scheduleUrlRefusal(url);
  if (urlRefusal) return urlRefusal;

  const scanSettings = watch
    ? { ok: true as const, settings: WATCH_SETTINGS }
    : parseScanSettings(parsed.data);
  if (!scanSettings.ok) return scanSettings.response;
  // is_public stays NULL when the caller says nothing: the worker reads NULL as
  // private, so a schedule nobody chose a visibility for never publishes.
  const {
    isPublic = null,
    mode = "quick",
    scanners = null,
    portScan = false,
    captureScreenshot = false,
  } = scanSettings.settings;
  const refusal =
    (await intrusiveScanRefusal(session.userId, url, portScan, scanners)) ??
    (await deepRefusal(session.userId, mode));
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
    [session.userId, siteForms],
  );
  if (countRes.rows[0].existing_id) {
    return existingSchedule(countRes.rows[0].existing_id);
  }
  const planLimits = await getUserPlanLimits(session.userId);
  if (
    planLimits &&
    !withinPlanLimit(countRes.rows[0].count, planLimits.scheduledScans)
  ) {
    return NextResponse.json(
      { error: planLimitMessage("Scheduled scans", planLimits.scheduledScans) },
      { status: 400 },
    );
  }

  // Sub-day cadences (hourly, 6hourly) are additionally gated by plan tier
  // -- see FREQUENCIES' minPlan in schedule-timing.ts. Checked here (create
  // time) and again by the worker at run time, since a plan can be
  // downgraded after a schedule already exists.
  if (!(await userMeetsScheduleFrequency(session.userId, freqDef.minPlan))) {
    return NextResponse.json(
      {
        error: `${freqDef.label} scans require a higher plan. Upgrade to unlock this frequency.`,
      },
      { status: 400 },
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
      `schedule-create:${session.userId}`,
    ]);
    insertRes = await client.query<{ id: number; existing?: boolean }>(
      `WITH dup AS (
       SELECT id FROM scheduled_scans
        WHERE user_id = $1 AND active AND url = ANY($13::text[])
        ORDER BY created_at LIMIT 1
     ), ins AS (
       INSERT INTO scheduled_scans
         (user_id, url, frequency, preferred_hour_utc, preferred_day_of_week, preferred_day_of_month, next_run_at,
          is_public, mode, scanners, port_scan, capture_screenshot, watch)
       SELECT $1, $2, $3, $4, $5, $6, NOW(), $8, $9, $10::jsonb, $11, $12, $14
       WHERE NOT EXISTS (SELECT 1 FROM dup)
         AND ($7::int IS NULL
              OR (SELECT COUNT(*) FROM scheduled_scans WHERE user_id = $1) < $7::int)
       RETURNING id
     )
     SELECT id, false AS existing FROM ins
     UNION ALL SELECT id, true AS existing FROM dup`,
      [
        session.userId,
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
    return NextResponse.json(
      {
        error: planLimitMessage(
          "Scheduled scans",
          planLimits?.scheduledScans ?? 0,
        ),
      },
      { status: 400 },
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

  const updateRes = await pool.query(
    `UPDATE scheduled_scans SET next_run_at = $1 WHERE id = $2
     RETURNING ${SCHEDULE_COLUMNS}`,
    [nextRunAt.toISOString(), scheduleId],
  );

  // Send notification email
  // audit-log: trusted client IP only.
  const ip = (await getClientIp()) || "Unknown";
  const userAgent = request.headers.get("user-agent") || "Unknown";
  const emailContent = await scheduleCreatedEmail(
    await resolveRecipientLocale({ userId: session.userId }),
    url,
    freq,
    {
      ipAddress: ip,
      userAgent,
    },
  );

  sendNotificationEmail({
    userId: session.userId,
    userEmail: session.email,
    type: "schedules",
    emailContent,
  }).catch((err) =>
    console.error("Failed to send schedule created notification:", err),
  );

  return NextResponse.json(updateRes.rows[0], { status: 201 });
});

/** Pause/resume a schedule, and/or assign or clear the team it's shared
 *  with. `active` alone is scoped to whatever the caller's access level
 *  grants (owner, or a team co-member with a manage_scans-granting role --
 *  see lib/auth/team-resource-access.ts); reassigning `teamId` itself is
 *  narrower, restricted to the schedule's actual owner, since handing a
 *  resource to a different team is more sensitive than toggling it. The
 *  worker (scheduled-scans-worker.ts) flips `active` to false itself when a
 *  target starts failing validateScanTarget -- until now the only way for
 *  the owner to recover from that was delete + recreate. */
export const PATCH = withErrorHandling(async (request: NextRequest) => {
  const session = await getSession();
  if (!session)
    return NextResponse.json(
      { error: ERROR_MESSAGES.UNAUTHORIZED },
      { status: 401 },
    );

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const {
    id: rawId,
    active,
    teamId: rawTeamId,
    frequency: rawFrequency,
    url: rawUrl,
  } = parsed.data;

  if (rawId === undefined || rawId === null) {
    return NextResponse.json({ error: "id is required" }, { status: 400 });
  }
  const id = parseRowId(rawId);
  if (id === null) {
    return NextResponse.json(
      { error: "Invalid schedule id." },
      { status: 400 },
    );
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
    if (parsed.data[key] === undefined) continue;
    const n = parsed.data[key];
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
  const scanSettings = parseScanSettings(parsed.data);
  if (!scanSettings.ok) return scanSettings.response;
  const settings = scanSettings.settings;
  const changesTiming =
    rawFrequency !== undefined || Object.keys(timing).length > 0;
  const changesScan = rawUrl !== undefined || Object.keys(settings).length > 0;
  if (!hasActive && !hasTeamId && !changesTiming && !changesScan) {
    return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
  }
  if (hasActive && typeof active !== "boolean") {
    return NextResponse.json(
      { error: "active must be a boolean" },
      { status: 400 },
    );
  }
  if (hasTeamId && rawTeamId !== null && typeof rawTeamId !== "number") {
    return NextResponse.json(
      { error: "teamId must be a number or null" },
      { status: 400 },
    );
  }
  const teamId = rawTeamId === null ? null : parseRowId(rawTeamId);
  if (hasTeamId && rawTeamId !== null && teamId === null) {
    return NextResponse.json({ error: "Invalid team id." }, { status: 400 });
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
    return NextResponse.json({ error: "Schedule not found" }, { status: 404 });
  }

  const access = await getTeamResourceAccess(
    session.userId,
    schedule.user_id,
    schedule.team_id,
  );
  // Not found for a caller with zero relationship to this schedule (not
  // the owner, not a co-member of its team, if any) -- same anti-
  // enumeration reasoning as every other per-resource route in this
  // codebase: a stranger must not learn this id exists at all.
  if (!access.canRead) {
    return NextResponse.json({ error: "Schedule not found" }, { status: 404 });
  }
  if (!access.canWrite) {
    return NextResponse.json(
      { error: "You don't have permission to update this schedule." },
      { status: 403 },
    );
  }

  if (hasTeamId) {
    if (session.userId !== schedule.user_id) {
      return NextResponse.json(
        { error: "Only the schedule's owner can change its team." },
        { status: 403 },
      );
    }
    if (teamId !== null) {
      const assignable = await getAssignableTeamIds(session.userId);
      if (!assignable.includes(teamId)) {
        return NextResponse.json(
          { error: "You cannot assign this schedule to that team." },
          { status: 400 },
        );
      }
    }
  }

  // What the schedule scans is the owner's call, like its team: the runs are
  // billed to the owner's plan and allowance, and a teammate who may pause it
  // must not be able to repoint it or publish what it finds.
  if (changesScan && session.userId !== schedule.user_id) {
    return NextResponse.json(
      { error: "Only the schedule's owner can change what it scans." },
      { status: 403 },
    );
  }

  const newUrl = typeof rawUrl === "string" ? rawUrl : undefined;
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
      FREQUENCIES[newFrequency].minPlan,
    ))
  ) {
    return bad(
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
    const unchanged = await pool.query(
      `SELECT ${SCHEDULE_COLUMNS} FROM scheduled_scans WHERE id = $1`,
      [id],
    );
    return NextResponse.json(unchanged.rows[0]);
  }
  values.push(id);

  const result = await pool.query(
    `UPDATE scheduled_scans SET ${setClauses.join(", ")} WHERE id = $${values.length}
     RETURNING ${SCHEDULE_COLUMNS}`,
    values,
  );

  return NextResponse.json(result.rows[0]);
});

export const DELETE = withErrorHandling(async (request: NextRequest) => {
  const session = await getSession();
  if (!session)
    return NextResponse.json(
      { error: ERROR_MESSAGES.UNAUTHORIZED },
      { status: 401 },
    );

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const { id: rawId } = parsed.data;
  if (rawId === undefined || rawId === null) {
    return NextResponse.json({ error: "id is required" }, { status: 400 });
  }
  const id = parseRowId(rawId);
  if (id === null) {
    return NextResponse.json(
      { error: "Invalid schedule id." },
      { status: 400 },
    );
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
      session.userId,
      schedule.user_id,
      schedule.team_id,
    );
    // No read access at all (not the owner, not a co-member of its team):
    // treat exactly like "doesn't exist" below, a stranger must not learn
    // this id belongs to someone else.
    if (!access.canRead) {
      return NextResponse.json({ success: true });
    }
    if (!access.canWrite) {
      return NextResponse.json(
        { error: "You don't have permission to delete this schedule." },
        { status: 403 },
      );
    }
  }

  await pool.query("DELETE FROM scheduled_scans WHERE id = $1", [id]);

  // Send notification email if schedule was found
  if (schedule) {
    // audit-log: trusted client IP only.
    const ip = (await getClientIp()) || "Unknown";
    const userAgent = request.headers.get("user-agent") || "Unknown";
    const emailContent = await scheduleDeletedEmail(
      await resolveRecipientLocale({ userId: session.userId }),
      scheduleResult.rows[0].url,
      {
        ipAddress: ip,
        userAgent,
      },
    );

    sendNotificationEmail({
      userId: session.userId,
      userEmail: session.email,
      type: "schedules",
      emailContent,
    }).catch((err) =>
      console.error("Failed to send schedule deleted notification:", err),
    );
  }

  return NextResponse.json({ success: true });
});
