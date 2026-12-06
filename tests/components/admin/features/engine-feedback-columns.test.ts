/**
 * The Check Accuracy table shows who said what: hosts, false-positive hosts,
 * human rows and AI rows beside the verdict counts, and badges a retired id
 * instead of treating it as something to fix. The panel is a render component
 * with no DOM test setup, so this reads its source, the same way the other
 * wiring tests in this folder do.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = readFileSync(
  join(
    __dirname,
    "..",
    "..",
    "..",
    "..",
    "components",
    "admin",
    "features",
    "engine-feedback-manager.tsx",
  ),
  "utf8",
);

describe("engine feedback check table columns", () => {
  it("reads the four new counts and the retired flag from the route", () => {
    for (const field of [
      "humanRows",
      "aiRows",
      "distinctHosts",
      "fpHosts",
      "retired",
    ]) {
      expect(src).toContain(`${field}: `);
      expect(src).toContain(`c.${field}`);
    }
  });

  it("has a header for each column and widens the expanded row to match", () => {
    expect(src).toContain('["Hosts", "FP hosts", "Human", "AI"]');
    // 8 original columns plus the 4 new ones.
    expect(src).toContain("colSpan={12}");
  });

  it("keeps retired checks out of the needs-attention count", () => {
    expect(src).toMatch(/!c\.retired && \(c\.flagged \|\| c\.neverConfirmed\)/);
  });

  it("exports the new columns in the CSV", () => {
    for (const header of ["Hosts", "FP hosts", "Human rows", "AI rows"]) {
      expect(src).toContain(`"${header}",`);
    }
  });
});
