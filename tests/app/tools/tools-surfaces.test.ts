/**
 * /tools, /tools/api-scanner and /tools/link-checker sit on the documented
 * panel tone and heading tiers. The /tools cards were rounded-lg with
 * border-border/60 over a solid card, a different shade from the same card on
 * /pricing, and their titles were bare `font-semibold` H2s with no size.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..", "..", "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

describe("/tools", () => {
  const index = read("app/tools/page.tsx");

  it("draws each tool as a top-level panel", () => {
    expect(index).toContain("rounded-xl border border-border bg-card");
    expect(index).not.toMatch(/border-border\/60/);
    expect(index).not.toMatch(/rounded-lg border/);
  });

  it("titles each tool with the panel-tier H2", () => {
    expect(index).toMatch(
      /<h2 className="text-base font-semibold tracking-tight text-foreground group-hover:text-primary/,
    );
  });
});

describe("/tools/api-scanner", () => {
  const page = read("app/tools/api-scanner/page.tsx");

  it("draws the highlights list as a top-level panel", () => {
    expect(page).toContain("rounded-xl border border-border bg-card");
    expect(page).not.toMatch(/border-border\/60 bg-muted/);
  });

  it("headlines its checks with the group-tier H2", () => {
    expect(page).toMatch(
      /id="checks"\s+className="text-lg font-semibold tracking-tight text-foreground mb-2"/,
    );
  });
});

describe("/tools/link-checker", () => {
  const page = read("app/tools/link-checker/page.tsx");

  it("marks the first hop with a bullet, not a middle dot", () => {
    expect(page).toContain('{i === 0 ? "\u2022" : "\u21b3"}');
    expect(page).not.toMatch(/\u00b7/);
  });

  it("headlines what it looks at with the group-tier H2", () => {
    expect(page).toMatch(
      /id="what"\s+className="text-lg font-semibold tracking-tight text-foreground border-b/,
    );
  });
});
