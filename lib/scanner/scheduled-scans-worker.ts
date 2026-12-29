/**
 * Executes the `scheduled_scans` feature end to end.
 *
 * Before this module existed, `app/api/v3/schedules/route.ts` let a user
 * create/list/delete rows in `scheduled_scans` (with a `next_run_at`
 * column), but nothing anywhere ever read that column and actually
 * triggered a scan -- the feature was a facade. This is the worker that
 * makes it real: a periodic in-process poll (same pattern as
 * lib/database/cleanup.ts's schedulePeriodicCleanup, registered from
 * instrumentation.ts's startup sequence) that finds due schedules, claims
 * them safely under concurrent workers, and runs each one through the same
 * `executeScan` path a manual scan uses.
 *
 * Design notes:
 *
 * - Claiming (`claimDueSchedules`) uses `SELECT ... FOR UPDATE SKIP LOCKED`
 *   inside a short transaction that immediately pushes the claimed rows'
 *   `next_run_at` into the near future (see resolveClaimBufferMinutes) before
 *   committing. This both prevents two workers (or two overlapping polling
 *   ticks, if a scan runs longer than the poll interval) from double-running
 *   the same schedule, and self-heals if this process crashes mid-batch --
 *   the buffer expires and the row becomes claimable again instead of being
 *   stuck forever. The lock is a lease, not a stamp: `renewClaims` pushes it
 *   forward again for whatever is still queued as the batch drains, because
 *   the tail of a full claim waits far longer than any one scan takes.
 *
 * - Processing (`runInBatches`) runs claimed schedules with bounded
 *   concurrency (SCHEDULE_WORKER_BATCH_CONCURRENCY at a time), not
 *   `Promise.all` across the whole claimed set. This is the actual
 *   thundering-herd guard: a signup wave of same-cadence schedules, or a
 *   backlog built up while the server was down, degrades to "runs a bit
 *   later than next_run_at, in order" instead of launching hundreds of
 *   concurrent scans and taking the process down. Deterministic per-schedule
 *   jitter on `next_run_at` (see schedule-timing.ts) reduces how often a
 *   large same-tick batch happens in the first place; this concurrency cap
 *   is what bounds the damage on the ticks where it does.
 *
 * - Failure isolation: a schedule whose scan attempt throws (DB hiccup,
 *   executeScan error) is logged and rescheduled at its normal cadence --
 *   never deactivated for a transient failure. A schedule whose target is
 *   blocked outright (a private address, an internal name, the admin
 *   blocklist) IS deactivated and the owner is emailed, because that
 *   condition describes the target itself and won't clear on its own. A name
 *   that does not resolve is not that: it is the site being down, which is
 *   what a schedule exists to report, so it counts as a failed run.
 *
 * - Every branch records what happened (last_outcome, last_outcome_reason),
 *   so a schedule that keeps being skipped says why instead of looking like
 *   it is watching a site it is not.
 */

import pool from "@/lib/database/db";
import { getSetting } from "@/lib/config/runtime-config";
import {
  CONFIG_SCHEDULE_WORKER_POLL_INTERVAL_MS,
  CONFIG_SCHEDULE_WORKER_CLAIM_BUFFER_MINUTES,
} from "@/lib/config/config-values";
import { validateScanTarget } from "./safe-fetch";
import { resolveScanIsPublic } from "./scan-privacy";
import { getPlannedSyncCategories } from "./engine";
import { getPlannedAsyncBranches } from "./async-checks";
import {
  executeScan,
  normalizeUrl,
  isRawIpv4,
  getProtocolType,
} from "./execute-scan";
import { executeCrawlScan } from "./execute-crawl-scan";
import { finalizeScanFailureQuietly } from "./scan-jobs";
import {
  computeNextRunAt,
  fastestAllowedFrequency,
  isScheduleFrequency,
  FREQUENCIES,
  type ScheduleFrequency,
} from "./schedule-timing";
import { RUN_NOTES } from "./schedule-run-notes";
import { parseScannerSelection } from "./scanner-selection";
import { urlForms } from "./previous-scan";
import { requestsActiveProbing } from "./active-probe-catalog";
import { DAILY_LIMIT_MESSAGE } from "./failure-messages";
import { getUserPlanLimits } from "@/lib/billing/plan-limits";
import { checkAccessRules } from "./access-rules";
import { ACCESS_REFUSAL_TEXT } from "./access-refusal";
import {
  checkTargetScanLimit,
  targetScanLimitMessage,
} from "@/lib/rate-limiting/target-limits";
import { isUrlOwnedByUser } from "@/lib/domains/scope";
import {
  proveUrlTarget,
  type TargetProofResult,
} from "@/lib/domains/target-proof";
import {
  canMakeRequest,
  incrementDailyCountCapped,
} from "@/lib/rate-limiting/daily-limits";
import { reserveConcurrentScanSlot } from "@/lib/rate-limiting/concurrent-scans";
import { sendNotificationEmail } from "@/lib/notifications/notifications";
import {
  scheduleDisabledEmail,
  scheduledScanCompleteEmail,
  scheduledScanFailedEmail,
} from "@/lib/email/email";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";
import { APP_NAME, DEFAULT_SCAN_NOTE } from "@/lib/config/constants";
import { createFailureEscalator } from "@/lib/admin/failure-escalation";
import { purgeReplacedScheduledScans } from "@/lib/admin/purge-user-scans";
import { queueReview, reviewScheduledScan } from "@/lib/ai/scheduled-review";
import { emitAuditEvent } from "@/lib/audit/record";
import { scanningPausedReason } from "@/lib/admin/service-state";
import { publicScanErrorMessage } from "@/lib/api/scan-error-message";
import { logError } from "@/lib/logging/log";
import { globalSingleton } from "@/lib/runtime/global-singleton";

/**
 * How many times a run that something temporary stopped before it began (the
 * concurrent-scan cap, a name that did not resolve, our own database) is tried
 * again shortly after, before its occurrence counts as lost. Rescheduling at
 * the cadence instead cost a daily schedule its whole day for one bad second,
 * with nothing in the history to show for it.
 */
const RETRY_LIMIT = 5;

/**
 * Process-wide worker state, on globalThis because Next bundles this module
 * more than once and each copy would otherwise run its own timer and flag.
 * passInFlight is what stops setInterval starting a pass while the last one is
 * still scanning; retries counts them per schedule (in memory on purpose:
 * losing it on a restart only grants a few more). tick is one pass, for a run
 * someone asked for now.
 */
