import { describe, expect, it } from "vitest";
import { cn } from "@/lib/ui/utils";

describe("cn", () => {
  // Tailwind 4 keeps a leading-* class whatever text size comes after it.
  // tailwind-merge 3.7.2 and 3.7.3 drop it, which tightens text app-wide.
  it("keeps the line height set before a text size", () => {
    expect(cn("leading-relaxed", "text-xs")).toBe("leading-relaxed text-xs");
  });
});
