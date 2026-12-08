/**
 * Card is a panel: rounded-xl, the top-level tone, no shadow. It was
 * rounded-lg with a bare `border`, so about a hundred top-level Cards
 * overrode the tone by hand and the rest sat a shade off their neighbours.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Card } from "@/components/ui/card";

function classOf(html: string): string[] {
  return (/class="([^"]*)"/.exec(html)?.[1] ?? "").split(/\s+/);
}

describe("Card", () => {
  it("is the panel rung with the top-level tone by default", () => {
    const classes = classOf(renderToStaticMarkup(<Card />));
    expect(classes).toEqual(
      expect.arrayContaining([
        "rounded-xl",
        "border",
        "border-border",
        "bg-card",
      ]),
    );
    expect(classes).not.toContain("rounded-lg");
    expect(classes.some((c) => c.startsWith("shadow"))).toBe(false);
  });

  it("takes the quiet pair and the next radius down for a nested use", () => {
    const classes = classOf(
      renderToStaticMarkup(
        <Card className="rounded-lg border-border/50 bg-card/50" />,
      ),
    );
    expect(classes).toContain("rounded-lg");
    expect(classes).toContain("border-border/50");
    expect(classes).toContain("bg-card/50");
    expect(classes).not.toContain("rounded-xl");
    expect(classes).not.toContain("bg-card");
  });
});