const workerState = globalSingleton("vulnradar.scheduledScans.worker", () => ({
  timer: null as NodeJS.Timeout | null,
  passInFlight: false,
  retries: new Map<number, number>(),
  tick: null as (() => Promise<void>) | null,
}));

/** Rows claimed per polling tick, admin-configurable (SCHEDULE_WORKER_CLAIM_LIMIT
 *  setting). A backlog larger than this just spreads across additional ticks
 *  (CONFIG_SCHEDULE_WORKER_POLL_INTERVAL_MS apart) rather than all being
 *  claimed -- and therefore all attempted -- at once. Used only as the
 *  default parameter value below; the shipped compiled default. */
const CLAIM_LIMIT = 200;

/** Floor for how long a claimed row is "soft-locked" (next_run_at pushed
 *  forward) while its scan runs. A crashed worker self-heals after this
 *  window instead of leaving the row stuck forever, so it is also the longest
 *  a crash can strand a schedule. */
const CLAIM_BUFFER_MINUTES = CONFIG_SCHEDULE_WORKER_CLAIM_BUFFER_MINUTES;

/**
 * How long to soft-lock a claimed row for, derived from the live scan budget
 * rather than fixed at CLAIM_BUFFER_MINUTES.
 *
 * The lock has to outlive the scan it covers. SCAN_TIMEOUT_SECONDS is an
 * admin setting that goes up to an hour, and the lock was a hardcoded 15
 * minutes, so an admin who raised the scan budget past that got a lock that
 * expired while the scan was still running: the next polling tick, two
 * minutes later, saw the row due again, claimed it, inserted a SECOND
 * scan_history row for the same occurrence and charged the owner's daily
 * quota a second time. Doubling the budget leaves the same headroom the
 * shipped defaults had (300s budget, 15 minute lock).
 */
async function resolveClaimBufferMinutes(): Promise<number> {
  const scanTimeoutSeconds = await getSetting("SCAN_TIMEOUT_SECONDS");
  if (!Number.isFinite(scanTimeoutSeconds)) return CLAIM_BUFFER_MINUTES;
  const twiceTheBudgetMinutes = Math.ceil((scanTimeoutSeconds * 2) / 60);
  return Math.max(CLAIM_BUFFER_MINUTES, twiceTheBudgetMinutes);
}

export interface DueSchedule {
  id: number;
  user_id: number;
  url: string;
  frequency: string;
  preferred_hour_utc: number;
  preferred_day_of_week: number;
  preferred_day_of_month: number;
  /**
   * The team the schedule was created against, or null for a personal
   * schedule. Threaded into the scan_history row this worker inserts so a
   * scheduled run is visible to the team the same way a manual team scan is:
   * scan_history.team_id is what every team-scoped read filters on, and a run
   * that omitted it was silently private to the schedule's owner.
   */
  team_id: number | null;
  /**
   * The visibility the schedule's owner chose for its runs, or null when none
   * was chosen (every schedule made before the column existed). Null means
   * private: see processSchedule.
   */
  is_public?: boolean | null;
  /** The scan settings carried from the scan the schedule was made from.
   *  Optional for rows claimed before the columns existed: absent means what
   *  a schedule always ran, a quick scan with the default scanners. */
  mode?: string | null;
  scanners?: unknown;
  port_scan?: boolean | null;
  capture_screenshot?: boolean | null;
  keep_latest_only?: boolean | null;
  /** Check the findings with AI and write a summary after a run that works. */
  ai_review?: boolean | null;
  /** Made by the one-click watch: no per-run report email. */
  watch?: boolean | null;
}

export interface ProcessOutcome {
  id: number;
  outcome:
    | "scanned"
    | "unreachable"
    | "blocked"
    | "plan_gated"
    | "quota_gated"
    | "concurrency_gated"
    | "target_gated"
    | "owner_disabled"
    | "error";
  detail?: string;
}

/** The values scheduled_scans.last_outcome takes. */
type RecordedOutcome =
  | "scanned"
  | "failed"
  | "plan_gated"
  | "quota_gated"
  | "concurrency_gated"
  | "target_gated";

type StreakChange = "increment" | "reset" | "keep";

/** The schedule's owner as the run needs them: their address only while it is
 *  verified, and whether they are still on the schedule's team. */
interface ScheduleOwner {
  email: string | null;
  inTeam: boolean;
}

/**
 * Claim up to `limit` due, active schedules with `FOR UPDATE SKIP LOCKED`
 * so concurrent callers (another process, or an overlapping polling tick)
 * never claim the same row twice. Immediately pushes each claimed row's
 * `next_run_at` forward by CLAIM_BUFFER_MINUTES as a soft lock before
 * releasing the row lock at COMMIT -- the real next_run_at (from
 * computeNextRunAt) is written later, once the scan attempt is known.
 */
export async function claimDueSchedules(
  limit: number = CLAIM_LIMIT,
  bufferMinutes: number = CLAIM_BUFFER_MINUTES,
): Promise<DueSchedule[]> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // A disabled account's schedules are not claimed at all: disabling an
    // abuser has to stop their scans, emails and webhooks, and claiming the
    // row would also move its next_run_at for nothing.
    const { rows } = await client.query<DueSchedule>(
      `SELECT id, user_id, url, frequency, preferred_hour_utc, preferred_day_of_week, preferred_day_of_month, team_id, is_public,
              mode, scanners, port_scan, capture_screenshot, watch,
              keep_latest_only, ai_review
       FROM scheduled_scans s
       WHERE active = true AND next_run_at <= NOW()
         AND EXISTS (SELECT 1 FROM users u
                      WHERE u.id = s.user_id AND u.disabled_at IS NULL)
       ORDER BY next_run_at ASC
       LIMIT $1
       FOR UPDATE SKIP LOCKED`,
      [limit],
    );

    if (rows.length > 0) {
      const ids = rows.map((r) => r.id);
      await client.query(
        `UPDATE scheduled_scans
         SET next_run_at = NOW() + make_interval(mins => $2)
         WHERE id = ANY($1::int[])`,
        [ids, bufferMinutes],
      );
    }

    await client.query("COMMIT");
    return rows;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Push the soft lock forward again on rows that have been claimed but have
 * not started yet.
 *
 * One claim can be up to SCHEDULE_WORKER_CLAIM_LIMIT rows (200 shipped) and
 * they run SCHEDULE_WORKER_BATCH_CONCURRENCY at a time (5 shipped), so the
 * last row in a full claim waits behind roughly forty sequential scans. The
 * lock was stamped once, at claim time, and sized for a single scan, so it
 * expired long before those rows' turn came: the next polling tick claimed
 * them again while this pass still had them queued, and every one of them ran
 * twice. Renewing as the queue drains keeps the lock covering exactly the
 * work that is still outstanding, and still lets a crashed worker's rows
 * become claimable again within one buffer, which a single long lock stamped
 * up front would not.
 *
 * Only ever called with rows that have not been processed yet. A row whose
 * run has finished already carries its real next_run_at from rescheduleNext,
 * and pushing that back to now-plus-a-buffer would move the schedule's actual
 * next occurrence.
 */
