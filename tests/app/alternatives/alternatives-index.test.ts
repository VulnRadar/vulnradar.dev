/**
 * The /alternatives index draws each competitor as a top-level panel with a
 * panel-tier H2. The rows were rounded-lg with border-border/60 over a solid
 * card, a different shade from the same card on /pricing.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const source = readFileSync(
  path.resolve(__dirname, "..", "..", "..", "app/alternatives/page.tsx"),
  "utf8",
);

describe("/alternatives", () => {
  it("uses the top-level panel tone", () => {
    expect(source).toContain("rounded-xl border border-border bg-card");
    expect(source).not.toMatch(/border-border\/60/);
    expect(source).not.toMatch(/rounded-lg border/);
  });

  it("titles each row with the panel-tier H2", () => {
    expect(source).toMatch(
      /<h2 className="text-base font-semibold tracking-tight text-foreground group-hover:text-primary/,
    );
  });
});
