/**
 * A table cell with overflow-wrap: anywhere has a min-content width of one
 * character, so in a narrow content column the key column collapsed and
 * printed "support" as "sup / por / t". Table cells use break-word, which
 * keeps whole words and lets the table scroll; only the stacked phone layout,
 * which is block flow, may break anywhere.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync("components/docs/docs-table.tsx", "utf8");

describe("docs table key column", () => {
  it("never breaks a table cell mid-word", () => {
    const keyCell = src.slice(
      src.indexOf("const keyCell"),
      src.indexOf(";", src.indexOf("const keyCell")),
    );
    expect(keyCell).not.toContain("wrap-anywhere");
    const ths = src
      .split("<th")
      .slice(1)
      .map((s) => s.slice(0, s.indexOf("</th>")));
    expect(ths.length).toBeGreaterThan(0);
    for (const th of ths) expect(th).not.toContain("wrap-anywhere");
  });
});