async function renewClaims(
  ids: readonly number[],
  bufferMinutes: number,
): Promise<void> {
  if (ids.length === 0) return;
  await pool.query(
    `UPDATE scheduled_scans
     SET next_run_at = NOW() + make_interval(mins => $2)
     WHERE id = ANY($1::int[]) AND active = true`,
    [ids, bufferMinutes],
  );
}

function scheduleFrequency(schedule: DueSchedule): ScheduleFrequency {
  return isScheduleFrequency(schedule.frequency)
    ? schedule.frequency
    : "weekly";
}

/**
 * Write what happened to this occurrence and when the schedule next runs, in
 * one statement, and return the two streaks the emails are decided on.
 *
 * next_run_at is computed from the clock NOW, not from when the pass started:
 * a run that finished after its own next slot (a backlog, a long crawl) was
 * given a next_run_at already in the past, so an hourly schedule ran twice in
 * a row and charged two scans. computeNextRunAt returns a time strictly after
 * the `now` it is given, so this can never schedule into the past.
 *
 * Always overwrites the soft lock claimDueSchedules (and renewClaims) put on
 * next_run_at. `failures` moves consecutive_failures (the failed-run email
 * streak), `skips` moves skipped_streak (the skipped-run email streak), and
 * `ranScan` stamps last_run_at, which only an actual scan attempt does.
 */
async function recordOutcome(
  schedule: DueSchedule,
  outcome: RecordedOutcome,
  reason: string | null,
  {
    failures = "keep",
    skips = "keep",
    ranScan = false,
    nextRunAt,
  }: {
    failures?: StreakChange;
    skips?: StreakChange;
    ranScan?: boolean;
    nextRunAt?: Date;
  } = {},
): Promise<{ consecutiveFailures: number; skippedStreak: number }> {
  const next =
    nextRunAt ??
    computeNextRunAt(
      schedule.id,
      {
        frequency: scheduleFrequency(schedule),
        preferredHourUtc: schedule.preferred_hour_utc,
        preferredDayOfWeek: schedule.preferred_day_of_week,
        preferredDayOfMonth: schedule.preferred_day_of_month,
      },
      new Date(),
    );
  const { rows } = await pool.query<{
    consecutive_failures: number;
    skipped_streak: number;
  }>(
    `UPDATE scheduled_scans
        SET next_run_at = $2,
            last_outcome = $3,
            last_outcome_reason = $4,
            consecutive_failures = CASE $5::text
              WHEN 'increment' THEN LEAST(consecutive_failures + 1, 32767)
              WHEN 'reset' THEN 0
              ELSE consecutive_failures END,
            skipped_streak = CASE $6::text
              WHEN 'increment' THEN LEAST(skipped_streak + 1, 32767)
              WHEN 'reset' THEN 0
              ELSE skipped_streak END,
            last_run_at = CASE WHEN $7::boolean THEN NOW() ELSE last_run_at END
      WHERE id = $1
      RETURNING consecutive_failures, skipped_streak`,
    [
      schedule.id,
      next.toISOString(),
      outcome,
      reason,
      failures,
      skips,
      ranScan,
    ],
  );
  return {
    consecutiveFailures: rows[0]?.consecutive_failures ?? 0,
    skippedStreak: rows[0]?.skipped_streak ?? 0,
  };
}

/**
 * The owner, re-read at run time. Null when the account is gone or was
 * disabled after the claim: the claim already skips disabled accounts, this
 * closes the window between the two.
 *
 * The address is returned only while it is verified, so a changed-but-not-yet
 * -confirmed address never receives scan results. in_team is whether the
 * owner is still a member of the schedule's team: a schedule keeps its
 * team_id after its owner leaves, and writing it onto new runs kept sharing
 * them with a team the owner no longer belongs to.
 */
async function loadScheduleOwner(
  schedule: DueSchedule,
): Promise<ScheduleOwner | null> {
  const { rows } = await pool.query<{ email: string | null; in_team: boolean }>(
    `SELECT CASE WHEN u.email_verified_at IS NOT NULL THEN u.email END AS email,
            EXISTS (SELECT 1 FROM team_members tm
                     WHERE tm.team_id = $2 AND tm.user_id = u.id) AS in_team
       FROM users u
      WHERE u.id = $1 AND u.disabled_at IS NULL`,
    [schedule.user_id, schedule.team_id ?? null],
  );
  const row = rows[0];
  return row ? { email: row.email, inTeam: row.in_team === true } : null;
}

/** Best effort: a schedule email that fails is logged, never rethrown, so it
 *  cannot turn a finished run into an error. */
async function notifyOwner(
  schedule: DueSchedule,
  owner: ScheduleOwner,
  emailContent: Parameters<typeof sendNotificationEmail>[0]["emailContent"],
): Promise<void> {
  if (!owner.email) return;
  try {
    await sendNotificationEmail({
      userId: schedule.user_id,
      userEmail: owner.email,
      type: "schedules",
      emailContent,
    });
  } catch (err) {
    logError("schedules", "could not send a schedule email", err, {
      scheduleId: schedule.id,
      userId: schedule.user_id,
    });
  }
}

/**
 * A run that did not happen this time (plan, quota, capacity or the target's
 * own rate limit). Recorded with its reason, and the owner is emailed on the
 * first skip of a run of them only, so a schedule that keeps skipping does not
 * look like it is watching the site, and does not fill the inbox either.
 */
async function skipRun(
  schedule: DueSchedule,
  owner: ScheduleOwner,
  outcome: Exclude<RecordedOutcome, "scanned" | "failed">,
  reason: string,
): Promise<ProcessOutcome> {
  const { skippedStreak } = await recordOutcome(schedule, outcome, reason, {
    skips: "increment",
  });
  if (skippedStreak === 1) {
    await notifyOwner(
      schedule,
      owner,
      await scheduledScanFailedEmail(
        await resolveRecipientLocale({ userId: schedule.user_id }),
        scheduleFrequency(schedule),
        schedule.url,
        reason,
      ),
    );
  }
  return { id: schedule.id, outcome, detail: reason };
}

