// @vitest-environment jsdom
/**
 * The on-demand translation of a finding's own text (i18n-findings-translation
 * supplies the toggle, the finding detail mounts it).
 *
 * The toggle is replaced by a button that hands the detail a translation, so
 * this pins the detail's half: the translated title, description, explanation,
 * risk and fix steps replace the English, and moving to another finding shows
 * that one in English again.
 */
import { describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render as baseRender,
  screen,
} from "@testing-library/react";
import "../../_helpers/dom";
import { Intl } from "../../_helpers/intl";
import type { Vulnerability } from "@/lib/scanner/types";

vi.mock("@/components/scanner/finding-translation-toggle", () => ({
  FindingTranslationToggle: (props: {
    checkId: string;
    onFieldsChange: (fields: unknown) => void;
  }) => (
    <button
      type="button"
      data-check-id={props.checkId}
      onClick={() =>
        props.onFieldsChange({
          title: "TITEL DE",
          description: "BESCHREIBUNG DE",
          explanation: "ERKLAERUNG DE",
          riskImpact: "RISIKO DE",
          fixSteps: ["SCHRITT DE"],
        })
      }
    >
      translate
    </button>
  ),
}));

const { IssueDetail } = await import("@/components/scanner/issue-detail");

function finding(id: string): Vulnerability {
  return {
    id,
    title: "Missing HSTS",
    severity: "high",
    category: "headers",
    description: "The header is missing.",
    evidence: "none",
    riskImpact: "Downgrade attacks",
    explanation: "Without HSTS HTTP stays possible.",
    fixSteps: ["Set the header"],
    codeExamples: [],
  };
}

const render = (ui: Parameters<typeof baseRender>[0]) =>
  baseRender(ui, { wrapper: Intl });

describe("the finding detail with a translation", () => {
  it("shows the translated text, and English again on another finding", () => {
    const { rerender } = render(
      <IssueDetail issue={finding("hsts-missing--abc")} onBack={() => {}} />,
    );
    expect(screen.getByText("Missing HSTS")).toBeTruthy();
    fireEvent.click(screen.getByText("translate"));
    for (const text of [
      "TITEL DE",
      "BESCHREIBUNG DE",
      "ERKLAERUNG DE",
      "RISIKO DE",
      "SCHRITT DE",
    ]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    expect(screen.queryByText("Missing HSTS")).toBeNull();

    rerender(
      <IssueDetail issue={finding("csp-missing--def")} onBack={() => {}} />,
    );
    expect(screen.queryByText("TITEL DE")).toBeNull();
    expect(screen.getByText("Missing HSTS")).toBeTruthy();
  });
});
