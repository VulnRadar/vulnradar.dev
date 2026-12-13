/**
 * Checkbox and label: an 18px box with a 24px effective target, the label at
 * 13px semibold.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";

describe("Checkbox", () => {
  const cls =
    /class="([^"]*)"/.exec(renderToStaticMarkup(<Checkbox />))?.[1] ?? "";

  it("is an 18px box whose hit area reaches 24px", () => {
    expect(cls).toContain("size-[18px]");
    // 18px plus 3px on every side.
    expect(cls).toContain("after:-inset-[3px]");
  });

  it("shows invalid and checked states by border, not by ring", () => {
    expect(cls).toContain("aria-invalid:border-destructive/60");
    expect(cls).toContain("data-[state=checked]:bg-primary");
    expect(cls).not.toMatch(/\bring-[a-z0-9]/);
  });
});

describe("Label", () => {
  it("is 13px and semibold", () => {
    const cls =
      /class="([^"]*)"/.exec(renderToStaticMarkup(<Label>Name</Label>))?.[1] ??
      "";
    expect(cls).toContain("text-[13px]");
    expect(cls).toContain("font-semibold");
  });
});