/**
 * Try a run that never began again shortly, saying why in the meantime. Not a
 * skip or a failure yet, so no streak moves and nobody is emailed. False once
 * the tries are used up: the occurrence is lost and the caller records it.
 */
async function retrySoon(
  schedule: DueSchedule,
  outcome: RecordedOutcome,
  reason: string,
  delayMs: number = CONFIG_SCHEDULE_WORKER_POLL_INTERVAL_MS,
): Promise<boolean> {
  const tries = workerState.retries.get(schedule.id) ?? 0;
  if (tries >= RETRY_LIMIT) {
    workerState.retries.delete(schedule.id);
    return false;
  }
  workerState.retries.set(schedule.id, tries + 1);
  await recordOutcome(schedule, outcome, reason, {
    nextRunAt: new Date(Date.now() + delayMs),
  });
  return true;
}

/** A run that failed: the streak goes up and the owner hears about the first
 *  failure of a run of them, not every one. */
async function failRun(
  schedule: DueSchedule,
  owner: ScheduleOwner,
  reason: string,
  ranScan: boolean,
  failureKind: string,
): Promise<void> {
  const { consecutiveFailures } = await recordOutcome(
    schedule,
    "failed",
    reason,
    { failures: "increment", skips: "reset", ranScan },
  );
  if (consecutiveFailures === 1) {
    emitAuditEvent({
      event: "schedule.run_failed",
      targetUserId: schedule.user_id,
      targetRef: schedule.id,
      metadata: {
        scheduleId: schedule.id,
        failureKind,
        streak: consecutiveFailures,
      },
    });
    await notifyOwner(
      schedule,
      owner,
      await scheduledScanFailedEmail(
        await resolveRecipientLocale({ userId: schedule.user_id }),
        scheduleFrequency(schedule),
        schedule.url,
        reason,
      ),
    );
  }
}

/** Turn a schedule off because its target is blocked, and tell the owner why
 *  -- this condition describes the target itself, not a transient run
 *  failure, so silently retrying forever would never recover on its own. */
async function deactivateForUnsafeTarget(
  schedule: DueSchedule,
  owner: ScheduleOwner,
  reason: string,
): Promise<ProcessOutcome> {
  await pool.query(
    `UPDATE scheduled_scans
        SET active = false, last_outcome = 'blocked', last_outcome_reason = $2
      WHERE id = $1`,
    [schedule.id, reason],
  );
  logError(
    "schedules",
    "deactivated a schedule whose target is blocked",
    undefined,
    {
      scheduleId: schedule.id,
      url: schedule.url,
      reason,
    },
  );
  emitAuditEvent({
    event: "schedule.deactivated",
    targetUserId: schedule.user_id,
    targetRef: schedule.id,
    metadata: { scheduleId: schedule.id, reason },
  });
  await notifyOwner(
    schedule,
    owner,
    await scheduleDisabledEmail(
      await resolveRecipientLocale({ userId: schedule.user_id }),
      schedule.url,
      reason,
    ),
  );
  return { id: schedule.id, outcome: "blocked", detail: reason };
}

/** A finished run, as its report email needs it. */
interface FinishedRun {
  scanId: number;
  frequency: ScheduleFrequency;
  summary: unknown;
  duration: number;
}

/**
 * "Scheduled Scans Completed" (email_schedules) is its own preference,
 * separate from the routine "scan complete" email that silenceRoutineEmail
 * suppresses, so a schedule that reruns every hour doesn't spam the
 * manual-scan template. A user who finds this one too frequent for a sub-daily
 * schedule can turn the toggle off.
 *
 * A watched site is quiet by promise: the new-serious-finding alert and the
 * certificate warning come from the scan itself, not from here.
 */
async function sendRunReport(
  schedule: DueSchedule,
  owner: ScheduleOwner,
  run: FinishedRun,
  aiSummary: string | null = null,
): Promise<void> {
  if (schedule.watch === true) return;
  try {
    await notifyOwner(
      schedule,
      owner,
      await scheduledScanCompleteEmail(
        await resolveRecipientLocale({ userId: schedule.user_id }),
        run.frequency,
        schedule.url,
        typeof run.summary === "string" ? JSON.parse(run.summary) : run.summary,
        run.duration,
        run.scanId,
        aiSummary,
      ),
    );
  } catch (err) {
    logError("schedules", "could not build the schedule-complete email", err, {
      scheduleId: schedule.id,
      scanId: run.scanId,
    });
  }
}

/** The AI review of a finished run, then its report. The report goes out
 *  whatever the review did: the scan is the part the owner is waiting for. */
async function reviewRun(
  schedule: DueSchedule,
  owner: ScheduleOwner,
  run: FinishedRun,
): Promise<void> {
  let review: Awaited<ReturnType<typeof reviewScheduledScan>> = {
    summary: null,
    problem: RUN_NOTES.aiUnfinished,
  };
  try {
    review = await reviewScheduledScan(run.scanId, schedule.user_id);
  } catch (err) {
    logError("schedules", "the AI review of a scheduled run failed", err, {
      scheduleId: schedule.id,
      scanId: run.scanId,
    });
  }
  await sendRunReport(schedule, owner, run, review.summary);
  if (!review.problem) return;
  try {
    // Never over a reason that is already there, nor onto a later failed run.
    await pool.query(
      `UPDATE scheduled_scans SET last_outcome_reason = $2
        WHERE id = $1 AND last_outcome = 'scanned' AND last_outcome_reason IS NULL`,
      [schedule.id, review.problem],
    );
  } catch (err) {
    logError("schedules", "could not note a skipped AI review", err, {
      scheduleId: schedule.id,
    });
  }
}

/**
 * Run one due schedule: re-check the owner, re-validate the target, gate on
 * the user's current plan (a downgrade since creation can revoke a sub-day
 * frequency), create the scan_history row, and run it through the exact same
 * executeScan (or, for a deep schedule, executeCrawlScan) path a manual scan
 * uses. Never throws -- every failure mode is caught, logged, and turned into
 * a ProcessOutcome so one bad schedule can never stop the batch (see
 * runDueSchedules).
 */
