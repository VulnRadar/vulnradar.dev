/**
 * Shared timing logic for scheduled scans (`scheduled_scans` table).
 *
 * Pure, DB-free, and safe to import from a client component: frequency
 * metadata (interval length and label),
 * deterministic per-schedule jitter, and `computeNextRunAt`, the single
 * place that turns a schedule's frequency + time-of-day preferences into a
 * concrete "run at" instant.
 *
 * Used by both `app/api/v3/schedules/route.ts` (computing the first
 * `next_run_at` at creation) and `lib/scanner/scheduled-scans-worker.ts`
 * (recomputing it after every run), so the two can never compute a
 * schedule's next occurrence differently. Plan-tier *enforcement* (does
 * this user's actual plan clear the bar, accounting for BILLING_ENABLED and
 * staff) lives in `lib/billing/plan-limits.ts`'s `userMeetsScheduleFrequency`
 * instead of here — this module only describes what each frequency means.
 */

export type ScheduleFrequency =
  "hourly" | "6hourly" | "daily" | "weekly" | "monthly";

export interface FrequencyDef {
  /** Cadence, expressed in hours, between two consecutive runs. */
  hours: number;
  label: string;
}

// Which of these a plan may use is its scheduleMinIntervalHours limit
// (weekly on Free, daily on Pro, every 6 hours on Team, hourly on Business):
// a frequency is allowed when its hours are at least that.
export const FREQUENCIES: Record<ScheduleFrequency, FrequencyDef> = {
  hourly: { hours: 1, label: "Hourly" },
  "6hourly": { hours: 6, label: "Every 6 hours" },
  daily: { hours: 24, label: "Daily" },
  weekly: { hours: 24 * 7, label: "Weekly" },
  monthly: { hours: 24 * 30, label: "Monthly" },
};

export const SCHEDULE_FREQUENCIES = Object.keys(
  FREQUENCIES,
) as ScheduleFrequency[];

/** The fastest frequency a plan whose schedules may run every
 *  `minIntervalHours` hours can use. */
export function fastestAllowedFrequency(
  minIntervalHours: number,
): ScheduleFrequency {
  return (
    SCHEDULE_FREQUENCIES.filter(
      (f) => FREQUENCIES[f].hours >= minIntervalHours,
    ).sort((a, b) => FREQUENCIES[a].hours - FREQUENCIES[b].hours)[0] ??
    "monthly"
  );
}

export function isScheduleFrequency(
  value: unknown,
): value is ScheduleFrequency {
  return typeof value === "string" && value in FREQUENCIES;
}

// ─────────────────────────────────────────────────────────────────────────
// Deterministic per-schedule jitter
// ─────────────────────────────────────────────────────────────────────────

/**
 * FNV-1a-style 32-bit hash over the schedule id's decimal string.
 * Deterministic across processes/platforms/runs: the same id always
 * produces the same hash, which is the entire point (jitter must be stable
 * so the same schedule doesn't hop between polling ticks run to run).
 */
