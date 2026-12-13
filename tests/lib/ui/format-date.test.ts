import { describe, it, expect } from "vitest";
import {
  formatDate,
  formatDateTime,
  formatMonthDay,
  formatTime,
} from "@/lib/ui/format-date";

const ISO = "2026-09-16T08:07:09";

describe("format-date", () => {
  it("formats each shape in en-US", () => {
    expect(formatDate(ISO)).toBe("Sep 16, 2026");
    expect(formatMonthDay(ISO)).toBe("Sep 16");
    expect(formatDateTime(ISO)).toBe("Sep 16, 2026, 08:07 AM");
    expect(formatDateTime(ISO, true)).toBe("Sep 16, 2026, 08:07:09 AM");
    expect(formatTime(ISO)).toBe("08:07 AM");
  });

  it("accepts a Date", () => {
    expect(formatTime(new Date(ISO))).toBe("08:07 AM");
  });

  it("never prints Invalid Date", () => {
    expect(formatDate("nope")).toBe("Unknown date");
    expect(formatDateTime("nope")).toBe("Unknown date");
    expect(formatMonthDay("nope")).toBe("Unknown date");
    expect(formatTime("nope")).toBe("Unknown time");
  });
});
