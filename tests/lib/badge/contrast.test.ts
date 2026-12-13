import { describe, expect, it } from "vitest";
import { BRAND } from "@/lib/config/brand";
import { BADGE_PRESETS, BADGE_SIZES, BADGE_STYLES } from "@/lib/badge/options";
import {
  BADGE_LABEL_COLORS,
  BADGE_SHEEN_TOP_OPACITY,
  BADGE_STATE_FILLS,
  BADGE_VALUE_TEXT,
  badgeHasSheen,
  renderBadgeSvg,
  type BadgeState,
} from "@/lib/badge/svg";

/**
 * Every text on a saved badge measures at least 4.5:1 (WCAG AA) against what
 * is behind it, at the lightest point of the sheen where a style has one.
 * The pairs are read from the renderer's own colour exports, and each case
 * also checks the rendered SVG uses them, so a colour cannot change in one
 * place and not the other.
 */
type Rgb = [number, number, number];

function hex(color: string): Rgb {
  let h = color.replace("#", "");
  if (h.length === 3) h = [...h].map((c) => c + c).join("");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
}

/** `top` painted over `base` at `alpha`. */
const over = (base: Rgb, top: Rgb, alpha: number): Rgb =>
  base.map((c, i) => c * (1 - alpha) + top[i] * alpha) as Rgb;

function luminance([r, g, b]: Rgb): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
/** The black overlay at the bottom of the sheen, its darkest point. */
const SHEEN_BOTTOM_OPACITY = 0.15;
const STATES = Object.keys(BADGE_STATE_FILLS) as BadgeState[];
const STATUS_OF: Record<BadgeState, "safe" | "caution" | "unsafe" | null> = {
  safe: "safe",
  caution: "caution",
  unsafe: "unsafe",
  neutral: null,
};

const CASES = BADGE_STYLES.flatMap((style) =>
  BADGE_SIZES.filter(
    (size) => !(style === "compact" && size === "large"),
  ).flatMap((size) =>
    // auto is light, and dark under the media query: both are measured.
    (["dark", "light", "auto-light", "auto-dark"] as const).flatMap((branch) =>
      STATES.map((state) => ({ style, size, branch, state })),
    ),
  ),
);

describe("saved badge contrast", () => {
  it.each(CASES)(
    "$style $size $branch $state: every text is 4.5:1 or better",
    ({ style, size, branch, state }) => {
      const theme =
        branch === "dark" || branch === "light" ? branch : ("auto" as const);
      const label =
        BADGE_LABEL_COLORS[branch.endsWith("dark") ? "dark" : "light"];
      const sheen = badgeHasSheen(style);
      // White text is weakest at the sheen's light top, the light label's
      // dark text at its dark bottom: both ends are measured.
      const ends = (bg: string): Rgb[] =>
        sheen
          ? [
              over(hex(bg), WHITE, BADGE_SHEEN_TOP_OPACITY),
              over(hex(bg), BLACK, SHEEN_BOTTOM_OPACITY),
            ]
          : [hex(bg)];
      const fill = BADGE_STATE_FILLS[state];

      const pairs: [string, string, string][] =
        style === "minimal"
          ? [
              ["label", BADGE_VALUE_TEXT, fill],
              ["value", BADGE_VALUE_TEXT, fill],
            ]
          : [
              ["label", label.text, label.bg],
              ["value", BADGE_VALUE_TEXT, fill],
            ];
      for (const [which, text, bg] of pairs) {
        for (const behind of ends(bg)) {
          expect(
            contrast(hex(text), behind),
            `${which} ${text} on ${bg}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }

      const svg = renderBadgeSvg(
        { ...BADGE_PRESETS["grade-date"], style, size, theme },
        {
          status: STATUS_OF[state],
          grade: "B",
          scannedAt: "2026-11-29T12:00:00Z",
          dangerScore: 5,
          checksRun: 312,
          host: "example.com",
        },
      );
      for (const [, text, bg] of pairs) {
        expect(svg).toContain(bg);
        expect(svg).toContain(text);
      }
      if (sheen) {
        expect(svg).toContain(`stop-opacity="${BADGE_SHEEN_TOP_OPACITY}"`);
        expect(svg).toContain(
          `stop-opacity="${String(SHEEN_BOTTOM_OPACITY).replace(/^0/, "")}"`,
        );
      }
    },
  );

  it("measures the accessible fills at the values the plan recorded", () => {
    const sheen = (c: string) => over(hex(c), WHITE, BADGE_SHEEN_TOP_OPACITY);
    expect(contrast(WHITE, hex(BADGE_STATE_FILLS.safe))).toBeCloseTo(5.48, 1);
    expect(contrast(WHITE, sheen(BADGE_STATE_FILLS.safe))).toBeCloseTo(4.53, 1);
    expect(contrast(WHITE, sheen(BADGE_STATE_FILLS.neutral))).toBeGreaterThan(
      5.7,
    );
    // Why the neutral is not the legacy grey: under the sheen it fails.
    expect(contrast(WHITE, sheen("#6b7280"))).toBeLessThan(4.5);
  });
});

describe("legacy badge fills: the documented exception (decision B2)", () => {
  // Every badge embedded before options keeps its colour, white text on these
  // fills measuring under 4.5:1. Saving any option set moves it to the
  // accessible fills above.
  it.each([
    ["safe", BRAND.success, 2.28],
    ["caution", BRAND.severity.medium, 1.98],
    ["unsafe", BRAND.severity.critical, 3.76],
  ])("%s %s measures %f:1 under white", (_state, fill, measured) => {
    const ratio = contrast(WHITE, hex(fill));
    expect(ratio).toBeCloseTo(measured, 1);
    expect(ratio).toBeLessThan(4.5);
  });
});
