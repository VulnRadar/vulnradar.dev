/**
 * Starting a research run, by hand or on the schedule, and the hourly worker
 * that keeps the schedule.
 *
 * Both paths read the caps from the settings here and hand them to
 * runResearch (run.ts), which never throws and holds one run at a time on the
 * instance. Each run that started ends in one check_research.run_finished
 * audit row, filed under the admin who started it or under the system for a
 * scheduled one.
 *
 * The worker is always armed and wakes every CONFIG_CHECK_RESEARCH_TICK_
 * INTERVAL_MS. With CHECK_RESEARCH_INTERVAL_HOURS at 0 a tick does nothing,
 * which is a healthy tick: the admin Overview only reports it failing when a
 * run it started failed outright or the tick itself threw.
 */
import pool from "@/lib/database/db";
import { createFailureEscalator } from "@/lib/admin/failure-escalation";
import { recordAuditEvent } from "@/lib/audit/record";
import { APP_NAME } from "@/lib/config/constants";
import { CONFIG_CHECK_RESEARCH_TICK_INTERVAL_MS } from "@/lib/config/config-values";
import { getSettings } from "@/lib/config/runtime-config";
import { globalSingleton } from "@/lib/runtime/global-singleton";
import { runResearch, type ResearchCaps, type RunResult } from "./run";

/** The shortest schedule: the advisory databases change about once a day. */
export const MIN_INTERVAL_HOURS = 6;

const HOUR_MS = 60 * 60 * 1000;

/** The caps an admin set, in the shape runResearch takes. */
export async function researchCaps(): Promise<ResearchCaps> {
  const s = await getSettings([
    "CHECK_RESEARCH_DAILY_TOKEN_CAP",
    "CHECK_RESEARCH_MAX_ADVISORIES_PER_RUN",
    "CHECK_RESEARCH_MAX_DRAFTS_PER_RUN",
  ] as const);
  return {
    dailyTokenCap: s.CHECK_RESEARCH_DAILY_TOKEN_CAP,
    maxAdvisories: s.CHECK_RESEARCH_MAX_ADVISORIES_PER_RUN,
    maxDrafts: s.CHECK_RESEARCH_MAX_DRAFTS_PER_RUN,
  };
}

/** The hours between scheduled runs, or null when the schedule is off. */
export function scheduleHours(setting: number): number | null {
  return setting > 0 ? Math.max(MIN_INTERVAL_HOURS, setting) : null;
}

/**
 * When the newest sweep started, scheduled or manual, or null before the
 * first. A "Draft now" run reads no sources, so it does not move the schedule.
 */
export async function lastRunStartedAt(): Promise<Date | null> {
  const { rows } = await pool.query<{ at: Date | string | null }>(
    `SELECT max(started_at) AS at FROM check_research_runs
      WHERE trigger = 'schedule' OR sources <> '{}'::jsonb`,
  );
  return rows[0]?.at ? new Date(rows[0].at) : null;
}

/** When the schedule runs next, or null when it is off. */
export function nextScheduledRun(
  hours: number | null,
  last: Date | null,
  now: Date,
): Date | null {
  if (hours === null) return null;
  if (!last) return now;
  return new Date(Math.max(now.getTime(), last.getTime() + hours * HOUR_MS));
}

/**
 * One run with the current caps, and its audit row once it ends. A run that
 * never started (another holds the lock) writes nothing.
 */
export async function startResearch(
  trigger: "manual" | "schedule",
  actorId: number | null,
): Promise<RunResult> {
  const result = await runResearch({
    trigger,
    actorId,
    caps: await researchCaps(),
  });
  if (!result.ok) return result;

  const { rows } = await pool.query<{ sources: Record<string, unknown> }>(
    "SELECT sources FROM check_research_runs WHERE id = $1",
    [result.runId],
  );
  const failedSources = Object.entries(rows[0]?.sources ?? {})
    .filter(([, report]) => (report as { status?: string })?.status !== "ok")
    .map(([name]) => name);
  await recordAuditEvent({
    event: "check_research.run_finished",
    ...(trigger === "manual" && actorId !== null
      ? { actor: "staff" as const, adminId: actorId }
      : { actor: "system" as const, actorLabel: "check research" }),
    severity:
      result.status === "ok" && failedSources.length === 0 ? "info" : "warning",
    metadata: {
      runId: result.runId,
      trigger,
      status: result.status,
      advisoriesSeen: result.advisoriesSeen,
      draftsCreated: result.draftsCreated,
      proposalsCreated: result.proposalsCreated,
      spent: result.tokensUsed,
      failedSources,
      error: result.errors[0]?.slice(0, 200),
    },
  });
  return result;
}

export type TickOutcome = "off" | "not_due" | RunResult;

/** One pass of the schedule: start a run when it is on and one is due. */
export async function researchTick(
  now: Date = new Date(),
): Promise<TickOutcome> {
  const settings = await getSettings([
    "CHECK_RESEARCH_INTERVAL_HOURS",
  ] as const);
  const hours = scheduleHours(settings.CHECK_RESEARCH_INTERVAL_HOURS);
  if (hours === null) return "off";
  const next = nextScheduledRun(hours, await lastRunStartedAt(), now);
  if (next && next.getTime() > now.getTime()) return "not_due";
  return startResearch("schedule", null);
}

const worker = globalSingleton("vulnradar.check-research.worker", () => ({
  timer: null as NodeJS.Timeout | null,
  ticking: false,
}));

export function schedulePeriodicCheckResearch(
  intervalMs: number = CONFIG_CHECK_RESEARCH_TICK_INTERVAL_MS,
): NodeJS.Timeout {
  if (worker.timer) clearInterval(worker.timer);
  const escalator = createFailureEscalator("check_research_worker_failing");
  worker.timer = setInterval(async () => {
    // A run can outlast an hour; the next tick waits for it rather than
    // queueing behind the run lock.
    if (worker.ticking) return;
    worker.ticking = true;
    try {
      const outcome = await researchTick();
      if (
        typeof outcome === "object" &&
        outcome.ok &&
        outcome.status === "failed"
      ) {
        escalator.recordFailure(
          `A scheduled check research run failed: ${outcome.errors[0] ?? "no source answered"}`,
        );
      } else {
        escalator.recordSuccess();
      }
    } catch (err) {
      console.error(`[${APP_NAME}] Check research worker tick failed:`, err);
      escalator.recordFailure(
        "The check research worker is failing on every tick, so scheduled research has stopped.",
      );
    } finally {
      worker.ticking = false;
    }
  }, intervalMs);
  worker.timer.unref?.();
  return worker.timer;
}

export function stopPeriodicCheckResearch(): void {
  if (worker.timer) {
    clearInterval(worker.timer);
    worker.timer = null;
  }
}