function hashScheduleId(id: number): number {
  let h = 0x811c9dc5;
  const s = String(id);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Jitter cap in minutes for a given cadence: up to 25% of the interval,
 * floored at 0 and capped at 59 so even a monthly schedule never drifts by
 * hours. An hourly (60 min) schedule caps at 15 minutes; 6-hourly (360 min)
 * and anything slower caps at the full 59.
 */
export function jitterCapMinutes(intervalHours: number): number {
  const intervalMinutes = intervalHours * 60;
  return Math.max(0, Math.min(59, Math.floor(intervalMinutes / 4)));
}

/**
 * Deterministic 0..capMinutes (inclusive) minute offset derived from the
 * schedule's own id. The same schedule always gets the same offset, so two
 * schedules that would otherwise land on the exact same clean slot (e.g.
 * every "daily, no explicit hour" schedule created with the same default)
 * spread out across the polling window instead of firing in the same tick.
 */
export function jitterMinutesForSchedule(
  scheduleId: number,
  capMinutes: number,
): number {
  if (capMinutes <= 0) return 0;
  return hashScheduleId(scheduleId) % (capMinutes + 1);
}

// ─────────────────────────────────────────────────────────────────────────
// next_run_at computation
// ─────────────────────────────────────────────────────────────────────────

export interface ScheduleTimingPrefs {
  frequency: ScheduleFrequency;
  /** 0-23, UTC. Anchor hour for hourly/6hourly/daily/weekly/monthly alike. */
  preferredHourUtc: number;
  /** 0-6 (Sunday=0), UTC. Only consulted when frequency === "weekly". */
  preferredDayOfWeek: number;
  /** 1-28, UTC. Only consulted when frequency === "monthly". Capped at 28
   *  so every month has that day, no February edge case. */
  preferredDayOfMonth: number;
}

/**
 * The next UTC instant a schedule should run, strictly after `now`.
 *
 * hourly/6hourly/daily all reduce to "the next time-of-day slot after now
 * whose hour is `preferredHourUtc` plus or minus a whole multiple of the
 * interval". For hourly (1h interval) every hour satisfies that, so it is
 * the next top of the hour whatever `preferredHourUtc` is. For 6hourly the
 * anchor only decides the phase: 20 gives 02, 08, 14, 20. weekly/monthly
 * additionally require the day to match. Deterministic per-schedule jitter
 * (see `jitterMinutesForSchedule`) is added on top of whichever slot is found.
 *
 * The search starts from the EARLIEST slot of today's UTC day
 * (`preferredHourUtc % interval`) and walks forward. Starting at
 * `preferredHourUtc` itself and only walking forward looked equivalent, but
 * it skipped every slot before the anchor whenever `now` fell earlier in the
 * day than the anchor: an hourly schedule anchored at 14 that rolled over
 * midnight jumped to 14:00 and lost hours 01 to 13, every day.
 *
 * The jitter is part of the slot being compared with `now`. Added afterwards,
 * a schedule that runs at 10:55 and was resumed or edited at 10:20 found its
 * 10:00 slot already gone and waited a whole interval, so that day never ran.
 */
export function computeNextRunAt(
  scheduleId: number,
  prefs: ScheduleTimingPrefs,
  now: Date = new Date(),
): Date {
  const def = FREQUENCIES[prefs.frequency];
  const hour = ((prefs.preferredHourUtc % 24) + 24) % 24;
  // Sub-daily cadences repeat within the day, so the first slot of the day is
  // the anchor reduced modulo the interval. Daily and slower keep the anchor.
  const startHour = def.hours < 24 ? hour % def.hours : hour;

  const jitter = jitterMinutesForSchedule(
    scheduleId,
    jitterCapMinutes(def.hours),
  );
  const candidate = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      startHour,
      jitter,
      0,
      0,
    ),
  );

  if (prefs.frequency === "weekly") {
    const targetDow = ((prefs.preferredDayOfWeek % 7) + 7) % 7;
    // Bounded: a matching weekday occurs at least once every 7 days.
    while (
      candidate.getTime() <= now.getTime() ||
      candidate.getUTCDay() !== targetDow
    ) {
      candidate.setUTCDate(candidate.getUTCDate() + 1);
    }
  } else if (prefs.frequency === "monthly") {
    const targetDom = Math.min(
      28,
      Math.max(1, Math.trunc(prefs.preferredDayOfMonth) || 1),
    );
    // Bounded: capped at day 28, which exists in every month.
    while (
      candidate.getTime() <= now.getTime() ||
      candidate.getUTCDate() !== targetDom
    ) {
      candidate.setUTCDate(candidate.getUTCDate() + 1);
    }
  } else {
    // hourly / 6hourly / daily.
    while (candidate.getTime() <= now.getTime()) {
      candidate.setUTCHours(candidate.getUTCHours() + def.hours);
    }
  }

  return candidate;
}
