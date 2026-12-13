/**
 * The checks filter's search box is the shared Input, and the index page
 * draws its category cards and accordions on the two documented panel tones.
 * The box was a hand-rolled <input> on rounded-lg and its clear button was a
 * bare `rounded`; the cards were border-border/60 over a solid card.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { ChecksFilter } from "@/app/checks/checks-filter";

const ROOT = path.resolve(__dirname, "..", "..", "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

describe("ChecksFilter", () => {
  const html = renderToStaticMarkup(
    <ChecksFilter>
      <details />
    </ChecksFilter>,
  );

  it("renders the shared Input: a search field on the control rung", () => {
    const input = /<input\b[^>]*>/.exec(html)?.[0] ?? "";
    expect(input).toContain('type="search"');
    expect(input).toContain("rounded-md");
    expect(input).not.toContain("rounded-lg");
    expect(input).toContain("bg-card");
  });

  it("counts matches through plural()", () => {
    const source = read("app/checks/checks-filter.tsx");
    expect(source).toContain('plural(rows.length, "check")');
    expect(source).not.toMatch(/===? 1 \? "check"/);
    expect(source).not.toMatch(/(?:^|[\s"'`])rounded(?=[\s"'`])/m);
  });
});

describe("/checks index", () => {
  const page = read("app/checks/page.tsx");

  it("uses the panel tone, not border-border/60", () => {
    expect(page).toContain("rounded-xl border border-border bg-card");
    expect(page).not.toMatch(/border-border\/60/);
  });

  it("headlines its sections with the three documented H2 tiers", () => {
    // Panel heading (the category rail), group heading (Missing a check?) and
    // the marketing section title (the FAQ band): one each, nothing between.
    expect(
      page.match(/text-base font-semibold tracking-tight text-foreground/g),
    ).toHaveLength(1);
    expect(
      page.match(/text-lg font-semibold tracking-tight text-foreground/g),
    ).toHaveLength(1);
    expect(page).toContain("text-2xl sm:text-3xl font-semibold tracking-tight");
    expect(page).not.toContain("text-lg sm:text-xl");
  });
});
