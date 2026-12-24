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
  LAUNCHER_BOTTOM_PHONE_VAR,
  LAUNCHER_BOTTOM_VAR,
  PHONE_LAUNCHER_GAP,
  rectsOverlap,
  shownLauncherRect,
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
  it("puts the toast stack where the launcher was, which is hidden, at 1440x900", () => {
    const stack = toastStackRect(1440, 900, TALLEST_STACK);
    const chat = chatLauncherRect(1440, 900);
    // The stack takes the launcher's corner, so the two must never be shown
    // together: a toast hides the launcher and it reserves no space.
    expect(stack.bottom).toBe(chat.bottom);
    expect(stack.right).toBe(chat.right);
    expect(rectsOverlap(stack, chat)).toBe(true);
    expect(shownLauncherRect(1440, 900, true)).toBeNull();
    expect(shownLauncherRect(1440, 900, false)).toEqual(chat);
    // An open panel keeps the launcher as its close button: stack above it.
    const above = toastStackRect(1440, 900, TALLEST_STACK, undefined, true);
    expect(rectsOverlap(above, chat)).toBe(false);
    expect(chat.top - above.bottom).toBe(TOAST_GAP);
    expect(tabBarRect(1440, 900)).toBeNull();
  });

  it("keeps the launcher above the tab bar and the toast stack in its place at 390x844", () => {
    const stack = toastStackRect(390, 844, TALLEST_STACK);
    const bar = tabBarRect(390, 844)!;
    const chat = chatLauncherRect(390, 844);
    expect(rectsOverlap(chat, bar)).toBe(false);
    expect(bar.top - chat.bottom).toBe(PHONE_LAUNCHER_GAP);
    expect(chat.bottom).toBe(844 - 80);
    expect(chat.right).toBe(390 - CHAT_LAUNCHER.inset);
    expect(chat.bottom - chat.top).toBeGreaterThanOrEqual(44);
    expect(stack.bottom).toBe(chat.bottom);
    expect(shownLauncherRect(390, 844, true)).toBeNull();
    expect(rectsOverlap(stack, bar)).toBe(false);
    const above = toastStackRect(390, 844, TALLEST_STACK, undefined, true);
    expect(rectsOverlap(above, chat)).toBe(false);
  });

  it("stays inside the viewport on both sizes", () => {
    for (const [w, h] of [
      [375, 812],
      [390, 844],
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
    expect(rectsOverlap(old, chatLauncherRect(1440, 900))).toBe(true);
  });

  it("describes a 48px round launcher", () => {
    expect(CHAT_LAUNCHER.size).toBe(48);
  });

  it("feeds the viewport the same numbers the rectangles use", () => {
    expect(toastViewportMetrics.bottomPhone).toBe(toastBottomOffset(375));
    expect(toastViewportMetrics.bottomPhone).toBe(
      TAB_BAR_HEIGHT + PHONE_LAUNCHER_GAP,
    );
    expect(toastViewportMetrics.bottomDesktop).toBe(toastBottomOffset(1440));
  });
});

describe("the chat launcher draws the size and inset the stack clears", () => {
  it("matches CHAT_LAUNCHER in its classes", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("components/ai-chat/chat-launcher.tsx", "utf8");
    // h-12 is 48px and right-5 is 20px; the bottom offset reads the constant.
    expect(CHAT_LAUNCHER).toEqual({ size: 48, inset: 20 });
    expect(src).toContain("h-12 w-12");
    expect(src).toContain("right-5");
    expect(src).toContain("PHONE_LAUNCHER_GAP");
    expect(src).toContain("`${CHAT_LAUNCHER.inset}px`");
  });
});

describe("a launcher that a footer or an action bar has lifted", () => {
  // The app footer is one line tall, so a launcher scrolled to the bottom of a
  // page rises to about 52px.
  const LIFTED = 52;

  it("does not match the stack placed for the resting launcher", () => {
    const resting = toastStackRect(1440, 900, TALLEST_STACK);
    expect(resting.bottom).not.toBe(chatLauncherRect(1440, 900, LIFTED).bottom);
  });

  it("takes the lifted launcher's place when placed from where it is now", () => {
    const stack = toastStackRect(1440, 900, TALLEST_STACK, LIFTED);
    expect(stack.bottom).toBe(chatLauncherRect(1440, 900, LIFTED).bottom);
  });

  it("does the same on a phone, above the open panel's launcher", () => {
    const stack = toastStackRect(390, 844, TALLEST_STACK, 140);
    expect(stack.bottom).toBe(chatLauncherRect(390, 844, 140).bottom);
    const above = toastStackRect(390, 844, TALLEST_STACK, 140, true);
    expect(rectsOverlap(above, chatLauncherRect(390, 844, 140))).toBe(false);
  });
});

describe("the toast viewport follows the launcher", () => {
  it("stacks above the published launcher bottom and falls back to the resting one", async () => {
    const { readFileSync } = await import("node:fs");
    const toast = readFileSync("components/ui/toast.tsx", "utf8");
    expect(toast).toContain("var(${LAUNCHER_BOTTOM_VAR}, calc(");
    expect(toast).toContain("var(${LAUNCHER_CLEAR_VAR}, 0px)");
    expect(LAUNCHER_BOTTOM_VAR).toBe("--vr-launcher-bottom");
    expect(LAUNCHER_BOTTOM_PHONE_VAR).toBe("--vr-launcher-bottom-phone");
    expect(toast).toContain("var(${LAUNCHER_BOTTOM_PHONE_VAR}, calc(");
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
