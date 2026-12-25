// @vitest-environment jsdom
/**
 * Swipe down to close a bottom sheet. Every sheet drew a grab handle and none
 * of them had the gesture behind it.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render as rtlRender, screen } from "@testing-library/react";
import "../../_helpers/dom";
import { Intl } from "../../_helpers/intl";
import { shouldCloseSheet } from "@/components/ui/grab-handle";
import { BottomSheet } from "@/components/shared/bottom-sheet";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: Intl });
const HEIGHT = 600;

/** One finger down at `from`, through each y in turn, 20 ms apart, and up. */
function swipe(
  target: Element,
  ys: number[],
  { stepMs = 20, restMs = 0, x = 0 } = {},
) {
  let t = 1000;
  const fire = (type: string, y: number, touching = true) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(e, {
      touches: { value: touching ? [{ clientX: x, clientY: y }] : [] },
      timeStamp: { value: t },
    });
    act(() => void target.dispatchEvent(e));
    return e;
  };
  fire("touchstart", ys[0]);
  const moves = ys.slice(1).map((y) => {
    t += stepMs;
    return fire("touchmove", y);
  });
  t += restMs;
  const release = () => fire("touchend", 0, false);
  return { moves, release };
}

function openSheet() {
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get: () => HEIGHT,
  });
  const onOpenChange = vi.fn();
  render(
    <BottomSheet open onOpenChange={onOpenChange} title="More">
      <div data-testid="scroller">
        <button type="button">Row</button>
      </div>
    </BottomSheet>,
  );
  return { onOpenChange, panel: screen.getByRole("dialog") };
}

afterEach(() => {
  Reflect.deleteProperty(HTMLElement.prototype, "offsetHeight");
});

describe("shouldCloseSheet", () => {
  it("closes past a third of the height or on a flick, and not otherwise", () => {
    expect(shouldCloseSheet(HEIGHT * 0.3, HEIGHT, 0)).toBe(true);
    expect(shouldCloseSheet(HEIGHT * 0.29, HEIGHT, 0)).toBe(false);
    expect(shouldCloseSheet(40, HEIGHT, 0.6)).toBe(true);
    // Thrown back up: the finger changed its mind.
    expect(shouldCloseSheet(HEIGHT * 0.5, HEIGHT, -0.6)).toBe(false);
    expect(shouldCloseSheet(0, HEIGHT, 2)).toBe(false);
  });
});

describe("swiping a bottom sheet down", () => {
  it("follows the finger and takes the touch from the browser", () => {
    const { panel } = openSheet();
    const { moves } = swipe(screen.getByText("Row"), [100, 110, 160]);
    expect(panel.style.transform).toBe("translateY(50px)");
    // Unprevented, the browser would spend the same move on pull to refresh.
    expect(moves.every((e) => e.defaultPrevented)).toBe(true);
  });

  it("closes when dragged far enough", () => {
    const { panel, onOpenChange } = openSheet();
    swipe(panel, [100, 110, 330], { restMs: 300 }).release();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("closes on a flick", () => {
    const { panel, onOpenChange } = openSheet();
    swipe(panel, [100, 110, 150]).release();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  // What a fast flick, or any flick on a busy phone, arrives as.
  it("closes on a flick the browser merged into one move", () => {
    const { panel, onOpenChange } = openSheet();
    swipe(panel, [100, 188], { stepMs: 40 }).release();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("stays for the same short distance covered slowly", () => {
    const { panel, onOpenChange } = openSheet();
    swipe(panel, [100, 188], { stepMs: 400 }).release();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("springs back from a short drag that came to rest", () => {
    const { panel, onOpenChange } = openSheet();
    swipe(panel, [100, 110, 200], { restMs: 300 }).release();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(panel.style.transform).toBe("");
  });

  it("leaves the touch to the content while that is scrolled down", () => {
    const { panel, onOpenChange } = openSheet();
    screen.getByTestId("scroller").scrollTop = 40;
    const { moves, release } = swipe(screen.getByText("Row"), [100, 110, 400]);
    release();
    expect(moves.some((e) => e.defaultPrevented)).toBe(false);
    expect(panel.style.transform).toBe("");
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("is not a drag when it starts upwards, even if it turns back", () => {
    const { panel, onOpenChange } = openSheet();
    const { moves, release } = swipe(panel, [200, 180, 500]);
    release();
    expect(moves.some((e) => e.defaultPrevented)).toBe(false);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("asks to close like the close button, and goes back if refused", async () => {
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get: () => HEIGHT,
    });
    // What a dialog with unsaved changes does: told to close, it stays open.
    const onOpenChange = vi.fn();
    render(
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent variant="shell" phoneSheet aria-describedby={undefined}>
          <DialogTitle>Edit</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    const panel = screen.getByRole("dialog");
    // jsdom has no media queries: show the handle the way a phone would.
    panel.querySelector<HTMLElement>(".w-9[aria-hidden]")!.style.display =
      "block";
    swipe(panel, [100, 110, 400]).release();
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(panel.style.transform).toBe("translateY(290px)");
    await act(async () => {
      await new Promise((r) => setTimeout(r, 80));
    });
    expect(panel.style.transform).toBe("");
  });
});

// Without `-full` the distance is 4px, so a sheet let go halfway down climbed
// back up to its place before it disappeared.
describe("the way out", () => {
  it("is off the edge of the screen, on a sheet and on a phone dialog", () => {
    const { panel } = openSheet();
    expect(panel.className).toContain(
      "data-[state=closed]:slide-out-to-bottom-full",
    );
    for (const file of ["sheet.tsx", "modal-grammar.ts"]) {
      const code = readFileSync(join("components/ui", file), "utf8");
      expect(code).toMatch(/slide-out-to-bottom-full/);
      expect(
        code.match(
          /slide-(?:in-from|out-to)-(?:top|bottom|left|right)(?![\w-])/g,
        ),
        file,
      ).toBeNull();
    }
  });
});

describe("the grab handle", () => {
  it("is on bottom sheets only", () => {
    render(
      <Sheet open>
        <SheetContent side="right" aria-describedby={undefined}>
          <SheetTitle>Menu</SheetTitle>
        </SheetContent>
      </Sheet>,
    );
    const panel = screen.getByRole("dialog");
    expect(panel.querySelector(".w-9[aria-hidden]")).toBeNull();
    swipe(panel, [100, 110, 400]);
    expect(panel.style.transform).toBe("");
  });

  it("is hidden from a mouse, which cannot swipe", () => {
    openSheet();
    const handle = screen
      .getByRole("dialog")
      .querySelector(".w-9[aria-hidden]");
    expect(handle?.className).toMatch(/(^| )hidden( |$)/);
    expect(handle?.className).toContain("pointer-coarse:block");
  });
});
