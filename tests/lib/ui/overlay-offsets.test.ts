/**
 * The toast stack, the Ask AI launcher and the phone tab bar all pin to the
 * bottom of the viewport. These compute each box from the shared constants at a
 * phone and a desktop size and fail on any overlap, which is the check that
 * would have caught the stack sitting beside and under the launcher.
 */
import { describe, expect, it } from "vitest";
import {
  CHAT_LAUNCHER,
  chatLauncherRect,
  LAUNCHER_BOTTOM_VAR,
  rectsOverlap,
  tabBarRect,
  TAB_BAR_HEIGHT,
  TOAST_GAP,
  toastBottomOffset,
  toastStackRect,
  toastViewportMetrics,
} from "@/lib/ui/overlay-offsets";

// Three full toasts with their gaps, the tallest stack the Toaster draws
// (the "+N more" line adds a line of its own, so leave room for it too).
const TALLEST_STACK = 3 * 96 + 2 * 8 + 44;

describe("overlay offsets", () => {
  it("keeps the toast stack clear of the chat launcher at 1440x900", () => {
    const stack = toastStackRect(1440, 900, TALLEST_STACK);
    const chat = chatLauncherRect(1440, 900);
    expect(chat).not.toBeNull();
    expect(rectsOverlap(stack, chat!)).toBe(false);
    // Stacked above it with the gap, in the same right-hand column.
    expect(chat!.top - stack.bottom).toBe(TOAST_GAP);
    expect(stack.right).toBe(chat!.right);
    expect(tabBarRect(1440, 900)).toBeNull();
  });

  it("keeps the toast stack clear of the tab bar at 375x812", () => {
    const stack = toastStackRect(375, 812, TALLEST_STACK);
    const bar = tabBarRect(375, 812);
    expect(bar).not.toBeNull();
    expect(rectsOverlap(stack, bar!)).toBe(false);
    expect(bar!.top - stack.bottom).toBe(TOAST_GAP);
    // The launcher is not drawn on a phone, so nothing else to clear.
    expect(chatLauncherRect(375, 812)).toBeNull();
  });

  it("stays inside the viewport on both sizes", () => {
    for (const [w, h] of [
      [375, 812],
      [1440, 900],
    ]) {
      const r = toastStackRect(w, h, TALLEST_STACK);
      expect(r.left).toBeGreaterThanOrEqual(0);
      expect(r.right).toBeLessThanOrEqual(w);
      expect(r.top).toBeGreaterThanOrEqual(0);
      expect(r.bottom).toBeLessThanOrEqual(h);
    }
  });

  it("detects an overlap when the stack is put where the old viewport was", () => {
    const old = { left: 1440 - 420, right: 1440, top: 900 - 200, bottom: 900 };
    expect(rectsOverlap(old, chatLauncherRect(1440, 900)!)).toBe(true);
  });

  it("describes a 44px round launcher", () => {
    expect(CHAT_LAUNCHER.size).toBe(44);
  });

  it("feeds the viewport the same numbers the rectangles use", () => {
    expect(toastViewportMetrics.bottomPhone).toBe(toastBottomOffset(375));
    expect(toastViewportMetrics.bottomPhone).toBe(TAB_BAR_HEIGHT + TOAST_GAP);
    expect(toastViewportMetrics.bottomDesktop).toBe(toastBottomOffset(1440));
  });
});

describe("the chat launcher draws the size and inset the stack clears", () => {
  it("matches CHAT_LAUNCHER in its classes", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("components/ai-chat/chat-launcher.tsx", "utf8");
    // h-11 is 44px and right-5 is 20px; the bottom offset reads the constant.
    expect(CHAT_LAUNCHER).toEqual({ size: 44, inset: 20 });
    expect(src).toContain("h-11 w-11");
    expect(src).toContain("right-5");
    expect(src).toContain("`${CHAT_LAUNCHER.inset}px`");
  });
});

describe("a launcher that a footer or an action bar has lifted", () => {
  // The app footer is one line tall, so a launcher scrolled to the bottom of a
  // page rises to about 52px, and its top (96px) reaches into a stack that
  // started at 76px.
  const LIFTED = 52;

  it("overlaps the stack placed for the resting launcher", () => {
    const resting = toastStackRect(1440, 900, TALLEST_STACK);
    expect(rectsOverlap(resting, chatLauncherRect(1440, 900, LIFTED)!)).toBe(
      true,
    );
  });

  it("is cleared when the stack is placed from where the launcher is now", () => {
    const stack = toastStackRect(1440, 900, TALLEST_STACK, LIFTED);
    const chat = chatLauncherRect(1440, 900, LIFTED)!;
    expect(rectsOverlap(stack, chat)).toBe(false);
    expect(chat.top - stack.bottom).toBe(TOAST_GAP);
  });

  it("leaves the phone stack alone, since no launcher is drawn there", () => {
    expect(toastBottomOffset(375, LIFTED)).toBe(toastBottomOffset(375));
  });
});

describe("the toast viewport follows the launcher", () => {
  it("stacks above the published launcher bottom and falls back to the resting one", async () => {
    const { readFileSync } = await import("node:fs");
    const toast = readFileSync("components/ui/toast.tsx", "utf8");
    expect(toast).toContain("var(${LAUNCHER_BOTTOM_VAR}, calc(");
    expect(toast).toContain("${metrics.launcherClearance}px");
    expect(LAUNCHER_BOTTOM_VAR).toBe("--vr-launcher-bottom");
    expect(toastViewportMetrics.launcherClearance).toBe(
      CHAT_LAUNCHER.size + TOAST_GAP,
    );
  });

  it("is published by both launchers", async () => {
    const { readFileSync } = await import("node:fs");
    for (const rel of [
      "components/ai-chat/chat-widget.tsx",
      "components/shared/chat-widget-mount.tsx",
    ]) {
      expect(readFileSync(rel, "utf8"), rel).toContain(
        "usePublishLauncherBottom(",
      );
    }
  });
});
