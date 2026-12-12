import { describe, expect, it } from "vitest";
import { createFormatters } from "@/lib/i18n/format";

describe("history and compare dates", () => {
  it("history rows and compare read the date and time from the formatters, in the reader's language", () => {
    const en = createFormatters("en", { timeZone: "UTC" });
    const de = createFormatters("de", { timeZone: "UTC" });
    expect(en.dateTime("2026-09-16T08:07:00Z")).toBe("Sep 16, 2026, 08:07 AM");
    expect(de.dateTime("2026-09-16T08:07:00Z")).toContain("2026");
    expect(de.dateTime("2026-09-16T08:07:00Z")).toContain("16.");
  });

  it("an unreadable date is null, so the caller supplies the words", () => {
    expect(createFormatters("en").dateTime("garbage")).toBeNull();
  });
});
