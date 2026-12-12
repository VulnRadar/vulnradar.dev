/**
 * A remediation due date is a date, not an instant.
 *
 * due_at is a TIMESTAMPTZ and the date picker sends "2026-12-01", stored as
 * midnight UTC. Read back in local time that was Nov 30 for anyone west of
 * Greenwich, on the card, in the edit dialog after a reload, and in the overdue
 * badge, which came on a day early. Every test here runs under a forced zone
 * west of UTC and one east of it.
 */
import { afterEach, describe, expect, it } from "vitest";
import { createFormatters } from "@/lib/i18n/format";
import {
  dueDateAsLocalDay,
  isOverdue,
  localDateString,
  toDateInputValue,
} from "@/components/scanner/due-date";

const ZONES = ["America/Chicago", "Pacific/Auckland", "UTC"] as const;
const original = process.env.TZ;

afterEach(() => {
  if (original === undefined) delete process.env.TZ;
  else process.env.TZ = original;
});

/** What the server stores and returns for a picked 2026-12-01. */
const STORED = "2026-12-01T00:00:00.000Z";

describe.each(ZONES)("in %s", (zone) => {
  const inZone = () => {
    process.env.TZ = zone;
  };

  it("reads a stored date back as the date that was picked", () => {
    inZone();
    expect(toDateInputValue(STORED)).toBe("2026-12-01");
  });

  it("round-trips: pick, store, reload, pick again", () => {
    inZone();
    const picked = "2026-12-01";
    // The server stores what the browser sent, as midnight UTC.
    const stored = new Date(picked).toISOString();
    expect(toDateInputValue(stored)).toBe(picked);
  });

  it("shows the picked day on the card, not the day before", () => {
    inZone();
    expect(
      // The formatter keeps one Intl instance per zone, so the zone under test is
      // named rather than read from the runtime after it changed.
      createFormatters("en", { timeZone: process.env.TZ }).date(
        dueDateAsLocalDay(toDateInputValue(STORED)),
      ),
    ).toBe("Dec 1, 2026");
  });

  it("is not overdue on its own day, whatever time it is there", () => {
    inZone();
    // 08:00 on Dec 1 in the reader's own zone.
    const today = new Date(2026, 11, 1, 8, 0, 0);
    expect(localDateString(today)).toBe("2026-12-01");
    expect(isOverdue(STORED, "open", today)).toBe(false);
  });

  it("is overdue from the next day", () => {
    inZone();
    expect(isOverdue(STORED, "open", new Date(2026, 11, 2, 0, 5, 0))).toBe(
      true,
    );
  });

  it("is not overdue the evening before, which is when west of UTC used to flip it", () => {
    inZone();
    expect(isOverdue(STORED, "open", new Date(2026, 10, 30, 20, 0, 0))).toBe(
      false,
    );
  });
});

describe("isOverdue", () => {
  const LATER = new Date(2027, 0, 1, 12, 0, 0);

  it("only nags about work that is still open", () => {
    expect(isOverdue(STORED, "in_progress", LATER)).toBe(true);
    for (const done of ["fixed", "accepted_risk", "wont_fix"]) {
      expect(isOverdue(STORED, done, LATER)).toBe(false);
    }
  });

  it("is false for no date or an unreadable one", () => {
    expect(isOverdue(null, "open", LATER)).toBe(false);
    expect(isOverdue(undefined, "open", LATER)).toBe(false);
    expect(isOverdue("not a date", "open", LATER)).toBe(false);
  });

  it("reads a date-input value the same as the stored instant", () => {
    expect(isOverdue("2026-12-01", "open", LATER)).toBe(true);
    expect(isOverdue("2027-01-02", "open", LATER)).toBe(false);
  });
});

describe("toDateInputValue", () => {
  it("is empty for nothing or for garbage", () => {
    expect(toDateInputValue(null)).toBe("");
    expect(toDateInputValue(undefined)).toBe("");
    expect(toDateInputValue("")).toBe("");
    expect(toDateInputValue("soon")).toBe("");
  });

  it("takes the UTC date of a full timestamp with an offset", () => {
    process.env.TZ = "America/Chicago";
    expect(toDateInputValue("2026-12-01T23:30:00-06:00")).toBe("2026-12-02");
  });
});
