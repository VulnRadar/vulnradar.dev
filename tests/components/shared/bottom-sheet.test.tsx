// @vitest-environment jsdom
import "../../_helpers/dom";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BottomSheet } from "@/components/shared/bottom-sheet";

vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);

function Harness({ description }: { description?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <BottomSheet
      open={open}
      onOpenChange={setOpen}
      title="Account settings"
      description={description}
      trigger={<button type="button">Open</button>}
    >
      <a href="/profile">Profile</a>
    </BottomSheet>
  );
}

describe("BottomSheet", () => {
  it("is a dialog at the bottom edge, full width, 85dvh at most, with its own scroll", async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    const dialog = await screen.findByRole("dialog");
    const cls = dialog.className;
    expect(cls).toContain("inset-x-0");
    expect(cls).toContain("bottom-0");
    expect(cls).toContain("max-h-[85dvh]");
    expect(cls).not.toContain("max-h-[92dvh]");
    expect(cls).toContain("overflow-y-auto");
    expect(cls).toContain("rounded-t-xl");
    expect(cls).toContain("env(safe-area-inset-bottom)");
  });

  it("has a grab handle and a visible title that names the dialog", async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Account settings",
    });
    expect(dialog.querySelector(".h-1.w-9.rounded-full")).not.toBeNull();
  });

  it("moves focus inside, and Escape closes it", async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("closes from the close control and returns focus to the trigger", async () => {
    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "Open" });
    trigger.focus();
    fireEvent.click(trigger);
    await screen.findByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("describes itself only when it has a description", async () => {
    const { unmount } = render(<Harness description="Pick a section" />);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.getAttribute("aria-describedby")).toBeTruthy();
    unmount();
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    const plain = await screen.findByRole("dialog");
    expect(plain.hasAttribute("aria-describedby")).toBe(false);
  });
});
