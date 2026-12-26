/**
 * The Check Accuracy table shows who said what: the verdict counts are
 * people's (owner decision T2), and the AI verifier's hosts, false-positive
 * hosts and rows sit in columns of their own, labelled as the AI's. A retired
 * id gets a badge instead of being treated as something to fix. The panel is a render component
 * with no DOM test setup, so this reads its source, the same way the other
 * wiring tests in this folder do.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CATALOG } from "@/lib/i18n/messages/catalog";

const en = CATALOG.en;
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
      "aiHosts",
      "aiFpHosts",
      "retired",
    ]) {
      expect(src).toContain(`${field}: `);
      expect(src).toContain(`c.${field}`);
    }
  });

  it("has a header for each column and widens the expanded row to match", () => {
    expect(src).toMatch(
      /\[\s*"aiHosts",\s*"aiFpHosts",\s*"humanRows",\s*"aiRows",?\s*\]/,
    );
    expect(en.adminContent.feedback.columns).toMatchObject({
      aiHosts: "AI hosts",
      aiFpHosts: "AI FP hosts",
      humanRows: "Human rows",
      aiRows: "AI rows",
    });
    // 8 original columns plus the 4 new ones.
    expect(src).toContain("colSpan={12}");
  });

  it("keeps retired checks out of the needs-attention count", () => {
    expect(src).toMatch(/!c\.retired && \(c\.flagged \|\| c\.neverConfirmed\)/);
  });

  it("exports the new columns in the CSV", () => {
    for (const header of ["AI hosts", "AI FP hosts", "Human rows", "AI rows"]) {
      expect(src).toContain(`"${header}",`);
    }
  });
});
