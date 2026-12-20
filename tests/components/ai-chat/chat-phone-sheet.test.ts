import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * The AI chat on a phone: a full-screen sheet with no floating button.
 *
 * Source-level assertions, like the rest of tests/components: tsconfig keeps
 * `jsx: preserve` and vitest runs without a layout engine, so the widget is
 * read rather than rendered. The viewport-sized behaviours (sheet at 320 and
 * 390px) are pinned here as the classes and measurements that produce them;
 * the measured pass is the integrator's Playwright run.
 */
const ROOT = path.resolve(__dirname, "../../..");

function code(rel: string): string {
  return fs
    .readFileSync(path.join(ROOT, rel), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const widget = code("components/ai-chat/chat-widget.tsx");
const launcher = code("components/ai-chat/chat-launcher.tsx");
const content = code("components/ai-chat/message-content.tsx");
const mount = code("components/shared/chat-widget-mount.tsx");

describe("the launcher on a phone", () => {
  it("is drawn at every width, above the tab bar below sm", () => {
    expect(launcher).toMatch(
      /"vr-chat-launcher group fixed right-5 z-50 flex"/,
    );
    expect(launcher).toContain("bottom-(--vr-launcher-bottom-phone)");
    expect(launcher).toContain("--vr-tab-bar-h");
    expect(launcher).toContain("env(safe-area-inset-bottom");
    expect(widget).toContain("LAUNCHER_CLASS");
    expect(mount).toContain("LAUNCHER_CLASS");
    expect(mount).toContain("LAUNCHER_TOAST_HIDE");
  });

  it("is hidden under the open phone sheet", () => {
    expect(widget).toContain('launcherGone && "max-sm:hidden"');
  });

  it("does not stack a second hide-and-show rule on the open state", () => {
    expect(widget).not.toContain('isOpen && "hidden sm:flex"');
  });

  it("does not probe for bottom bars while the panel is open", () => {
    expect(widget).toMatch(/if \(isOpen\) \{/);
  });
});

describe("the launcher on desktop", () => {
  it("is a 48px solid brand round icon button", () => {
    expect(launcher).toContain(
      '"h-12 w-12 items-center justify-center rounded-full"',
    );
    expect(launcher).toContain("bg-primary text-primary-foreground");
  });

  it("carries the Ask AI tooltip, shown on hover and keyboard focus", () => {
    expect(launcher).toContain('t("launcherAsk")');
    expect(launcher).toContain("group-hover:opacity-100");
    expect(launcher).toContain("group-focus-visible:opacity-100");
  });

  it("keeps a focus ring of its own", () => {
    expect(launcher).toContain("focus.ring");
  });
});

describe("the sheet", () => {
  it("is fixed to the screen, full width and the dynamic viewport height", () => {
    expect(widget).toMatch(/fixed inset-x-0 top-0 h-\[100dvh\]/);
    expect(widget).toMatch(/sm:inset-x-auto sm:top-auto sm:h-auto/);
  });

  it("breaks at the same 640px line the sm classes do", () => {
    expect(widget).toContain('SHEET_QUERY = "(max-width: 639px)"');
    expect(widget).not.toContain("pointer: coarse");
  });

  it("pads the side safe areas, the header pads the top, the composer the bottom", () => {
    expect(widget).toContain("env(safe-area-inset-left");
    expect(widget).toContain("env(safe-area-inset-right");
    expect(widget).toContain("env(safe-area-inset-top");
    expect(widget).toContain("env(safe-area-inset-bottom");
  });

  it("is a labelled dialog, modal only as the sheet", () => {
    expect(widget).toContain('role="dialog"');
    expect(widget).toContain("aria-modal={isMobile ? true : undefined}");
    expect(widget).toContain(
      'aria-label={t("panelLabel", { name: BOT_NAME })}',
    );
  });

  it("keeps the assistant name in the header, with a 44px close control", () => {
    expect(widget).toContain("{BOT_NAME}");
    expect(widget).toContain('{t("role")}');
    expect(widget).toMatch(/h-11 w-11 p-0 text-muted-foreground[^"]*sm:hidden/);
    expect(widget).toContain('aria-label={t("close")}');
  });

  it("locks the page behind it and restores the scroll position exactly", () => {
    expect(widget).toContain('s.position = "fixed"');
    expect(widget).toContain("s.top = `-${scrollY}px`");
    // html has scroll-behavior: smooth, so the restore must not glide.
    expect(widget).toMatch(
      /window\.scrollTo\(\{ top: scrollY, left: 0, behavior: "instant" \}\)/,
    );
    // ...and not after a link in a reply has moved to another page.
    expect(widget).toContain("window.location.pathname === startPath");
  });
});

describe("the keyboard", () => {
  it("sizes the sheet from visualViewport height and offsetTop, on resize and scroll", () => {
    expect(widget).toMatch(/setVisualRect\(\{\s*top: vv\.offsetTop/);
    expect(widget).toContain("height: vv.height");
    expect(widget).toContain('vv?.addEventListener("resize", update)');
    expect(widget).toContain('vv?.addEventListener("scroll", update)');
  });

  it("keeps the composer at the bottom of that rectangle, 44px, at 16px", () => {
    // 16px is what stops iOS zooming the page when the field takes focus.
    expect(widget).toMatch(/min-h-11 sm:min-h-9 text-base sm:text-sm/);
    expect(widget).toMatch(/h-11 w-11 sm:h-9 sm:w-9 p-0 shrink-0/);
    expect(widget).toContain("kbOffset > 0");
  });
});

describe("messages", () => {
  it("scroll on their own inside the sheet and stay put while the reader is scrolled up", () => {
    expect(widget).toContain("overflow-y-auto overscroll-contain");
    expect(widget).toContain("if (isPinnedToBottom) scrollToBottom()");
    expect(widget).toContain("distance < 48");
  });

  it("follow a reply that keeps growing after the last chunk, only while pinned", () => {
    expect(widget).toContain("new ResizeObserver(() => scrollToBottom())");
    expect(widget).toMatch(/!isPinnedToBottom \|\|/);
  });

  it("code blocks and tables scroll sideways inside their own block", () => {
    expect(content).toMatch(
      /max-w-full[^"]*overflow-x-auto[^"]*whitespace-pre/,
    );
    expect(content).toMatch(
      /my-2 max-w-full overflow-x-auto"[\s\S]{0,40}<table/,
    );
  });

  it("the bubble is held to its column", () => {
    expect(widget).toContain("max-w-full min-w-0");
  });

  it("starter questions wrap and take a 44px row on a phone", () => {
    expect(widget).toMatch(/min-w-0 flex-1">\{p\}/);
    expect(widget).toMatch(/px-3 py-3 sm:py-2 text-left text-sm sm:text-xs/);
  });
});

describe("closing", () => {
  it("closes on Escape and on the close control", () => {
    expect(widget).toContain('e.key === "Escape"');
    expect(widget).toMatch(/onClick=\{\(\) => setIsOpen\(false\)\}/);
  });

  it("takes the system back gesture: one entry pushed, popstate closes, a different close removes it", () => {
    expect(widget).toContain("window.history.pushState({ vrAiChat: true }");
    expect(widget).toContain('window.addEventListener("popstate", onPop)');
    expect(widget).toMatch(
      /pushed && !popped && window\.history\.state\?\.vrAiChat/,
    );
    expect(widget).toContain("window.history.back()");
  });

  it("closes the sheet when a link in a reply changes the route", () => {
    expect(widget).toContain("lastPathname.current === pathname");
  });

  it("traps Tab in the sheet only", () => {
    expect(widget).toContain(
      "if (isMobile && panelRef.current) trapTabKey(e, panelRef.current)",
    );
  });

  it("makes the page behind the sheet inert, not just the keyboard trap", () => {
    expect(widget).toContain(
      "useInertBackground(isOpen && isMobile, panelRef)",
    );
  });

  it("gives focus back to the control that opened it", () => {
    expect(widget).toContain("openerRef.current = ");
    expect(widget).toContain(
      "(opener?.isConnected ? opener : toggleRef.current)?.focus()",
    );
  });
});

describe("opening it without a button", () => {
  it("handles the empty-prompt event by opening and sending nothing", () => {
    expect(widget).toContain("if (!detail) return;");
    expect(widget).toContain("if (detail.prompt && isLoggedIn)");
  });
});
