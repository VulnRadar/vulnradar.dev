import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  TURNSTILE_COMPACT_BELOW_PX,
  turnstileSizeFor,
} from "@/components/shared/turnstile-widget";

/**
 * The normal Turnstile widget is 300px wide and sets the minimum width of the
 * auth grid column it sits in. On a 320px phone (px-6 leaves 272px) that put
 * the sign-up form's right edge off screen, so the widget drops to compact on
 * the narrow end, and the grid column can no longer be grown by any child.
 */

const ROOT = path.resolve(__dirname, "../../..");

describe("turnstileSizeFor", () => {
  it.each([
    [319, "compact"],
    [320, "compact"],
    [347, "compact"],
    [348, "normal"],
    [390, "normal"],
    [1280, "normal"],
  ])("%ipx gets the %s widget", (width, size) => {
    expect(turnstileSizeFor(width)).toBe(size);
  });

  it("keeps the line above the 300px widget plus 2 x 24px of page margin", () => {
    expect(TURNSTILE_COMPACT_BELOW_PX).toBeGreaterThanOrEqual(300 + 2 * 24);
  });

  it("is what the widget hands to turnstile.render", () => {
    const source = fs.readFileSync(
      path.join(ROOT, "components/shared/turnstile-widget.tsx"),
      "utf8",
    );
    expect(source).toContain("size: turnstileSizeFor(window.innerWidth)");
  });
});

describe("auth split layout", () => {
  const source = fs.readFileSync(
    path.join(ROOT, "components/auth/auth-split-layout.tsx"),
    "utf8",
  );

  it("is a single minmax(0,1fr) column below lg", () => {
    expect(source).toContain("grid-cols-[minmax(0,1fr)]");
    expect(source).toContain("lg:grid-cols-2");
  });
});

describe("dropdown menu primitive", () => {
  const source = fs.readFileSync(
    path.join(ROOT, "components/ui/dropdown-menu.tsx"),
    "utf8",
  );
  const cap = "max-h-[var(--radix-dropdown-menu-content-available-height)]";

  it("caps the height of both content components and lets them scroll", () => {
    expect(source.split(cap).length - 1).toBe(2);
    expect(source.split("overflow-y-auto").length - 1).toBe(2);
  });
});
