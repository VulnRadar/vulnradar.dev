// @vitest-environment jsdom
/**
 * The AI choice dialog: the same choices and calls as before, with every
 * severity that has findings shown as a dot, a count and a word, and the
 * actions sized for a thumb.
 */
import { describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render as baseRender,
  screen,
} from "@testing-library/react";
import "../../_helpers/dom";
import { AiChoiceModal } from "@/components/scanner/ai-choice-modal";
import type { Vulnerability } from "@/lib/scanner/types";
import { Intl } from "../../_helpers/intl";
const render = (
  ui: Parameters<typeof baseRender>[0],
  options?: Parameters<typeof baseRender>[1],
) => baseRender(ui, { wrapper: Intl, ...options });

const finding = (severity: string) =>
  ({ severity }) as unknown as Vulnerability;
const findings = [
  finding("critical"),
  finding("high"),
  finding("medium"),
  finding("medium"),
  finding("low"),
  finding("info"),
];

function open(over: Partial<React.ComponentProps<typeof AiChoiceModal>> = {}) {
  const onDeepScan = vi.fn();
  const onViewNow = vi.fn();
  render(
    <AiChoiceModal
      findings={findings}
      loading={false}
      onDeepScan={onDeepScan}
      onViewNow={onViewNow}
      {...over}
    />,
  );
  return { onDeepScan, onViewNow };
}

describe("AiChoiceModal choice screen", () => {
  it("counts every severity that has findings, low and info included", () => {
    open();
    const dialog = screen.getByRole("dialog");
    for (const word of ["critical", "high", "medium", "low", "info"]) {
      expect(dialog.textContent).toContain(word);
    }
    expect(dialog.textContent).toContain("Scan finished with 6 findings");
  });

  it("keeps both calls and marks Verify as the primary action", () => {
    const { onDeepScan, onViewNow } = open();
    const verify = screen.getByRole("button", { name: /Verify with AI/ });
    expect(verify.hasAttribute("data-primary-action")).toBe(true);
    expect(verify.className).toContain("max-sm:h-11");
    fireEvent.click(verify);
    expect(onDeepScan).toHaveBeenCalledTimes(1);
    fireEvent.click(
      screen.getByRole("button", { name: "Skip, show the raw findings" }),
    );
    expect(onViewNow).toHaveBeenCalledTimes(1);
  });

  it("marks View results as the primary action when it is the only one", () => {
    open({ error: "You are out of AI credits." });
    expect(
      screen
        .getByRole("button", { name: "View results" })
        .hasAttribute("data-primary-action"),
    ).toBe(true);
  });
});
