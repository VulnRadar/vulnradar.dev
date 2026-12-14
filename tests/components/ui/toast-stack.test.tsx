// @vitest-environment jsdom
/**
 * The stack: at most three toasts drawn, the older ones folded into a "+N
 * more" line that expands, the short action form, and a viewport placed by the
 * numbers in lib/ui/overlay-offsets.ts rather than its own.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import "../../_helpers/dom";
import { MAX_VISIBLE_TOASTS, Toaster } from "@/components/ui/toaster";
import { toast } from "@/components/ui/use-toast";
import { CHAT_LAUNCHER, TAB_BAR_HEIGHT } from "@/lib/ui/overlay-offsets";

vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);

const open: Array<{ dismiss: () => void }> = [];

function fire(title: string, props: Parameters<typeof toast>[0] = {}) {
  let t!: ReturnType<typeof toast>;
  act(() => {
    t = toast({ title, ...props });
  });
  open.push(t);
  return t;
}

afterEach(async () => {
  act(() => open.splice(0).forEach((t) => t.dismiss()));
  // The store drops a closed toast after its exit animation.
  await act(async () => {
    await new Promise((r) => setTimeout(r, 650));
  });
});

describe("Toaster stack", () => {
  it("draws at most three and folds the rest into a +N more line", () => {
    render(<Toaster />);
    for (let i = 1; i <= 5; i++) fire(`Toast ${i}`, { variant: "success" });
    expect(MAX_VISIBLE_TOASTS).toBe(3);
    // Newest first in the store, so 5, 4 and 3 are the three drawn.
    expect(screen.queryByText("Toast 1")).toBeNull();
    expect(screen.queryByText("Toast 2")).toBeNull();
    for (const n of [3, 4, 5])
      expect(screen.getByText(`Toast ${n}`)).toBeTruthy();
    expect(screen.getByRole("button", { name: "+2 more" })).toBeTruthy();
  });

  it("expands to every toast and folds back", () => {
    render(<Toaster />);
    for (let i = 1; i <= 5; i++) fire(`Toast ${i}`, { variant: "info" });
    fireEvent.click(screen.getByRole("button", { name: "+2 more" }));
    for (let n = 1; n <= 5; n++)
      expect(screen.getByText(`Toast ${n}`)).toBeTruthy();
    const less = screen.getByRole("button", { name: "Show fewer" });
    expect(less.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(less);
    expect(screen.queryByText("Toast 1")).toBeNull();
  });

  it("shows no +N more line while everything fits", () => {
    render(<Toaster />);
    fire("One");
    fire("Two");
    expect(screen.queryByRole("button", { name: /more/ })).toBeNull();
  });

  it("renders the short action form and runs its handler", () => {
    render(<Toaster />);
    let undone = 0;
    fire("Scan deleted", {
      variant: "info",
      description: "It is gone from your history.",
      action: { label: "Undo", onClick: () => (undone += 1) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(undone).toBe(1);
  });

  it("maps the legacy destructive name to an error toast", () => {
    render(<Toaster />);
    fire("Could not save", { variant: "destructive" });
    const el = screen.getByText("Could not save").closest("li") as HTMLElement;
    expect(el.getAttribute("data-variant")).toBe("error");
    expect(el.getAttribute("role")).toBe("alert");
  });

  it("places the viewport from the shared offsets", () => {
    render(<Toaster />);
    fire("Placed");
    const list = screen.getByText("Placed").closest("ol") as HTMLElement;
    const phone = list.style.getPropertyValue("--vr-toast-bottom-phone");
    const desktop = list.style.getPropertyValue("--vr-toast-bottom-desktop");
    expect(phone).toContain(`${TAB_BAR_HEIGHT + 12}px`);
    expect(phone).toContain("env(safe-area-inset-bottom");
    // Above wherever the launcher is now (it publishes its bottom while a
    // footer has lifted it), falling back to its resting inset.
    expect(desktop).toContain("var(--vr-launcher-bottom, calc(");
    expect(desktop).toContain(`${CHAT_LAUNCHER.inset}px`);
    expect(desktop).toContain(`+ ${CHAT_LAUNCHER.size + 12}px`);
    expect(phone).toContain("--vr-cookie-h");
    expect(desktop).toContain("--vr-cookie-h");
    expect(list.className).toContain("bottom-(--vr-toast-bottom-phone)");
    expect(list.className).toContain("sm:bottom-(--vr-toast-bottom-desktop)");
  });
});