export async function processSchedule(
  schedule: DueSchedule,
): Promise<ProcessOutcome> {
  // Read by the catch below. The row exists from the moment the concurrency
  // reservation commits, and from then on anything that throws has to close
  // it out explicitly: see that block for what happens if nothing does.
  let scanHistoryId: number | null = null;
  try {
    const owner = await loadScheduleOwner(schedule);
    if (!owner) {
      // Left as claimed: the claim skips a disabled account, so the row waits
      // under its soft lock and simply comes due again if it is re-enabled.
      return { id: schedule.id, outcome: "owner_disabled" };
    }

    const normalizedUrl = normalizeUrl(schedule.url);
    let frequency = scheduleFrequency(schedule);

    // ssrf: re-validate at run time. A target that was safe when the
    // schedule was created can resolve to something blocked later (DNS
    // rebinding, infrastructure changes) -- never skip this just because it
    // passed once. A name that does not resolve is refused here too, but that
    // is the site being down or its DNS having a bad minute, not the target
    // being unsafe: it used to switch monitoring off at exactly the moment
    // the site was having trouble. It fails the run instead, like any other
    // outage, and the schedule stays on.
    const safetyCheck = await validateScanTarget(normalizedUrl);
    if (!safetyCheck.safe) {
      if (safetyCheck.code === "unreachable") {
        const reason = publicScanErrorMessage(null, "target_unreachable");
        if (!(await retrySoon(schedule, "failed", reason))) {
          await failRun(schedule, owner, reason, false, "target_unreachable");
        }
        return { id: schedule.id, outcome: "unreachable", detail: reason };
      }
      return deactivateForUnsafeTarget(
        schedule,
        owner,
        safetyCheck.reason || "Target blocked",
      );
    }

    // billing: re-check the plan at run time too, not just at creation --
    // the plan could have been downgraded since. A schedule past the plan's
    // monitored-site count is skipped (and its owner told once); one that runs
    // more often than the plan allows is slowed to the fastest pace it does
    // allow. Before the 4.0 plan-changes date the limits carry the pre-4.0
    // floor, so nothing an account had is cut early.
    const limits = await getUserPlanLimits(schedule.user_id);
    if (limits) {
      if (limits.scheduledScans !== -1) {
        const { rows } = await pool.query<{ ahead: number }>(
          `SELECT COUNT(*)::int AS ahead FROM scheduled_scans
            WHERE user_id = $1 AND active AND id < $2`,
          [schedule.user_id, schedule.id],
        );
        if ((rows[0]?.ahead ?? 0) >= limits.scheduledScans) {
          return skipRun(
            schedule,
            owner,
            "plan_gated",
            `Your plan monitors up to ${limits.scheduledScans} sites and this one is past that, so it is paused. Upgrade, or remove another monitored site, to run it again.`,
          );
        }
      }
      if (FREQUENCIES[frequency].hours < limits.scheduleMinIntervalHours) {
        frequency = fastestAllowedFrequency(limits.scheduleMinIntervalHours);
        schedule.frequency = frequency;
        await pool.query(
          `UPDATE scheduled_scans SET frequency = $2 WHERE id = $1`,
          [schedule.id, frequency],
        );
      }
    }

    // security: honour the admin blocklist at run time, the same way the
    // target safety check above is re-run rather than trusted from creation
    // time. Without this a target an admin blocklists after the schedule
    // exists keeps being scanned on every cadence, because the blocklist was
    // only ever consulted on the manual-scan routes.
    const accessCheck = await checkAccessRules(normalizedUrl);
    if (!accessCheck.allowed) {
      // The rules could not be read: our outage, not the target. Fail this run
      // and keep the schedule on, or a database blip switches off every watch
      // due in that minute for good.
      if (accessCheck.refusal === "RULES_UNAVAILABLE") {
        const reason = ACCESS_REFUSAL_TEXT.RULES_UNAVAILABLE;
        if (!(await retrySoon(schedule, "failed", reason))) {
          await failRun(
            schedule,
            owner,
            reason,
            false,
            "access_rules_unavailable",
          );
        }
        return { id: schedule.id, outcome: "error", detail: reason };
      }
      // The public explanation, never accessCheck.reason: this goes to the
      // schedule's owner by email and onto their watch card, and the admin's
      // reason for a blocklist rule is not theirs to read.
      return deactivateForUnsafeTarget(
        schedule,
        owner,
        ACCESS_REFUSAL_TEXT[accessCheck.refusal ?? "BLOCKED_BY_ADMIN"],
      );
    }

    // The scan settings the schedule carries. A stored scanner list that no
    // longer parses (a scanner renamed since) falls back to the defaults
    // rather than running nothing.
    const parsedScanners = parseScannerSelection(schedule.scanners ?? null);
    const selectedScanners = parsedScanners.ok ? parsedScanners.scanners : null;
    const portScan = schedule.port_scan === true;
    const captureScreenshot = schedule.capture_screenshot === true;
    const deep = schedule.mode === "deep";

    // security: a port sweep and active probes need a verified domain on
    // every manual route. Re-checked here rather than trusted from creation,
    // because verification can lapse; without it the schedule keeps pointing
    // this server at a host its owner no longer proves they control.
    const wantsActiveProbing = requestsActiveProbing(selectedScanners);
    if (
      (portScan || wantsActiveProbing) &&
      !(await isUrlOwnedByUser(normalizedUrl, schedule.user_id))
    ) {
      return deactivateForUnsafeTarget(
        schedule,
        owner,
        "Port scans and active probes need a verified domain, and this domain is no longer verified on your account.",
      );
    }

    // security: the probes also need the server to prove itself, on THIS run.
    // A proof from an earlier run says nothing about where the name points
    // now, so none is kept between runs. A failed proof can be a server that
    // is briefly down, so the run is skipped and the schedule stays on.
    let targetProof: Promise<TargetProofResult> | undefined;
    const proveTarget = () =>
      (targetProof ??= proveUrlTarget(normalizedUrl, schedule.user_id));
    const probeProof = wantsActiveProbing ? await proveTarget() : null;
    if (probeProof && !probeProof.ok) {
      return skipRun(schedule, owner, "target_gated", probeProof.reason);
    }
    const provenTarget = probeProof?.ok ? probeProof.target : undefined;

    // abuse: the per-target bucket every manual scan of this site counts
    // against, shared across accounts. A schedule never consulted it, so an
    // hourly schedule on each of several accounts was traffic at one site the
    // manual routes would have refused. A verified owner of the domain is
    // exempt, as on every route. Over the limit is transient, so the run is
    // tried again once the bucket empties and the schedule stays active.
    // ref: AUDIT-012#abuse-05
    const targetLimit = await checkTargetScanLimit(
      normalizedUrl,
      schedule.user_id,
    );
    if (!targetLimit.allowed && !(await proveTarget()).ok) {
      const reason = targetScanLimitMessage(targetLimit.rootDomain);
      const retrying = await retrySoon(
        schedule,
        "target_gated",
        reason,
        Math.max(
          targetLimit.retryAfterSeconds * 1000,
          CONFIG_SCHEDULE_WORKER_POLL_INTERVAL_MS,
        ),
      );
      return retrying
        ? { id: schedule.id, outcome: "target_gated", detail: reason }
        : skipRun(schedule, owner, "target_gated", reason);
    }

    // billing: check the daily scan quota, exactly as every manual path
    // does. Read-only here, so an over-quota run is turned away before it
    // takes a slot; the counter is CHARGED inside the reservation below.
    const dailyQuota = await canMakeRequest(schedule.user_id);
    if (!dailyQuota.allowed) {
      return skipRun(schedule, owner, "quota_gated", DAILY_LIMIT_MESSAGE);
    }

    const isRawIpTarget = isRawIpv4(schedule.url) || isRawIpv4(normalizedUrl);
    const protocolType = getProtocolType(normalizedUrl);
    // A crawl fills categories_total in once it knows its page count, as the
    // crawl route's tracker row does.
    const categoriesTotal = deep
      ? 0
      : (isRawIpTarget ? [] : getPlannedSyncCategories(null)).length +
        getPlannedAsyncBranches(normalizedUrl, null).length;

    // A run starts with nobody watching, so it is private unless the schedule
    // itself says public (scheduled_scans.is_public = true). It used to fall
    // back to the account default, which is public unless changed, so every
    // scheduled run published its findings to /host/<hostname> without anyone
    // having asked for that. A single run can still be made public afterwards
    // from its own menu.
    const isPublic = await resolveScanIsPublic(
      schedule.user_id,
      schedule.is_public ?? undefined,
      { privateUnlessAsked: true },
    );

    // capacity: reserve a concurrent-scan slot and insert the 'pending' row in
    // one locked transaction, exactly as the manual entry points do. team_id
    // is carried over from the schedule so the team sees the run of the
    // schedule it owns (ref: AUDIT-011#drift-01), but only while the owner is
    // still on that team.
    //
    // The daily quota is charged inside the same reservation, once the row
    // that consumes it exists, and its answer is obeyed: the read above alone
    // let a burst of manual scans and scheduled runs all pass it, and the
    // charge used to run after the reservation with its result ignored. A
    // deep schedule is not charged here: the crawl charges each page it scans.
    let dailyCharge = null as { recorded: boolean } | null;
    const reservation = await reserveConcurrentScanSlot(
      schedule.user_id,
      async (client) => {
        const insertRes = await client.query<{ id: number }>(
          `INSERT INTO scan_history
             (user_id, url, source, notes, status, started_at, categories_total, is_public, team_id)
           VALUES ($1, $2, 'scheduled', $3, 'pending', NOW(), $4, $5, $6)
           RETURNING id`,
          [
            schedule.user_id,
            normalizedUrl,
            DEFAULT_SCAN_NOTE,
            categoriesTotal,
            isPublic,
            owner.inTeam ? (schedule.team_id ?? null) : null,
          ],
        );
        const insertedId = insertRes.rows[0]?.id;
        if (!insertedId) throw new Error("scan_history insert returned no id");
        if (!deep) {
          dailyCharge = await incrementDailyCountCapped(
            schedule.user_id,
            dailyQuota.limit,
          );
        }
        return insertedId;
      },
    );
    if (!reservation.ok) {
      const reason =
        reservation.check.message ??
        "Too many of your scans were already running.";
      if (await retrySoon(schedule, "concurrency_gated", reason)) {
        return {
          id: schedule.id,
          outcome: "concurrency_gated",
          detail: reason,
        };
      }
      return skipRun(schedule, owner, "concurrency_gated", reason);
    }
    workerState.retries.delete(schedule.id);
    scanHistoryId = reservation.scanId;

    if (dailyCharge && !dailyCharge.recorded) {
      // Closed rather than left pending, so it holds no slot and never shows
      // as stuck: the cap was reached between the read and the charge.
      await finalizeScanFailureQuietly(
        scanHistoryId,
        DAILY_LIMIT_MESSAGE,
        "quota_refused",
      );
      return skipRun(schedule, owner, "quota_gated", DAILY_LIMIT_MESSAGE);
    }

    if (deep) {
      const planLimits = await getUserPlanLimits(schedule.user_id);
      await executeCrawlScan({
        scanId: scanHistoryId,
        normalizedMainUrl: normalizedUrl,
        mainOrigin: new URL(normalizedUrl).origin,
        selectedUrls: undefined,
        scanners: selectedScanners,
        authedUserId: schedule.user_id,
        isApiKeyAuth: false,
        captureScreenshot,
        portScan,
        isPublic,
        crawlPageLimit: planLimits?.crawlPages ?? -1,
        silenceRoutineEmail: true,
        provenTarget,
      });
    } else {
      await executeScan({
        scanId: scanHistoryId,
        url: schedule.url,
        normalizedUrl,
        protocolType,
        isRawIpTarget,
        selectedScanners,
        authedUserId: schedule.user_id,
        categoriesTotal,
        captureScreenshot,
        portScan,
        silenceRoutineEmail: true,
        source: "scheduled",
        provenTarget,
      });
    }

    // How the run ended. A read that fails leaves the run counted as scanned
    // with both streaks untouched rather than failing a run that happened.
    let row:
      | {
          summary: unknown;
          duration: number;
          status: string;
          error_message: string | null;
          failure_kind: string | null;
          page_unreachable: { message?: string } | null;
          port_scan_skipped: boolean | null;
        }
      | undefined;
    try {
      const rowRes = await pool.query<NonNullable<typeof row>>(
        `SELECT summary, duration, status, error_message, failure_kind,
                result_meta -> 'pageUnreachable' AS page_unreachable,
                (result_meta ->> 'portScanSkipped')::boolean AS port_scan_skipped
           FROM scan_history WHERE id = $1`,
        [scanHistoryId],
      );
      row = rowRes.rows[0];
    } catch (err) {
      logError("schedules", "could not read how a scheduled run ended", err, {
        scheduleId: schedule.id,
        scanId: scanHistoryId,
      });
    }

    // A cancel is the owner (or staff) stopping the run on purpose: neither a
    // failure for the streak nor something to email them about.
    const cancelled =
      row?.failure_kind === "cancelled" ||
      row?.failure_kind === "admin_cancelled";
    // A site that is down no longer fails its scan: the scan completes with
    // the checks that never read the page (DNS, TLS, reputation) and marks
    // the page unreachable. For a schedule, though, "the site did not
    // answer" is the very thing its owner set it up to hear about, so that
    // run counts as a failure here, for the streak and the email.
    const pageDown =
      row?.status === "completed" && row.page_unreachable != null;
    const failed = !cancelled && (row?.status === "failed" || pageDown);
    const succeeded = row?.status === "completed" && !pageDown;

    if (failed) {
      // Emailed on the FIRST failure of a run, then silent until a scan
      // succeeds again: an hourly schedule against a dead host sends one
      // email, not twenty-four a day. The reason is the sanitised one, never
      // the stored error text.
      await failRun(
        schedule,
        owner,
        pageDown
          ? (row?.page_unreachable?.message ??
              publicScanErrorMessage(null, "target_unreachable"))
          : publicScanErrorMessage(
              row?.error_message ?? null,
              row?.failure_kind ?? null,
            ),
        true,
        pageDown ? "page_unreachable" : (row?.failure_kind ?? "scan_failed"),
      );
      return { id: schedule.id, outcome: "scanned" };
    }

    // The streaks are written BEFORE the email: a mail error used to skip the
    // reset that followed it, leaving the failure streak stuck and silencing
    // the next outage alert.
    await recordOutcome(
      schedule,
      cancelled ? "failed" : "scanned",
      cancelled
        ? publicScanErrorMessage(row?.error_message ?? null, row?.failure_kind)
        : row?.port_scan_skipped
          ? RUN_NOTES.portScanLeftOut
          : null,
      {
        failures: succeeded ? "reset" : "keep",
        skips: "reset",
        ranScan: true,
      },
    );

    // Only after a run that read the site: a failed one must never cost the
    // owner the last result they had. The comparison with the previous run is
    // already stored on this one, so nothing still needs the old row.
    if (succeeded && schedule.keep_latest_only === true) {
      try {
        await purgeReplacedScheduledScans(
          schedule.user_id,
          urlForms(normalizedUrl),
          scanHistoryId,
        );
      } catch (err) {
        logError("schedules", "could not delete the replaced results", err, {
          scheduleId: schedule.id,
          scanId: scanHistoryId,
        });
      }
    }

    if (succeeded && row) {
      const run = { ...row, scanId: scanHistoryId, frequency };
      if (schedule.ai_review === true) {
        queueReview(schedule.user_id, () => reviewRun(schedule, owner, run));
      } else {
        await sendRunReport(schedule, owner, run);
      }
    }

    return { id: schedule.id, outcome: "scanned" };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logError("schedules", "scheduled scan failed", err, {
      scheduleId: schedule.id,
      scanId: scanHistoryId ?? undefined,
      url: schedule.url,
    });
    // Close out the scan_history row if one was already created.
    //
    // It is inserted 'pending' by the reservation above, and executeScan only
    // arms the watchdog that would eventually release it AFTER its own
    // settings read. A throw in between (that settings read, anything
    // executeScan does before startWatchdog) left the row 'pending' with
    // nothing left in the process that would ever touch it again: it holds
    // one of the owner's concurrent-scan slots, so the account is a slot down
    // until a restart, and their dashboard shows a scan that never finishes.
    //
    // Safe to call unconditionally: finalizeScanFailure guards on
    // `WHERE status IN ('pending','running')`, so a row executeScan already
    // finalized is untouched.
    if (scanHistoryId !== null) {
      await finalizeScanFailureQuietly(scanHistoryId, message);
    }
    // A transient failure (DB hiccup, executeScan throwing) is not a
    // permanent target problem, so the schedule stays on. A run that never
    // got a row is tried again shortly; one that did has been charged, so it
    // waits for its next slot. Neither streak moves: this is our failure, not
    // the site's.
    const reason = publicScanErrorMessage(null, "internal");
    await (async () => {
      if (
        scanHistoryId === null &&
        (await retrySoon(schedule, "failed", reason))
      )
        return;
      await recordOutcome(schedule, "failed", reason, {
        ranScan: scanHistoryId !== null,
      });
    })().catch((recordErr) => {
      logError(
        "schedules",
        "could not reschedule after a run failure",
        recordErr,
        {
          scheduleId: schedule.id,
        },
      );
    });
    return { id: schedule.id, outcome: "error", detail: message };
  }
}

