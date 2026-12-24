import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * The not-connected hero's example review was a muted-fill panel
 * (border-border/60 bg-muted/30), a tone the panel-tones guard does not match
 * because it only looks for bg-card, so it was a different shade from every
 * other page-level panel. It sits on the page, not in a panel, so it takes the
 * first documented tone.
 */
const src = ["app/repos/page.tsx", "components/repos/repos-connect.tsx"]
  .map((f) => fs.readFileSync(path.resolve(__dirname, "../../..", f), "utf8"))
  .join("\n");

describe("/repos panel tone", () => {
  it("uses no muted-fill panel", () => {
    expect(src).not.toMatch(/rounded-xl border border-border\/\d+ bg-muted/);
    expect(src).toContain(
      "rounded-xl border border-border bg-card overflow-hidden",
    );
  });
});
