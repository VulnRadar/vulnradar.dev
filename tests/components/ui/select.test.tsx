/**
 * The select trigger matches the text field beside it: the same heights, 16px
 * text on a phone, the same invalid and disabled states.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Select, SelectTrigger, SelectValue } from "@/components/ui/select";

describe("SelectTrigger", () => {
  const html = renderToStaticMarkup(
    <Select>
      <SelectTrigger>
        <SelectValue placeholder="Team" />
      </SelectTrigger>
    </Select>,
  );
  const cls = /class="([^"]*)"/.exec(html)?.[1] ?? "";

  it("is 40px on desktop, 44px on a phone, with 16px phone text", () => {
    expect(cls).toContain("h-10");
    expect(cls).toContain("max-sm:h-11");
    expect(cls).toContain("text-base");
    expect(cls).toContain("md:text-sm");
  });

  it("has the invalid and disabled states and no ring", () => {
    expect(cls).toContain("aria-invalid:border-destructive/60");
    expect(cls).toContain("disabled:opacity-60");
    // The only ring utility is the one that turns it off.
    expect(cls).toContain("focus-visible:ring-0");
    expect(cls).not.toMatch(/(?<!ring-0)\bring-[1-9a-z]/);
  });
});