/**
 * Run `items` through `worker` with bounded concurrency: `batchSize` items
 * in flight at once, waiting for each batch to fully settle before starting
 * the next. This -- not the jitter in schedule-timing.ts -- is what actually
 * prevents a large due-schedule backlog from launching an unbounded burst of
 * concurrent scans; jitter only reduces how often a large same-tick batch
 * happens in the first place.
 */
export async function runInBatches<T, R>(
  items: readonly T[],
  batchSize: number,
  worker: (item: T) => Promise<R>,
  /**
   * Called before every batch EXCEPT the first, with the items that have not
   * started yet (the batch about to run, plus everything queued behind it).
   * The first batch is skipped because whatever the caller does here it has
   * just done: `runDueSchedules` renews the claim lease, and the lease on the
   * first batch is the one `claimDueSchedules` stamped moments ago.
   */
  beforeBatch?: (pending: readonly T[]) => Promise<void>,
): Promise<R[]> {
  const size = Math.max(1, Math.trunc(batchSize) || 1);
  const results: R[] = [];
  for (let i = 0; i < items.length; i += size) {
    if (i > 0 && beforeBatch) await beforeBatch(items.slice(i));
    const batch = items.slice(i, i + size);
    const batchResults = await Promise.all(batch.map((item) => worker(item)));
    results.push(...batchResults);
  }
  return results;
}

