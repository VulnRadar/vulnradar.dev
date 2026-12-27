import { describe, it, expect } from "vitest";
import {
  FREQUENCIES,
  SCHEDULE_FREQUENCIES,
  fastestAllowedFrequency,
  isScheduleFrequency,
  jitterCapMinutes,
  jitterMinutesForSchedule,
  computeNextRunAt,
} from "@/lib/scanner/schedule-timing";

describe("FREQUENCIES / isScheduleFrequency", () => {
  it("declares all five frequencies with hours matching their cadence", () => {
    expect(FREQUENCIES.hourly.hours).toBe(1);
    expect(FREQUENCIES["6hourly"].hours).toBe(6);
    expect(FREQUENCIES.daily.hours).toBe(24);
    expect(FREQUENCIES.weekly.hours).toBe(24 * 7);
    expect(FREQUENCIES.monthly.hours).toBe(24 * 30);
  });

  it("carries no plan gate of its own: a plan's scheduleMinIntervalHours decides", () => {
    for (const freq of SCHEDULE_FREQUENCIES) {
      expect(FREQUENCIES[freq]).not.toHaveProperty("minPlan");
    }
  });

  it("fastestAllowedFrequency picks the shortest frequency at or above the interval", () => {
    expect(fastestAllowedFrequency(1)).toBe("hourly");
    expect(fastestAllowedFrequency(6)).toBe("6hourly");
    expect(fastestAllowedFrequency(24)).toBe("daily");
    expect(fastestAllowedFrequency(168)).toBe("weekly");
    expect(fastestAllowedFrequency(2)).toBe("6hourly");
    expect(fastestAllowedFrequency(1000)).toBe("monthly");
  });

  it("SCHEDULE_FREQUENCIES lists exactly the FREQUENCIES keys", () => {
    expect(SCHEDULE_FREQUENCIES.sort()).toEqual(
      Object.keys(FREQUENCIES).sort(),
    );
  });

  it("accepts every real frequency and rejects garbage", () => {
    for (const freq of SCHEDULE_FREQUENCIES) {
      expect(isScheduleFrequency(freq)).toBe(true);
    }
    expect(isScheduleFrequency("biweekly")).toBe(false);
    expect(isScheduleFrequency(null)).toBe(false);
    expect(isScheduleFrequency(42)).toBe(false);
  });
});

describe("jitterCapMinutes", () => {
  it("caps hourly (60 min interval) at a quarter of the interval", () => {
    expect(jitterCapMinutes(1)).toBe(15);
  });

  it("caps everything 6-hourly and slower at 59 minutes", () => {
    expect(jitterCapMinutes(6)).toBe(59);
    expect(jitterCapMinutes(24)).toBe(59);
    expect(jitterCapMinutes(24 * 7)).toBe(59);
    expect(jitterCapMinutes(24 * 30)).toBe(59);
  });

  it("never returns a negative cap", () => {
    expect(jitterCapMinutes(0)).toBe(0);
  });
});

describe("jitterMinutesForSchedule (determinism)", () => {
  it("is a pure function of the schedule id: same id always yields the same offset", () => {
    for (const id of [1, 2, 42, 1000, 999999]) {
      const first = jitterMinutesForSchedule(id, 59);
      const second = jitterMinutesForSchedule(id, 59);
      const third = jitterMinutesForSchedule(id, 59);
      expect(second).toBe(first);
      expect(third).toBe(first);
    }
  });

  it("stays within [0, capMinutes] inclusive across a wide range of ids", () => {
    for (let id = 1; id <= 500; id++) {
      const jitter = jitterMinutesForSchedule(id, 14);
      expect(jitter).toBeGreaterThanOrEqual(0);
      expect(jitter).toBeLessThanOrEqual(14);
    }
  });

  it("returns 0 whenever the cap is 0 or negative, for any id", () => {
    expect(jitterMinutesForSchedule(1, 0)).toBe(0);
    expect(jitterMinutesForSchedule(12345, 0)).toBe(0);
    expect(jitterMinutesForSchedule(7, -5)).toBe(0);
  });

  it("spreads different ids across more than one offset (not a constant function)", () => {
    const offsets = new Set(
      Array.from({ length: 50 }, (_, i) => jitterMinutesForSchedule(i + 1, 59)),
    );
    // With 50 ids over a 0-59 range, a real hash should produce well more
    // than one distinct value -- guards against an accidental `return 0`
    // or a hash that collapses to a single bucket.
    expect(offsets.size).toBeGreaterThan(5);
  });
});

