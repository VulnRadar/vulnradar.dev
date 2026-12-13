/**
 * Highlighted code is drawn in the app's own colour tokens, so it has to clear
 * 4.5:1 (WCAG AA for text) on every surface a block sits on, in both themes.
 * The tokens are read from app/globals.css and the pairing from the theme
 * module, so retuning either one moves this test and not a reader.
 */
import { describe, expect, it } from "vitest";
import {
  DOCS_CODE_STYLE,
  DOCS_CODE_TOKENS,
  DOCS_CODE_VARIABLE_PREFIX,
} from "@/components/docs/docs-code-theme";
import {
  THEMES,
  contrast,
  over,
  read,
  rgbToken,
  type Theme,
} from "../shared/_contrast";

/** The block is bg-muted/60 (bg-card/50 when nested in a card) over the page or a card. */
function surfaces(theme: Theme) {
  const background = rgbToken(theme, "background");
  const card = rgbToken(theme, "card");
  const muted = rgbToken(theme, "muted");
  return {
    "muted/60 on the page": over(muted, background, 0.6),
    "muted/60 on a card": over(muted, card, 0.6),
    "card/50 on a card": over(card, card, 0.5),
  };
}

describe("the code colours", () => {
  it("define every variable the highlighter paints with", () => {
    for (const name of Object.keys(DOCS_CODE_TOKENS)) {
      expect(
        (DOCS_CODE_STYLE as Record<string, string>)[
          `${DOCS_CODE_VARIABLE_PREFIX}${name}`
        ],
      ).toMatch(/^hsl\(var\(--[a-z-]+\)\)$/);
    }
  });

  it("only name tokens that exist in the stylesheet", () => {
    const css = read("app/globals.css");
    for (const token of new Set(Object.values(DOCS_CODE_TOKENS))) {
      expect(css, `--${token}`).toMatch(new RegExp(`^\\s*--${token}:`, "m"));
    }
  });

  for (const theme of THEMES) {
    for (const [name, token] of Object.entries(DOCS_CODE_TOKENS)) {
      it(`${theme}: ${name} (--${token}) is at least 4.5:1 on every block surface`, () => {
        const colour = rgbToken(theme, token);
        for (const [surface, rgb] of Object.entries(surfaces(theme))) {
          expect(
            contrast(colour, rgb),
            `${name} on ${surface}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      });
    }
  }
});
