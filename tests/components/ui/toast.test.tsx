// @vitest-environment jsdom
/**
 * Toasts: four variants with an icon and an accent each, the old default and
 * destructive names still mapping, a close control that is a real target, the
 * timer pausing while the pointer or focus is on the stack, and errors that
 * stay until closed. components/ui/toast.tsx wraps Radix's toast, so the timer
 * itself is Radix's; what is pinned here is what this product put on top.
 */
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import "../../_helpers/dom";
import {
  normalizeToastVariant,
  Toast,
  ToastAction,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  ToastViewport,
  TOAST_DURATION,
  type ToastProps,
} from "@/components/ui/toast";

vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);

function renderToast(props: ToastProps = {}, onOpenChange = vi.fn()) {
  const utils = render(
    <ToastProvider>
      <Toast open onOpenChange={onOpenChange} {...props}>
        <div>
          <ToastTitle>Scan shared</ToastTitle>
          <ToastDescription>Anyone with the link can view it.</ToastDescription>
          <ToastAction altText="Undo" onClick={() => {}}>
            Undo
          </ToastAction>
        </div>
        <ToastClose />
      </Toast>
      <ToastViewport />
    </ToastProvider>,
  );
  const toast = screen.getByText("Scan shared").closest("li") as HTMLElement;
  return { ...utils, toast, onOpenChange };
}

describe("toast variants", () => {
  const cases = [
    ["success", "lucide-circle-check", "--success", "status"],
    ["info", "lucide-info", "--primary", "status"],
    ["warning", "lucide-triangle-alert", "--severity-medium", "status"],
    ["error", "lucide-circle-x", "--severity-critical", "alert"],
  ] as const;

  it.each(cases)(
    "%s renders its icon, its accent token and role=%s",
    (variant, icon, token, role) => {
      const { toast } = renderToast({ variant });
      expect(toast.getAttribute("data-variant")).toBe(variant);
      expect(toast.getAttribute("role")).toBe(role);
      expect(toast.querySelector(`svg.${icon}`)).not.toBeNull();
      expect(toast.className).toContain(`[--toast-accent:var(${token})]`);
    },
  );

  it("maps the old names so no call site breaks", () => {
    expect(normalizeToastVariant("default")).toBe("info");
    expect(normalizeToastVariant("destructive")).toBe("error");
    expect(normalizeToastVariant(undefined)).toBe("info");
    const { toast } = renderToast({ variant: "destructive" });
    expect(toast.getAttribute("data-variant")).toBe("error");
    expect(toast.getAttribute("role")).toBe("alert");
  });

  it("keeps an error until it is closed, and times the rest out", () => {
    expect(TOAST_DURATION.error).toBe(Number.POSITIVE_INFINITY);
    for (const v of ["success", "info", "warning"] as const) {
      expect(Number.isFinite(TOAST_DURATION[v])).toBe(true);
    }
    expect(
      renderToast({ variant: "error" }).toast.querySelector(
        "[data-toast-progress]",
      ),
    ).toBeNull();
  });

  it("draws the time-left line on a timed toast, hidden for reduced motion", () => {
    const { toast } = renderToast({ variant: "success" });
    const line = toast.querySelector("[data-toast-progress]");
    expect(line).not.toBeNull();
    expect(line?.className).toContain("motion-reduce:hidden");
  });

  it("is the card panel tone on the small-card rung of the radius ladder", () => {
    const { toast } = renderToast();
    expect(toast.className).toContain("rounded-lg");
    expect(toast.className).toContain("border-border");
    expect(toast.className).toContain("bg-card");
    expect(toast.className).not.toMatch(/rounded-(xl|2xl)/);
    expect(toast.className).not.toMatch(/(?<!-)(scale|translate-y)-/);
  });
});

describe("toast controls", () => {
  it("has a labelled close control that is 44px on a phone and over 24px beyond", () => {
    const { toast, onOpenChange } = renderToast();
    const close = screen.getByRole("button", { name: "Dismiss toast" });
    expect(close.className).toContain("size-11");
    expect(close.className).toContain("sm:size-7");
    fireEvent.click(close);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(toast).toBeTruthy();
  });

  it("gives the action a 44px phone height and runs its own handler", () => {
    const onClick = vi.fn();
    render(
      <ToastProvider>
        <Toast open>
          <ToastTitle>Scan deleted</ToastTitle>
          <ToastAction altText="Undo the delete" onClick={onClick}>
            Undo
          </ToastAction>
        </Toast>
        <ToastViewport />
      </ToastProvider>,
    );
    const undo = screen.getByRole("button", { name: "Undo" });
    expect(undo.className).toContain("h-11");
    fireEvent.click(undo);
    expect(onClick).toHaveBeenCalled();
  });

  it("closes on Escape", () => {
    const { toast, onOpenChange } = renderToast();
    fireEvent.keyDown(toast, { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("never moves a control: no scale or translate on press or hover", () => {
    renderToast();
    for (const name of ["Dismiss toast", "Undo"]) {
      const cls = screen.getByRole("button", { name }).className;
      expect(cls).not.toMatch(/(hover|active):(scale|translate)/);
    }
  });
});

describe("toast timer", () => {
  it("pauses while the pointer is on the stack and resumes when it leaves", () => {
    const onPause = vi.fn();
    const onResume = vi.fn();
    const { toast } = renderToast({ onPause, onResume });
    act(() => {
      fireEvent.pointerMove(toast);
    });
    expect(onPause).toHaveBeenCalledTimes(1);
    expect(toast.hasAttribute("data-paused")).toBe(true);
    act(() => {
      fireEvent.pointerLeave(screen.getByRole("region"));
    });
    expect(onResume).toHaveBeenCalledTimes(1);
    expect(toast.hasAttribute("data-paused")).toBe(false);
  });

  it("pauses while focus is inside the toast and resumes when it leaves", () => {
    const onPause = vi.fn();
    const onResume = vi.fn();
    const { toast } = renderToast({ onPause, onResume });
    const close = screen.getByRole("button", { name: "Dismiss toast" });
    act(() => {
      close.focus();
      fireEvent.focusIn(close);
    });
    expect(onPause).toHaveBeenCalledTimes(1);
    expect(toast.hasAttribute("data-paused")).toBe(true);
    act(() => {
      close.blur();
      fireEvent.focusOut(close, { relatedTarget: document.body });
    });
    expect(onResume).toHaveBeenCalledTimes(1);
  });
});

describe("toast announcements", () => {
  it("announces errors assertively and everything else politely", () => {
    const { unmount } = renderToast({ variant: "error" });
    expect(
      document.querySelector('[role="status"][aria-live="assertive"]'),
    ).not.toBeNull();
    unmount();
    renderToast({ variant: "success" });
    expect(
      document.querySelector('[role="status"][aria-live="polite"]'),
    ).not.toBeNull();
  });
});

describe("the default export surface stays source-compatible", () => {
  it("accepts the legacy variant names as props", () => {
    const legacy: ToastProps[] = [
      { variant: "default" },
      { variant: "destructive" },
    ];
    expect(legacy).toHaveLength(2);
  });
});
