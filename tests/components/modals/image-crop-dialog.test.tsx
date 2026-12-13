// @vitest-environment jsdom
/**
 * The avatar cropper is shared by the profile and the team picker, so it
 * reads the `modals` catalog in whatever language the page is in.
 */
import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import "../../_helpers/dom";
import { IntlDe, render } from "../auth/_intl";
import { ImageCropDialog } from "@/components/modals/image-crop-dialog";

// The crop surface is a canvas, which jsdom does not draw and does not need
// to for the words around it.
vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

const dialog = (saving = false) => (
  <ImageCropDialog
    open
    imageSrc={null}
    onClose={() => {}}
    onCrop={() => {}}
    saving={saving}
  />
);

describe("ImageCropDialog", () => {
  it("says what it does in English", () => {
    render(dialog());
    expect(
      screen.getByRole("dialog", { name: "Edit Profile Picture" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Reset zoom and position" }),
    ).toBeTruthy();
  });

  it("reads in German, including the accessible names", () => {
    render(dialog(), { wrapper: IntlDe });
    expect(
      screen.getByRole("dialog", { name: "Profilbild bearbeiten" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Abbrechen" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Speichern" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Zoom und Position zurücksetzen" }),
    ).toBeTruthy();
    expect(screen.getByRole("group", { name: /^Bildposition\./ })).toBeTruthy();
    expect(document.querySelector('[aria-label="Zoom"]')).not.toBeNull();
  });

  it("shows the saving state in German", () => {
    render(dialog(true), { wrapper: IntlDe });
    expect(
      screen.getByRole("button", { name: "Wird gespeichert..." }),
    ).toBeTruthy();
  });
});
