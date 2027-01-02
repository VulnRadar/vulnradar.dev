import { describe, expect, it } from "vitest";
import {
  BADGE_DATE_FORMATS,
  BADGE_LABELS,
  BADGE_PARTS,
  BADGE_PRESETS,
  BADGE_SIZES,
  BADGE_STYLES,
  BADGE_THEMES,
  presetOf,
  parseBadgeOptions,
} from "@/lib/badge/options";

/**
 * The option set is the trust boundary between the builder and every embed:
 * whatever this accepts is stored and drawn on other people's pages.
 */
const VALID = {
  v: 1,
  label: "secured",
  parts: ["grade", "date"],
  date: "short",
  style: "classic",
  size: "default",
  theme: "dark",
};

const LISTS: Record<string, readonly string[]> = {
  label: BADGE_LABELS,
  date: BADGE_DATE_FORMATS,
  style: BADGE_STYLES,
  size: BADGE_SIZES,
  theme: BADGE_THEMES,
};

describe("parseBadgeOptions", () => {
  it.each(Object.entries(LISTS))(
    "accepts every %s in its list",
    (key, list) => {
      for (const value of list) {
        // compact with large is refused on its own, below.
        const size =
          key === "style" && value === "compact" ? "default" : "large";
        const input = { ...VALID, size, [key]: value };
        const parsed = parseBadgeOptions(input);
        expect(parsed.ok, `${key}=${value}`).toBe(true);
      }
    },
  );

  it("holds the baseline label to the grade and the date", () => {
    const baseline = { ...VALID, label: "baseline" };
    expect(parseBadgeOptions(baseline).ok).toBe(true);
    for (const parts of [["grade"], ["grade", "date", "risk"], ["status"]])
      expect(parseBadgeOptions({ ...baseline, parts }).ok).toBe(false);
  });

  it("accepts every part", () => {
    for (const part of BADGE_PARTS) {
      expect(parseBadgeOptions({ ...VALID, parts: [part] }).ok, part).toBe(
        true,
      );
    }
    expect(parseBadgeOptions({ ...VALID, parts: [...BADGE_PARTS] }).ok).toBe(
      true,
    );
  });

  it.each(Object.keys(LISTS))("refuses a %s outside its list", (key) => {
    for (const value of ["other", "", 1, null, ["dark"], { a: 1 }, true]) {
      expect(parseBadgeOptions({ ...VALID, [key]: value }).ok).toBe(false);
    }
  });

  it("refuses any version but 1", () => {
    for (const v of [0, 2, "1", null]) {
      expect(parseBadgeOptions({ ...VALID, v }).ok).toBe(false);
    }
  });

  it("refuses an unknown key and a missing key", () => {
    const extra = parseBadgeOptions({ ...VALID, color: "#f00" });
    expect(extra).toEqual({ ok: false, error: 'Unknown option "color"' });
    for (const key of Object.keys(VALID)) {
      const missing: Record<string, unknown> = { ...VALID };
      delete missing[key];
      expect(parseBadgeOptions(missing).ok, key).toBe(false);
    }
  });

  it("refuses an empty, repeated, unknown or oversized parts list", () => {
    for (const parts of [
      [],
      ["grade", "grade"],
      ["grade", "score"],
      "grade",
      [...BADGE_PARTS, "status"],
      null,
    ]) {
      expect(parseBadgeOptions({ ...VALID, parts }).ok).toBe(false);
    }
  });

  it("refuses the compact style at the large size", () => {
    const parsed = parseBadgeOptions({
      ...VALID,
      style: "compact",
      size: "large",
    });
    expect(parsed.ok).toBe(false);
  });

  it("refuses anything that is not a plain object", () => {
    for (const input of [null, undefined, "x", 1, [VALID], true]) {
      expect(parseBadgeOptions(input).ok).toBe(false);
    }
  });

  it("returns every key in a fixed order and the parts in the drawing order", () => {
    const parsed = parseBadgeOptions({
      theme: "auto",
      size: "large",
      style: "flat",
      date: "iso",
      parts: ["checks", "date", "status"],
      label: "host",
      v: 1,
    });

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(JSON.stringify(parsed.options)).toBe(
      '{"v":1,"label":"host","parts":["status","date","checks"],"date":"iso","style":"flat","size":"large","theme":"auto"}',
    );
  });
});

describe("presets", () => {
  it("are valid option sets that parse to themselves", () => {
    for (const preset of Object.values(BADGE_PRESETS)) {
      const parsed = parseBadgeOptions(preset);
      expect(parsed).toEqual({ ok: true, options: preset });
    }
  });

  it("names both presets and calls anything else custom", () => {
    expect(presetOf(BADGE_PRESETS["grade-date"])).toBe("grade-date");
    expect(presetOf(BADGE_PRESETS.status)).toBe("status");
    expect(presetOf({ ...BADGE_PRESETS.status, theme: "light" })).toBe(
      "custom",
    );
    expect(presetOf({ ...BADGE_PRESETS.status, parts: ["grade"] })).toBe(
      "custom",
    );
  });

  it("keeps the grade and date preset as the badge since 3.8.0", () => {
    expect(BADGE_PRESETS["grade-date"].parts).toEqual(["grade", "date"]);
    expect(BADGE_PRESETS.status.parts).toEqual(["status"]);
  });
});
