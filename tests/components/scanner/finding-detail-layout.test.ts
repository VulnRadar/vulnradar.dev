/**
 * The finding detail after the refresh: the evidence on the left and the
 * reader's call about it (Mark this result, Re-check, Remediation tracking) on
 * the right from lg up, directly under the evidence on a phone, and the
 * explanation, the fix, the working example and the references after them.
 * Triage is never at the bottom of the page.
 *
 * Source analysis, like the rest of this folder's layout tests: the order of
 * the JSX is the order on a phone, and the grid areas are the order on a
 * desktop.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { englishFor, withEnglish } from "./_english";

const src = withEnglish(
  fs.readFileSync(
    path.join(process.cwd(), "components/scanner/issue-detail.tsx"),
    "utf8",
  ),
);
const view = src.slice(src.indexOf("export function IssueDetail("));
const at = (needle: string) => {
  const i = view.indexOf(needle);
  expect(i, needle).toBeGreaterThan(-1);
  return i;
};

describe("IssueDetail's layout", () => {
  it("is a two-column grid on lg with the evidence and the call side by side", () => {
    expect(view).toContain("lg:grid-cols-[minmax(0,1fr)_21rem]");
    expect(view).toContain("lg:[grid-template-areas:'ev_side'_'rest_side']");
    expect(view).toContain("lg:[grid-area:ev]");
    expect(view).toContain("lg:[grid-area:side]");
    expect(view).toContain("lg:[grid-area:rest]");
  });

  it("keeps the evidence row to its own height so the rest follows it directly", () => {
    // The side column spans both rows. Without auto_1fr its extra height was
    // shared out and opened a gap under a short evidence block.
    expect(view).toContain("lg:grid-rows-[auto_1fr]");
  });

  it("reads evidence, then the call, then the rest, in that order on a phone", () => {
    const evidence = at("<Evidence");
    const feedback = at("<FindingFeedback");
    const recheck = at("<FindingRecheckButton");
    const remediation = at("<RemediationControl");
    const meaning = at("What this means");
    const fix = at("How to fix it");
    expect(evidence).toBeLessThan(feedback);
    expect(feedback).toBeLessThan(recheck);
    expect(recheck).toBeLessThan(remediation);
    expect(remediation).toBeLessThan(meaning);
    expect(meaning).toBeLessThan(fix);
  });

  it("keeps the triage in the side column, not after the fix", () => {
    const side = at("lg:[grid-area:side]");
    const rest = at("lg:[grid-area:rest]");
    for (const needle of [
      "<FindingFeedback",
      "<FindingRecheckButton",
      "<RemediationControl",
    ]) {
      expect(at(needle), needle).toBeGreaterThan(side);
      expect(at(needle), needle).toBeLessThan(rest);
    }
    expect(at("How to fix it")).toBeGreaterThan(rest);
  });

  it("keeps every keep-list item of the finding detail", () => {
    for (const text of [
      "Back to findings",
      "What the scanner saw",
      "Mark this result",
      "Remediation tracking",
      "What this means",
      "If left unfixed",
      "How to fix it",
      "Read the full fix guide for this check",
      "fix guides",
      "Working example",
      "Read more:",
      "<ConfidenceLine",
    ]) {
      expect(src, text).toContain(text);
    }
    // Confirmed, False positive and Not applicable, and the five statuses.
    expect(src).toContain('labelKey: "issueVerdictConfirmed"');
    expect(src).toContain('labelKey: "issueVerdictFalsePositive"');
    expect(src).toContain('labelKey: "issueVerdictNotApplicable"');
    expect(englishFor("issueVerdictConfirmed")).toBe("Confirmed");
    expect(englishFor("issueVerdictFalsePositive")).toBe("False positive");
    expect(englishFor("issueVerdictNotApplicable")).toBe("Not applicable");
    expect(src).toContain("REMEDIATION_STATUSES.map");
  });

  it("explains the confidence behind an (i) beside the line", () => {
    const line = fs.readFileSync(
      path.join(process.cwd(), "components/scanner/confidence-reasons.tsx"),
      "utf8",
    );
    const at = line.indexOf("export function ConfidenceLine");
    expect(at).toBeGreaterThan(-1);
    const body = line.slice(at);
    expect(body.indexOf("<InfoHint")).toBeGreaterThan(
      body.indexOf('t("confidenceLine"'),
    );
    expect(body).toContain("<ConfidenceReasons");
  });

  it("moves the long remediation explanation behind an (i) beside its heading", () => {
    const control = src.slice(
      src.indexOf("export function RemediationControl"),
    );
    const head = control.indexOf("</h2>");
    const hint = control.indexOf('label="About remediation tracking"');
    expect(head).toBeGreaterThan(-1);
    expect(hint).toBeGreaterThan(head);
    expect(hint - head).toBeLessThan(120);
    // The sentence is inside the hint, not printed as a line of the layout.
    const sentence = control.indexOf(
      "Kept separate from the accuracy feedback",
    );
    expect(sentence).toBeGreaterThan(hint);
  });

  it("makes the triage buttons 44px on a phone", () => {
    expect(
      src.match(/min-h-11[^"]*sm:min-h-8/g)?.length,
    ).toBeGreaterThanOrEqual(2);
  });
});
