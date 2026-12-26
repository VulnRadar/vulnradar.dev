import { RUN_NOTES } from "@/lib/scanner/schedule-run-notes";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SCAN_OPTIONS,
  buildSchedulePatch,
  editDraftOf,
  scanOptionsFromQuery,
  scanOptionsOf,
  scheduleStatus,
  type ScheduleRow,
} from "@/components/profile/tabs/developer/schedule-form-utils";

import { devT } from "./_intl";

const statusOf = (r: ScheduleRow) => scheduleStatus(r, devT());

const NOW = new Date("2026-12-06T10:30:00Z");

function row(overrides: Partial<ScheduleRow> = {}): ScheduleRow {
  return {
    id: 5,
    url: "https://example.com",
    frequency: "weekly",
    active: true,
    created_at: "2026-11-01T00:00:00.000Z",
    last_run: null,
    next_run: null,
    preferred_hour_utc: 9,
    preferred_day_of_week: 1,
    preferred_day_of_month: 12,
    user_id: 7,
    team_id: null,
    ...overrides,
  };
}

describe("scheduleStatus", () => {
  it("says nothing for a schedule that has not run or ran fine", () => {
    expect(statusOf(row())).toBeNull();
    expect(statusOf(row({ last_outcome: "scanned" }))).toBeNull();
  });

  it("says in the reader's language what a run that worked left out", () => {
    for (const [key, text] of Object.entries(RUN_NOTES)) {
      const sch = row({ last_outcome: "scanned", last_outcome_reason: text });
      expect(statusOf(sch)?.text).toBe(text);
      expect(scheduleStatus(sch, ((k: string) => k) as never)?.text).toBe(
        `status.${key}`,
      );
    }
  });

  it("shows the worker's sentence for a plan-gated run", () => {
    expect(
      statusOf(
        row({
          frequency: "hourly",
          last_outcome: "plan_gated",
          last_outcome_reason: "Hourly needs Business. Switch to Every 6 hours",
        }),
      ),
    ).toEqual({
      kind: "not-running",
      text: "Not running: Hourly needs Business. Switch to Every 6 hours",
    });
  });

  it("writes its own plan sentence when the worker left no reason", () => {
    expect(
      statusOf(row({ frequency: "hourly", last_outcome: "plan_gated" }))?.text,
    ).toBe(
      "Not running: Hourly needs a higher plan. Switch to a slower cadence",
    );
  });

  it("counts a failure streak, and leaves a single failure uncounted", () => {
    expect(
      statusOf(
        row({
          last_outcome: "failed",
          last_outcome_reason: "site unreachable",
          consecutive_failures: 3,
        }),
      ),
    ).toEqual({
      kind: "failed",
      text: "Last run failed: site unreachable, 3 in a row",
    });
    expect(
      statusOf(
        row({
          last_outcome: "failed",
          last_outcome_reason: "site unreachable",
          consecutive_failures: 1,
        }),
      )?.text,
    ).toBe("Last run failed: site unreachable");
  });

  it("falls back for the other gates and ignores an outcome it does not know", () => {
    expect(statusOf(row({ last_outcome: "quota_gated" }))?.text).toMatch(
      /^Not running: your daily scan allowance/,
    );
    expect(statusOf(row({ last_outcome: "something_new" }))).toBeNull();
    expect(
      statusOf(
        row({ last_outcome: "something_new", last_outcome_reason: "Because" }),
      )?.text,
    ).toBe("Not running: Because");
  });
});

describe("what a schedule scans", () => {
  it("reads a row with no stored options as a private quick scan", () => {
    expect(scanOptionsOf(row({ is_public: null }))).toEqual(
      DEFAULT_SCAN_OPTIONS,
    );
  });

  it("carries the source scan's options from the query, and defaults without them", () => {
    const params: Record<string, string> = {
      schedulePublic: "1",
      scheduleMode: "deep",
      scheduleScanners: "headers, ssl",
      schedulePorts: "1",
      scheduleScreenshot: "1",
    };
    expect(scanOptionsFromQuery((k) => params[k] ?? null)).toEqual({
      isPublic: true,
      mode: "deep",
      scanners: ["headers", "ssl"],
      portScan: true,
      captureScreenshot: true,
      // Never from a link: it deletes results.
      keepLatestOnly: false,
      aiReview: false,
    });
    expect(scanOptionsFromQuery(() => null)).toEqual(DEFAULT_SCAN_OPTIONS);
  });
});

describe("buildSchedulePatch", () => {
  it("sends nothing for a draft nobody touched, in any timezone", () => {
    for (const frequency of ["hourly", "daily", "weekly", "monthly"]) {
      const sch = row({ frequency });
      expect(buildSchedulePatch(sch, editDraftOf(sch, NOW), true, NOW)).toEqual(
        {},
      );
    }
  });

  it("sends the cadence and the time that changed, in UTC", () => {
    const sch = row({ frequency: "weekly" });
    const draft = { ...editDraftOf(sch, NOW), frequency: "daily" };
    const patch = buildSchedulePatch(sch, draft, true, NOW);

    expect(patch.frequency).toBe("daily");
    // Same local hour, so the UTC hour it started with comes back out.
    expect(patch.preferredHourUtc).toBeUndefined();

    const later = { ...draft, hourLocal: (draft.hourLocal + 1) % 24 };
    expect(
      buildSchedulePatch(sch, later, true, NOW).preferredHourUtc,
    ).toBeDefined();
  });

  it("sends no time of day for an hourly cadence", () => {
    const sch = row({ frequency: "daily" });
    const draft = { ...editDraftOf(sch, NOW), frequency: "hourly" };
    expect(buildSchedulePatch(sch, draft, true, NOW)).toEqual({
      frequency: "hourly",
    });
  });

  it("sends the owner's changes to the address, visibility and options", () => {
    const sch = row();
    const draft = editDraftOf(sch, NOW);
    const patch = buildSchedulePatch(
      sch,
      {
        ...draft,
        url: " https://example.org ",
        options: {
          isPublic: true,
          mode: "deep",
          scanners: ["dns"],
          portScan: true,
          captureScreenshot: true,
          keepLatestOnly: true,
          aiReview: true,
        },
      },
      true,
      NOW,
    );
    expect(patch).toEqual({
      url: "https://example.org",
      isPublic: true,
      mode: "deep",
      scanners: ["dns"],
      portScan: true,
      captureScreenshot: true,
      keepLatestOnly: true,
      aiReview: true,
    });
  });

  it("never sends the owner-only fields for a teammate", () => {
    const sch = row();
    const draft = editDraftOf(sch, NOW);
    const patch = buildSchedulePatch(
      sch,
      {
        ...draft,
        url: "https://example.org",
        frequency: "daily",
        options: { ...draft.options, isPublic: true },
      },
      false,
      NOW,
    );
    expect(patch).toEqual({ frequency: "daily" });
  });
});
