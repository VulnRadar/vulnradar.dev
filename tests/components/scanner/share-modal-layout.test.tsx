// @vitest-environment jsdom
/**
 * The share dialog (share-dialog.html): the link and Copy first, then when it
 * expires, then whether it is listed publicly, then the direct-send shortcuts,
 * and a Done button in the footer. The choices are the ones it offered before.
 */
import { describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render as baseRender,
  screen,
} from "@testing-library/react";
import "../../_helpers/dom";
import { ShareModal } from "@/components/scanner/share-modal";
import { EXPIRY_PRESETS } from "@/components/scanner/share-expiry";
import { Intl } from "../../_helpers/intl";
const render = (
  ui: Parameters<typeof baseRender>[0],
  options?: Parameters<typeof baseRender>[1],
) => baseRender(ui, { wrapper: Intl, ...options });

function renderModal(extra: Record<string, unknown> = {}) {
  const onOpenChange = vi.fn();
  render(
    <ShareModal
      open
      onOpenChange={onOpenChange}
      shareUrl="https://vulnradar.example/shared/abc"
      expiresAt={null}
      onExpiryChange={vi.fn()}
      publiclyListed={false}
      onPubliclyListedChange={vi.fn()}
      {...extra}
    />,
  );
  return onOpenChange;
}

describe("the share dialog", () => {
  it("is titled Share this scan", () => {
    renderModal();
    expect(
      screen.getByRole("dialog", { name: "Share this scan" }),
    ).toBeTruthy();
  });

  it("puts the link first, then expiry, then listing, then the direct-send row", () => {
    renderModal();
    const text = document.body.textContent ?? "";
    const at = (s: string) => text.indexOf(s);
    expect(at("Link")).toBeGreaterThan(-1);
    expect(at("Link")).toBeLessThan(at("Link expires"));
    expect(at("Link expires")).toBeLessThan(at("List in Public Scans"));
    expect(at("List in Public Scans")).toBeLessThan(at("Or send it directly"));
  });

  it("offers exactly the expiry choices it offered before", () => {
    renderModal();
    const radios = screen.getAllByRole("radio");
    expect(radios.map((r) => r.textContent)).toEqual(
      EXPIRY_PRESETS.map((p) => p.label),
    );
    expect(EXPIRY_PRESETS.map((p) => p.days)).toEqual([7, 30, 90, null]);
  });

  it("keeps the public-listing switch and the five direct-send shortcuts", () => {
    renderModal();
    expect(
      screen.getByRole("switch", { name: "List in Public Scans" }),
    ).toBeTruthy();
    for (const via of ["X", "Facebook", "LinkedIn", "WhatsApp", "Email"]) {
      expect(
        screen.getByRole("button", { name: `Share via ${via}` }),
      ).toBeTruthy();
    }
  });

  it("hides the expiry control for a viewer who cannot change the share", () => {
    renderModal({ onExpiryChange: undefined });
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
  });

  it("closes from the Done button in the footer", () => {
    const onOpenChange = renderModal();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("marks Copy and Done as the phone's primary actions", () => {
    renderModal();
    expect(
      screen
        .getByRole("button", { name: "Done" })
        .hasAttribute("data-primary-action"),
    ).toBe(true);
    expect(
      screen
        .getByRole("button", { name: /Copy/ })
        .hasAttribute("data-primary-action"),
    ).toBe(true);
  });
});
