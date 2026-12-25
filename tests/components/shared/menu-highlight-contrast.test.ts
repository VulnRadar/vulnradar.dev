/**
 * The highlighted row of a menu or select (ux-a11y-7).
 *
 * Radix moves DOM focus to the active row, and the global focus ring skips
 * every [data-radix-collection-item], so the highlight IS the focus
 * indicator. Its fill alone measured 1.17:1 over --popover in the light theme
 * and 1.59:1 in the dark one. The fix is an inset 2px ring in --ring for
 * keyboard use; this computes what that person sees, in both themes, and holds
 * it to 3:1. A mouse gets the fill alone.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  THEMES,
  contrast,
  over,
  read,
  rgbToken,
  toRgb,
  type Rgb,
  type Theme,
} from "./_contrast";

const CSS = read("app/globals.css");

/** The first rule whose selector list contains `selector`, as its body. */
function ruleBody(selector: string): string {
  const at = CSS.indexOf(`${selector} {`);
  if (at < 0) throw new Error(`rule ${selector} not found`);
  return CSS.slice(CSS.indexOf("{", at) + 1, CSS.indexOf("\n}", at));
}

const RULES: Record<Theme, string> = {
  light: ruleBody("[data-radix-collection-item][data-highlighted]"),
  dark: ruleBody(".dark [data-radix-collection-item][data-highlighted]"),
};

function fill(theme: Theme): { rgb: Rgb; alpha: number } {
  const m = RULES[theme].match(
    /background-color:\s*hsl\((\d+)\s+(\d+)%\s+(\d+)%\s*\/\s*([\d.]+)\)/,
  );
  if (!m) throw new Error(`no highlight fill in ${theme}`);
  return {
    rgb: toRgb([Number(m[1]), Number(m[2]), Number(m[3])]),
    alpha: Number(m[4]),
  };
}

const KEYBOARD_RULE = ruleBody(
  "[data-radix-collection-item][data-highlighted]:focus-visible:not(:hover)",
);

describe("menu and select highlight", () => {
  it.each(THEMES)("%s: draws no box round the row under a mouse", (theme) => {
    expect(RULES[theme]).not.toContain("box-shadow");
  });

  it.each(THEMES)(
    "%s: what marks the active row stands out 3:1 over --popover",
    (theme) => {
      const popover = rgbToken(theme, "popover");
      const f = fill(theme);
      const fillOverPopover = over(f.rgb, popover, f.alpha);
      const hasRing = /box-shadow:\s*inset 0 0 0 2px hsl\(var\(--ring\)\)/.test(
        KEYBOARD_RULE,
      );
      const ringContrast = hasRing
        ? contrast(rgbToken(theme, "ring"), popover)
        : 0;
      const fillContrast = contrast(fillOverPopover, popover);
      expect(Math.max(fillContrast, ringContrast)).toBeGreaterThanOrEqual(3);
    },
  );

  it.each(THEMES)("%s: the row's text stays AA on its own fill", (theme) => {
    const popover = rgbToken(theme, "popover");
    const f = fill(theme);
    const text = RULES[theme].match(
      /\bcolor:\s*hsl\((\d+)\s+(\d+)%\s+(\d+)%\)/,
    );
    expect(text).not.toBeNull();
    const fg = toRgb([Number(text![1]), Number(text![2]), Number(text![3])]);
    expect(contrast(fg, over(f.rgb, popover, f.alpha))).toBeGreaterThanOrEqual(
      4.5,
    );
  });

  it("dropdown items paint the highlight from the same global rule", () => {
    for (const rel of ["components/ui/dropdown-menu.tsx"]) {
      // The primitive relies on [data-radix-collection-item][data-highlighted];
      // it may not opt out of it with its own outline reset on the item.
      expect(readFileSync(join(process.cwd(), rel), "utf8")).toContain(
        "focus:bg-accent",
      );
    }
  });
});

describe("tab focus", () => {
  it("TabsTrigger draws its own focus ring", () => {
    const src = readFileSync(
      join(process.cwd(), "components/ui/tabs.tsx"),
      "utf8",
    );
    expect(src).toContain("focus-visible:ring-2");
    expect(src).toContain("focus-visible:ring-ring");
    expect(src).toContain("focus-visible:ring-inset");
  });
});
