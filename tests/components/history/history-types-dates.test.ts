import { describe, expect, it } from "vitest";
import { formatDate } from "@/components/history/history-types";
import {
  formatDate as compareDate,
  formatTime,
} from "@/components/compare/compare-types";

describe("history and compare date formatters", () => {
  it("history rows read date and time, and an invalid date reads Unknown date", () => {
    expect(formatDate("2026-09-16T08:07:00")).toBe("Sep 16, 2026, 08:07 AM");
    expect(formatDate("garbage")).toBe("Unknown date");
  });

  it("compare re-exports the canonical date and time", () => {
    expect(compareDate("2026-09-16T08:07:00")).toBe("Sep 16, 2026");
    expect(formatTime("2026-09-16T08:07:00")).toBe("08:07 AM");
  });
});
