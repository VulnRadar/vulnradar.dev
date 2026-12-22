/**
 * Severity text on its own tint, and the chart ramp (ux-a11y-12, ux-design-16).
 *
 * A severity badge paints text in --severity-* over the same colour at an
 * alpha, over whatever surface it sits on. That is three surfaces and two
 * themes per severity; each must hold 4.5:1. The alphas are read from
 * severity-badge.tsx and the colours from app/globals.css, so retuning either
 * moves this test and not a reader.
 */
import { describe, expect, it } from "vitest";
import {
  THEMES,
  contrast,
  luminance,
  over,
  read,
  rgbToken,
  token,
  type Theme,
} from "./_contrast";

const BADGE = read("components/scanner/severity-badge.tsx");
const SURFACES = ["background", "card", "muted"] as const;
const LEVELS = ["critical", "high", "medium", "low"] as const;

function surfaceAlpha(level: string): number {
  const m = BADGE.match(
    new RegExp(
      `surface:\\s*"bg-\\[hsl\\(var\\(--severity-${level}\\)\\)\\]/(\\d+)"`,
    ),
  );
  if (!m) throw new Error(`no surface alpha for ${level}`);
  return Number(m[1]) / 100;
}

describe("severity badge text on its own tint", () => {
  it("critical and high use /10, medium and low /8", () => {
    expect(surfaceAlpha("critical")).toBe(0.1);
    expect(surfaceAlpha("high")).toBe(0.1);
    expect(surfaceAlpha("medium")).toBe(0.08);
    expect(surfaceAlpha("low")).toBe(0.08);
  });

  for (const theme of THEMES) {
    for (const level of LEVELS) {
      for (const surface of SURFACES) {
        it(`${theme}: ${level} over ${surface} is at least 4.5:1`, () => {
          const colour = rgbToken(theme, `severity-${level}`);
          const base = rgbToken(theme, surface);
          const tinted = over(colour, base, surfaceAlpha(level));
          expect(contrast(colour, tinted)).toBeGreaterThanOrEqual(4.5);
        });
      }
    }
  }
});

describe("info severity text on the muted pill", () => {
  // The info pill (SEO check pages, /compare) is --severity-info on --muted,
  // with no tint of its own. Dark was 4.19:1 there.
  it.each(THEMES)("%s: at least 4.5:1", (theme) => {
    expect(
      contrast(rgbToken(theme, "severity-info"), rgbToken(theme, "muted")),
    ).toBeGreaterThanOrEqual(4.5);
  });
});

describe("severity levels stay apart in lightness", () => {
  // Critical and high once had the same luminance on the dark theme (1.01:1
  // between them), so only hue told them apart.
  const MIN_STEP = 1.3;
  const ORDER = [...LEVELS];

  it("dark: adjacent severities differ in luminance", () => {
    for (let i = 0; i < ORDER.length - 1; i++) {
      const [a, b] = [ORDER[i], ORDER[i + 1]].map((l) =>
        luminance(rgbToken("dark", `severity-${l}`)),
      );
      const [hi, lo] = [Math.max(a, b), Math.min(a, b)];
      expect(
        (hi + 0.05) / (lo + 0.05),
        `${ORDER[i]} vs ${ORDER[i + 1]}`,
      ).toBeGreaterThanOrEqual(MIN_STEP);
    }
  });
});

describe("--warning on its own tint", () => {
  // InlineAlert paints warning text and icon at /10, the watch cards at /8.
  for (const alpha of [0.08, 0.1]) {
    for (const surface of SURFACES) {
      it(`light: --warning over its ${alpha} tint on ${surface} is at least 4.5:1`, () => {
        const colour = rgbToken("light", "warning");
        const tinted = over(colour, rgbToken("light", surface), alpha);
        expect(contrast(colour, tinted)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});

describe("--primary-text", () => {
  it.each(THEMES)("%s: clears 4.5:1 on background, card and muted", (theme) => {
    const text = rgbToken(theme, "primary-text");
    for (const surface of SURFACES) {
      expect(contrast(text, rgbToken(theme, surface))).toBeGreaterThanOrEqual(
        4.5,
      );
    }
  });
});

describe("the chart ramp", () => {
  const CHART = /^\s*--chart-(\d+):/gm;

  it.each(THEMES)(
    "%s: no chart hue sits in the 170 to 200 cyan band",
    (theme) => {
      const ids = [...THEME_CSS(theme).matchAll(CHART)].map((m) => m[1]);
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids) {
        const [h] = token(theme, `chart-${id}`);
        expect(h < 170 || h > 200, `--chart-${id} is ${h}deg`).toBe(true);
      }
    },
  );

  it("tailwind exposes only the chart tokens that exist", () => {
    const cfg = read("tailwind.config.mjs");
    const css = read("app/globals.css");
    for (const m of cfg.matchAll(/hsl\(var\(--chart-(\d+)\)\)/g)) {
      expect(css).toMatch(new RegExp(`^\\s*--chart-${m[1]}:`, "m"));
    }
  });
});

function THEME_CSS(theme: Theme): string {
  const css = read("app/globals.css");
  const dark = css.indexOf("\n  .dark {");
  return theme === "light" ? css.slice(0, dark) : css.slice(dark);
}
