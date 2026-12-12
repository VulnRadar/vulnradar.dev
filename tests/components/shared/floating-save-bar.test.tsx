// @vitest-environment jsdom
import "../../_helpers/dom";
import { describe, it, expect, vi } from "vitest";

// The component reads its words from the provider; no provider here, so the
// hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("./_intl")).englishIntl(await importOriginal()),
);

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FloatingSaveBar } from "@/components/shared/floating-save-bar";

/**
 * One save bar everywhere (ledger 6k12). It exists only while a form is dirty
 * and never shows a checkmark on an unsaved state.
 */
function bar(
  count: number,
  over: Partial<Parameters<typeof FloatingSaveBar>[0]> = {},
) {
  return (
    <FloatingSaveBar
      count={count}
      onDiscard={() => {}}
      onSave={() => {}}
      {...over}
    />
  );
}

function spacerOf(container: HTMLElement) {
  return [...container.querySelectorAll('[aria-hidden="true"]')].find((el) =>
    el.className.includes("h-[170px]"),
  );
}

describe("FloatingSaveBar", () => {
  it("is absent when the form is clean", () => {
    render(bar(0));
    expect(screen.queryByRole("region")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says one unsaved change in the singular", () => {
    render(bar(1));
    expect(screen.getAllByText("1 unsaved change").length).toBeGreaterThan(0);
    expect(screen.queryByText("1 unsaved changes")).toBeNull();
  });

  it("says N unsaved changes in the plural", () => {
    render(bar(3));
    expect(screen.getAllByText("3 unsaved changes").length).toBeGreaterThan(0);
  });

  it("is a named region with Discard and Save changes, and no checkmark", () => {
    const { container } = render(bar(2));
    expect(
      screen.getByRole("region", { name: "Unsaved changes" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Discard" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeTruthy();
    expect(container.querySelector("svg.lucide-check")).toBeNull();
  });

  it("announces politely, through a region that is mounted before the text", () => {
    const { rerender } = render(bar(0));
    const live = document.querySelector('[role="status"][aria-live="polite"]');
    expect(live?.textContent).toBe("");
    rerender(bar(2));
    expect(live?.textContent).toBe("2 unsaved changes");
  });

  it("marks both buttons as primary phone actions at 44px", () => {
    render(bar(1));
    for (const name of ["Discard", "Save changes"]) {
      const button = screen.getByRole("button", { name });
      expect(button.hasAttribute("data-primary-action")).toBe(true);
      expect(button.className).toContain("h-11");
    }
  });

  it("reserves room under the page while shown, so the last row is not hidden", () => {
    const { container, rerender } = render(bar(1));
    expect(spacerOf(container)).toBeDefined();
    rerender(bar(1, { spacer: false }));
    expect(spacerOf(container)).toBeUndefined();
  });

  it("discards through the callback", () => {
    const onDiscard = vi.fn();
    render(bar(1, { onDiscard }));
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(onDiscard).toHaveBeenCalledOnce();
  });

  it("shows busy while saving and disables both buttons", async () => {
    let finish: () => void = () => {};
    const onSave = vi.fn(
      () => new Promise<void>((resolve) => (finish = resolve)),
    );
    render(bar(1, { onSave }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const saving = await screen.findByRole("button", { name: "Saving" });
    expect(saving.hasAttribute("disabled")).toBe(true);
    expect(
      screen.getByRole("button", { name: "Discard" }).hasAttribute("disabled"),
    ).toBe(true);
    finish();
    await waitFor(() => screen.getByRole("button", { name: "Save changes" }));
  });

  it("keeps the bar up with an error line when the save fails", async () => {
    render(bar(1, { onSave: () => "Name is taken." }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Name is taken.",
    );
    expect(screen.getByRole("region")).toBeTruthy();
  });

  it("shows a thrown failure rather than closing silently", async () => {
    render(
      bar(1, {
        onSave: () => {
          throw new Error("Network down");
        },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
  });

  it("clears an old error on the next attempt", async () => {
    let fail = true;
    render(bar(1, { onSave: () => (fail ? "Nope" : undefined) }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByRole("alert");
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("clears the cookie notice and the tab bar on a phone", () => {
    render(bar(1));
    const cls = screen.getByRole("region").className;
    expect(cls).toContain("--vr-cookie-h");
    expect(cls).toContain("--vr-tab-bar-h");
    expect(cls).toContain("env(safe-area-inset-bottom)");
    expect(cls).toContain("w-[min(560px,calc(100vw-32px))]");
  });
});