/**
 * Every ProcessOutcome has a counter here, and formatStats prints every
 * counter. The two gates that were missing (quota, and now capacity) were
 * invisible: a pass in which every due schedule was over quota logged
 * "0 scanned, 0 disabled, 0 deferred, 0 errored (of 12 due)", which reads as
 * a worker bug rather than as twelve accounts at their daily cap.
 */
export interface RunDueSchedulesStats {
  processed: number;
  scanned: number;
  blocked: number;
  planGated: number;
  quotaGated: number;
  concurrencyGated: number;
  targetGated: number;
  errors: number;
}

const EMPTY_STATS: RunDueSchedulesStats = {
  processed: 0,
  scanned: 0,
  blocked: 0,
  planGated: 0,
  quotaGated: 0,
  concurrencyGated: 0,
  targetGated: 0,
  errors: 0,
};

/** One full pass: claim whatever is due, process it with bounded
 *  concurrency, and summarize the outcome. Exported directly (not just via
 *  the periodic timer) so the admin cleanup-style "force a run now" pattern
 *  is available if this ever gets a manual trigger endpoint. */
export async function runDueSchedules(): Promise<RunDueSchedulesStats> {
  // The FEATURE_SCHEDULED_SCANS kill switch used to be read in exactly one
  // place, POST /api/v3/schedules, so turning it off in /admin blocked new
  // schedules and left every existing one firing on its normal cadence
  // forever. An operator flipping it to shed load, or because scheduled
  // scanning is hurting a target, got no part of what the switch promises.
  // Claim nothing while it is off: returning empty stats rather than
  // throwing keeps the failure escalator quiet, since a disabled feature is
  // not a failing worker. The resolver caches settings for 30s, so this read
  // costs nothing per tick. ref: AUDIT-012#logic-07
  if (!(await getSetting("FEATURE_SCHEDULED_SCANS"))) {
    return { ...EMPTY_STATS };
  }

  // PAUSE_SCANNING (and MAINTENANCE_MODE, which implies it). Same shape and
  // same reasoning as the flag above, and it has to be here rather than in
  // processSchedule: claiming a due schedule and then declining to scan it
  // would burn the claim and move next_run_at forward, so the pause would
  // quietly eat every schedule that fell inside the window instead of
  // deferring it. Nothing is claimed, so everything due simply runs on the
  // next tick after the pause is lifted.
  const pausedReason = await scanningPausedReason();
  if (pausedReason) {
    return { ...EMPTY_STATS };
  }

  const claimLimit = await getSetting("SCHEDULE_WORKER_CLAIM_LIMIT");
  const bufferMinutes = await resolveClaimBufferMinutes();
  const due = await claimDueSchedules(claimLimit, bufferMinutes);
  if (due.length === 0) {
    return { ...EMPTY_STATS };
  }

  const concurrency = await getSetting("SCHEDULE_WORKER_BATCH_CONCURRENCY");
  const results = await runInBatches(
    due,
    concurrency,
    (schedule) => processSchedule(schedule),
    // Keep the claim alive over the rows still queued behind the running
    // batch. Without this the lease covers only the head of a large claim and
    // the tail gets re-claimed, and re-run, by a later tick. A renewal that
    // fails is logged and the pass continues: losing a lease risks a
    // duplicate run, refusing to scan the rest of the batch guarantees a
    // missed one.
    async (pending) => {
      await renewClaims(
        pending.map((s) => s.id),
        bufferMinutes,
      ).catch((err) => {
        logError(
          "schedules",
          "could not renew the claim on queued schedules",
          err,
          {
            queued: pending.length,
          },
        );
      });
    },
  );

  const count = (outcome: ProcessOutcome["outcome"]) =>
    results.filter((r) => r.outcome === outcome).length;

  // A target whose name did not resolve is a run that found the site down,
  // tallied with the runs, as a scan that found the page unreachable always
  // was. An owner disabled since the claim is tallied with the blocked ones:
  // neither is the worker failing, so neither may feed the escalator.
  return {
    processed: results.length,
    scanned: count("scanned") + count("unreachable"),
    blocked: count("blocked") + count("owner_disabled"),
    planGated: count("plan_gated"),
    quotaGated: count("quota_gated"),
    concurrencyGated: count("concurrency_gated"),
    targetGated: count("target_gated"),
    errors: count("error"),
  };
}