describe("computeNextRunAt", () => {
  // Fixed reference instant: Wednesday 2026-08-12T10:00:00Z.
  const now = new Date("2026-08-12T10:00:00.000Z");

  it("hourly always lands on its own minute of the next hour, regardless of preferredHourUtc", () => {
    const next = computeNextRunAt(
      1,
      {
        frequency: "hourly",
        preferredHourUtc: 5, // irrelevant for hourly
        preferredDayOfWeek: 1,
        preferredDayOfMonth: 1,
      },
      now,
    );
    expect(next.getTime()).toBeGreaterThan(now.getTime());
    // This schedule's own minute (0-15 for a 60-min interval) is still ahead
    // at 10:00, so it runs in this hour, not the next one.
    const minute = jitterMinutesForSchedule(1, 15);
    expect(minute).toBeGreaterThan(0);
    expect(next.toISOString()).toBe(
      new Date(Date.UTC(2026, 7, 12, 10, minute)).toISOString(),
    );
  });

  it("6hourly steps forward in 6-hour multiples of preferredHourUtc", () => {
    const next = computeNextRunAt(
      2,
      {
        frequency: "6hourly",
        preferredHourUtc: 2, // 2, 8, 14, 20
        preferredDayOfWeek: 1,
        preferredDayOfMonth: 1,
      },
      now,
    );
    // now is 10:00; next slot >= now among {2,8,14,20} is 14:00.
    expect(next.getUTCHours()).toBeGreaterThanOrEqual(14);
    expect(next.getTime()).toBeGreaterThan(now.getTime());
  });

  // The anchor used to be the first slot searched, and the search only walks
  // forward, so a `now` earlier in the UTC day than the anchor returned the
  // anchor itself and skipped every slot before it. The cases above all use an
  // anchor EARLIER than now, which is the one shape that cannot show it.
  describe("sub-daily schedules whose anchor hour is later than now", () => {
    const early = new Date("2026-08-12T00:05:00.000Z");

    it("hourly anchored at 14 runs within the hour at 00:05, not at 14:00", () => {
      const next = computeNextRunAt(
        1,
        {
          frequency: "hourly",
          preferredHourUtc: 14,
          preferredDayOfWeek: 1,
          preferredDayOfMonth: 1,
        },
        early,
      );
      expect(next.getTime()).toBeGreaterThan(early.getTime());
      expect(next.getTime() - early.getTime()).toBeLessThanOrEqual(60 * 60_000);
    });

    it("hourly anchored at 23 still runs hourly at 02:30", () => {
      const next = computeNextRunAt(
        1,
        {
          frequency: "hourly",
          preferredHourUtc: 23,
          preferredDayOfWeek: 1,
          preferredDayOfMonth: 1,
        },
        new Date("2026-08-12T02:30:00.000Z"),
      );
      expect(next.getUTCHours()).toBe(3);
    });

    it("6hourly anchored at 20 keeps the 02/08/14/20 phase, so 00:05 goes to 02", () => {
      const next = computeNextRunAt(
        2,
        {
          frequency: "6hourly",
          preferredHourUtc: 20,
          preferredDayOfWeek: 1,
          preferredDayOfMonth: 1,
        },
        early,
      );
      expect(next.getUTCDate()).toBe(12);
      expect(next.getUTCHours()).toBe(2);
    });

    it("6hourly anchored at 14 goes from 03:00 to 08, the slot before its anchor", () => {
      const next = computeNextRunAt(
        2,
        {
          frequency: "6hourly",
          preferredHourUtc: 14,
          preferredDayOfWeek: 1,
          preferredDayOfMonth: 1,
        },
        new Date("2026-08-12T03:00:00.000Z"),
      );
      expect(next.getUTCHours()).toBe(8);
    });

    it("6hourly anchored at 5 runs at 05, 11, 17, 23", () => {
      const next = computeNextRunAt(
        2,
        {
          frequency: "6hourly",
          preferredHourUtc: 5,
          preferredDayOfWeek: 1,
          preferredDayOfMonth: 1,
        },
        now,
      );
      // now is 10:00 and the slots are {5, 11, 17, 23}.
      expect(next.getUTCHours()).toBe(11);
    });

    it("a schedule that reschedules from each run never skips a slot, for every anchor hour", () => {
      // The worker recomputes with `now` = the run time after every run, so
      // walking the function through its own output is the real cadence.
      for (const frequency of ["hourly", "6hourly"] as const) {
        const intervalMs = FREQUENCIES[frequency].hours * 60 * 60 * 1000;
        for (let anchor = 0; anchor < 24; anchor++) {
          let at = new Date("2026-08-12T00:05:00.000Z");
          const hoursSeen = new Set<number>();
          for (let run = 0; run < 48; run++) {
            const next = computeNextRunAt(
              17,
              {
                frequency,
                preferredHourUtc: anchor,
                preferredDayOfWeek: 1,
                preferredDayOfMonth: 1,
              },
              at,
            );
            // Same schedule id, same jitter: consecutive runs are exactly one
            // interval apart, never a longer jump.
            if (run > 0) {
              expect(next.getTime() - at.getTime()).toBe(intervalMs);
            }
            hoursSeen.add(next.getUTCHours());
            at = next;
          }
          expect(hoursSeen.size).toBe(24 / FREQUENCIES[frequency].hours);
        }
      }
    });
  });

  it("daily lands on the next occurrence of preferredHourUtc, today if it hasn't passed yet", () => {
    const next = computeNextRunAt(
      3,
      {
        frequency: "daily",
        preferredHourUtc: 23,
        preferredDayOfWeek: 1,
        preferredDayOfMonth: 1,
      },
      now,
    );
    expect(next.getUTCDate()).toBe(now.getUTCDate());
    expect(next.getUTCHours()).toBe(23);
  });

  it("daily rolls to tomorrow when preferredHourUtc has already passed today", () => {
    const next = computeNextRunAt(
      4,
      {
        frequency: "daily",
        preferredHourUtc: 3,
        preferredDayOfWeek: 1,
        preferredDayOfMonth: 1,
      },
      now,
    );
    expect(next.getUTCDate()).toBe(now.getUTCDate() + 1);
    expect(next.getUTCHours()).toBe(3);
  });

  it("weekly lands on the next occurrence of preferredDayOfWeek at preferredHourUtc", () => {
    // now is Wednesday (getUTCDay() === 3). Ask for Friday (5) at 09:00.
    const next = computeNextRunAt(
      5,
      {
        frequency: "weekly",
        preferredHourUtc: 9,
        preferredDayOfWeek: 5,
        preferredDayOfMonth: 1,
      },
      now,
    );
    expect(next.getUTCDay()).toBe(5);
    expect(next.getUTCHours()).toBe(9);
    expect(next.getTime()).toBeGreaterThan(now.getTime());
    // Wednesday -> Friday is 2 days away.
    const daysAhead = Math.round(
      (next.getTime() - now.getTime()) / (24 * 60 * 60 * 1000),
    );
    expect(daysAhead).toBeGreaterThanOrEqual(1);
    expect(daysAhead).toBeLessThanOrEqual(2);
  });

  it("weekly wraps to next week when the target day/hour already passed this week", () => {
    // Ask for Wednesday (today) at 08:00 -- already passed (now is 10:00).
    const next = computeNextRunAt(
      6,
      {
        frequency: "weekly",
        preferredHourUtc: 8,
        preferredDayOfWeek: 3,
        preferredDayOfMonth: 1,
      },
      now,
    );
    expect(next.getUTCDay()).toBe(3);
    const daysAhead = Math.round(
      (next.getTime() - now.getTime()) / (24 * 60 * 60 * 1000),
    );
    expect(daysAhead).toBeGreaterThanOrEqual(6);
    expect(daysAhead).toBeLessThanOrEqual(7);
  });

  it("monthly lands on preferredDayOfMonth at preferredHourUtc, capped at 28", () => {
    const next = computeNextRunAt(
      7,
      {
        frequency: "monthly",
        preferredHourUtc: 12,
        preferredDayOfWeek: 1,
        preferredDayOfMonth: 28,
      },
      now,
    );
    expect(next.getUTCDate()).toBe(28);
    expect(next.getUTCHours()).toBe(12);
    expect(next.getTime()).toBeGreaterThan(now.getTime());
  });

  it("monthly treats an out-of-range preferredDayOfMonth as day 28, never crashing", () => {
    const next = computeNextRunAt(
      8,
      {
        frequency: "monthly",
        preferredHourUtc: 0,
        preferredDayOfWeek: 1,
        preferredDayOfMonth: 99,
      },
      now,
    );
    expect(next.getUTCDate()).toBe(28);
  });

  it("always returns an instant strictly after `now`", () => {
    for (const frequency of SCHEDULE_FREQUENCIES) {
      const next = computeNextRunAt(
        99,
        {
          frequency,
          preferredHourUtc: now.getUTCHours(),
          preferredDayOfWeek: now.getUTCDay(),
          preferredDayOfMonth: now.getUTCDate(),
        },
        now,
      );
      expect(next.getTime()).toBeGreaterThan(now.getTime());
    }
  });

  it("is deterministic: same schedule id + prefs + now always produces the same instant", () => {
    const prefs = {
      frequency: "daily" as const,
      preferredHourUtc: 14,
      preferredDayOfWeek: 1,
      preferredDayOfMonth: 1,
    };
    const a = computeNextRunAt(123, prefs, now);
    const b = computeNextRunAt(123, prefs, now);
    expect(a.getTime()).toBe(b.getTime());
  });

  it("different schedule ids with identical prefs can land in different minutes (jitter applied)", () => {
    const prefs = {
      frequency: "daily" as const,
      preferredHourUtc: 14,
      preferredDayOfWeek: 1,
      preferredDayOfMonth: 1,
    };
    const times = new Set(
      Array.from({ length: 30 }, (_, i) =>
        computeNextRunAt(i + 1, prefs, now).getTime(),
      ),
    );
    expect(times.size).toBeGreaterThan(1);
  });
});

describe("computeNextRunAt inside a schedule's own offset", () => {
  it("still runs today when asked after the hour but before its minute", () => {
    const prefs = {
      frequency: "daily" as const,
      preferredHourUtc: 10,
      preferredDayOfWeek: 0,
      preferredDayOfMonth: 1,
    };
    const id = Array.from({ length: 200 }, (_, i) => i + 1).find(
      (n) => jitterMinutesForSchedule(n, 59) > 30,
    )!;
    const slot = Date.UTC(2026, 11, 27, 10, jitterMinutesForSchedule(id, 59));

    const at = (ms: number) => computeNextRunAt(id, prefs, new Date(ms));

    expect(at(Date.UTC(2026, 11, 27, 10, 20)).getTime()).toBe(slot);
    // Once it has run, the next one is tomorrow's.
    expect(at(slot).getTime()).toBe(slot + 24 * 60 * 60 * 1000);
  });
});
