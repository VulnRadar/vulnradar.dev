/**
 * Text fields: 40px on desktop and 44px on a phone, 16px text on a phone so iOS
 * does not zoom on focus, a red edge when invalid, and focus shown by a brighter
 * neutral border (never a ring).
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

const classes = (html: string) => /class="([^"]*)"/.exec(html)?.[1] ?? "";

describe("Input", () => {
  const cls = classes(renderToStaticMarkup(<Input />));

  it("is 40px on desktop and 44px on a phone", () => {
    expect(cls).toContain("h-10");
    expect(cls).toContain("max-sm:h-11");
  });

  it("is 16px on a phone and 14px from md up", () => {
    expect(cls).toContain("text-base");
    expect(cls).toContain("md:text-sm");
  });

  it("has an invalid and a disabled state, and no focus ring", () => {
    expect(cls).toContain("aria-invalid:border-destructive/60");
    expect(cls).toContain("disabled:opacity-60");
    expect(cls).toContain("focus-visible:border-foreground/35");
    expect(cls).not.toMatch(/\bring-/);
    expect(cls).not.toContain("focus:ring");
  });
});

describe("Textarea", () => {
  const cls = classes(renderToStaticMarkup(<Textarea />));

  it("shares the field's text size, invalid edge and disabled state", () => {
    expect(cls).toContain("text-base");
    expect(cls).toContain("md:text-sm");
    expect(cls).toContain("aria-invalid:border-destructive/60");
    expect(cls).toContain("disabled:opacity-60");
    expect(cls).not.toMatch(/\bring-/);
  });
});