function formatStats(stats: RunDueSchedulesStats): string {
  return (
    `${stats.scanned} run, ${stats.blocked} blocked (unsafe target or disabled account), ` +
    `${stats.planGated} deferred (plan), ${stats.quotaGated} deferred (daily quota), ` +
    `${stats.concurrencyGated} deferred (at capacity), ` +
    `${stats.targetGated} deferred (target rate limit), ${stats.errors} errored ` +
    `(of ${stats.processed} due)`
  );
}

/**
 * Schedule a repeating pass over due scheduled scans. Same pattern as
 * lib/database/cleanup.ts's schedulePeriodicCleanup: an in-process
 * setInterval, unref'd so a pending pass never keeps the process alive on
 * SIGTERM, only fires in a long-lived deployment (Node/Docker/self-hosted --
 * not serverless, a limitation this codebase already accepts for the
 * cleanup job). Returns the timer handle so callers can clearInterval on
 * shutdown; a repeat call cancels any previously scheduled timer first
 * (prevents double-scheduling on hot reload).
 *
 * A tick that finds the previous pass still running returns at once.
 * setInterval does not wait for an async callback, so a pass that outlived
 * the poll interval (any pass with a slow scan in it) had a second one started
 * beside it, and the "SCHEDULE_WORKER_BATCH_CONCURRENCY scans at a time" cap
 * grew by that much again on every tick.
 */
export function schedulePeriodicScheduledScans(
  intervalMs: number = CONFIG_SCHEDULE_WORKER_POLL_INTERVAL_MS,
): NodeJS.Timeout {
  if (workerState.timer) {
    clearInterval(workerState.timer);
  }
  const safeInterval =
    Number.isFinite(intervalMs) && intervalMs > 0
      ? intervalMs
      : CONFIG_SCHEDULE_WORKER_POLL_INTERVAL_MS;

  const escalator = createFailureEscalator("scheduled_scans_worker_failing");
  const tick = async () => {
    if (workerState.passInFlight) return;
    workerState.passInFlight = true;
    try {
      const stats = await runDueSchedules();
      if (stats.processed > 0) {
        console.log(
          `[${APP_NAME}] Scheduled scan worker: ${formatStats(stats)}`,
        );
      }
      // processSchedule catches every per-schedule failure and reports it as
      // `{ outcome: "error" }` rather than rethrowing, so a pass in which
      // 100% of due scans failed still returned normally and used to be
      // recorded as a healthy pass. That reset the escalator's streak to zero
      // on every tick, which meant the "worker is failing" alert could never
      // fire no matter how long the worker had been useless. A pass that
      // processed work, scanned nothing, and errored on everything is a
      // failed pass. ref: AUDIT-012#obs-03
      if (stats.processed > 0 && stats.scanned === 0 && stats.errors > 0) {
        escalator.recordFailure(
          "Every due scheduled scan is failing -- no scheduled scan has run successfully across consecutive worker passes",
        );
      } else {
        escalator.recordSuccess();
      }
    } catch (err) {
      logError("schedules", "scheduled scan worker pass failed", err);
      escalator.recordFailure(
        "The scheduled-scans worker is failing on every pass -- due scheduled scans are not running",
      );
    } finally {
      workerState.passInFlight = false;
    }
  };
  const timer = setInterval(tick, safeInterval);
  timer.unref?.();
  workerState.timer = timer;
  workerState.tick = tick;
  return timer;
}

/** Start a pass now instead of at the next poll. Does nothing while one is
 *  running, or in a process without the worker: the next poll picks it up. */
export function startScheduledPass(): void {
  void workerState.tick?.();
}
