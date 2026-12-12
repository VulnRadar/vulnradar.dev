// @vitest-environment jsdom
/**
 * The link-expiry presets are a radio group with a roving tab stop and arrow
 * keys, like the contact category selector.
 */
import { describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render as baseRender,
  screen,
} from "@testing-library/react";
import "../../_helpers/dom";
import { ShareModal } from "@/components/scanner/share-modal";
import { Intl } from "../../_helpers/intl";
const render = (
  ui: Parameters<typeof baseRender>[0],
  options?: Parameters<typeof baseRender>[1],
) => baseRender(ui, { wrapper: Intl, ...options });

function inDays(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString();
}

function renderModal(expiresAt: string | null, onExpiryChange = vi.fn()) {
  render(
    <ShareModal
      open
      onOpenChange={vi.fn()}
      shareUrl="https://vulnradar.example/shared/abc"
      expiresAt={expiresAt}
      onExpiryChange={onExpiryChange}
    />,
  );
  return onExpiryChange;
}

describe("link expiry radio group", () => {
  it("is one tab stop: the checked preset is 0 and the rest are -1", () => {
    renderModal(inDays(30));
    const radios = screen.getAllByRole("radio");
    expect(radios.map((r) => r.getAttribute("tabindex"))).toEqual([
      "-1",
      "0",
      "-1",
      "-1",
    ]);
  });

  it("moves focus and picks the next preset on ArrowRight", () => {
    const onExpiryChange = renderModal(inDays(30));
    const radios = screen.getAllByRole("radio");
    radios[1].focus();

    fireEvent.keyDown(radios[1], { key: "ArrowRight" });

    expect(onExpiryChange).toHaveBeenCalledWith(90);
    expect(document.activeElement).toBe(radios[2]);
  });

  it("wraps from the first preset to Never on ArrowLeft", () => {
    // Never on a link that expires is a real change, not the no-op case.
    const onExpiryChange = renderModal(inDays(7));
    const radios = screen.getAllByRole("radio");

    fireEvent.keyDown(radios[0], { key: "ArrowLeft" });

    expect(onExpiryChange).toHaveBeenCalledWith(null);
    expect(document.activeElement).toBe(radios[3]);
  });

  it("does not re-send Never for a link that already never expires", () => {
    const onExpiryChange = renderModal(null);
    const radios = screen.getAllByRole("radio");

    fireEvent.keyDown(radios[2], { key: "ArrowRight" });

    expect(onExpiryChange).not.toHaveBeenCalled();
  });
});
