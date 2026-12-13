/**
 * Text entry never draws a focus ring. A field matches :focus-visible on every
 * focus including a mouse click, so the blue ring put a box round whatever was
 * clicked, inside frames that already showed focus. Fields show focus by their
 * border and the caret; buttons, links, tabs and switches keep a neutral ring
 * for the keyboard. The neutral ring must clear SC 1.4.11 in both themes.
 */
import { describe, expect, it } from "vitest";
import { forEachSource } from "../../repo/_source-files";
import { contrast, read, rgbToken, THEMES } from "./_contrast";

const RING_CLASS = /\b(?:focus|focus-visible|focus-within):ring-(?!0\b)/;

describe("text fields draw no focus ring", () => {
  const css = read("app/globals.css");

  it("keeps text entry out of the base ring rule", () => {
    const rule = css.match(
      /:focus-visible:not\(\[tabindex="-1"\]\)[\s\S]*?\{\s*@apply[^;]*;/,
    )![0];
    for (const field of ["textarea", "select", "contenteditable", "input"]) {
      expect(rule).toContain(field);
    }
    expect(rule).toContain('[type="checkbox"]');
  });

  it("clears the outline on text entry", () => {
    expect(css).toMatch(
      /textarea:focus-visible,[\s\S]*?@apply outline-hidden;/,
    );
  });

  it.each(["input", "textarea", "select", "command"])(
    "the %s primitive has no ring class",
    (name) => {
      const src = read(`components/ui/${name}.tsx`);
      expect(src).not.toMatch(RING_CLASS);
    },
  );

  it("the field primitives brighten their border instead", () => {
    for (const name of ["input", "textarea", "select"]) {
      expect(read(`components/ui/${name}.tsx`)).toContain(
        "focus-visible:border-foreground/35",
      );
    }
  });

  it("no raw input, textarea or select in the app sets a ring class", () => {
    const offenders: string[] = [];
    forEachSource(["components", "app"], (src, file) => {
      // `=>` is skipped so an inline onChange does not end the tag early.
      for (const m of src.matchAll(
        /<(input|textarea|select)(?=[\s/>])(?:=>|[^>])*>/g,
      )) {
        if (RING_CLASS.test(m[0])) offenders.push(`${file}: ${m[1]}`);
      }
    });
    expect(offenders).toEqual([]);
  });

  it("no brand-blue focus ring is written anywhere", () => {
    const hits: string[] = [];
    forEachSource(["components", "app"], (src, file) => {
      if (/focus(?:-visible|-within)?:(?:ring|border)-primary/.test(src))
        hits.push(file);
    });
    expect(hits).toEqual([]);
  });
});

describe("the neutral focus ring is visible", () => {
  it.each(THEMES)("%s: 3:1 on every resting surface", (theme) => {
    const ring = rgbToken(theme, "ring");
    for (const surface of [
      "background",
      "card",
      "muted",
      "secondary",
      "accent",
    ]) {
      expect(contrast(ring, rgbToken(theme, surface))).toBeGreaterThanOrEqual(
        3,
      );
    }
  });
});
