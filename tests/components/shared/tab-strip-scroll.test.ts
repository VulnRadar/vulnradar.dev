import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

// The effect runs where the strip is mounted; here it runs on the spot.
let cleanup: (() => void) | void;
vi.mock("react", () => ({
  useEffect: (fn: () => (() => void) | void) => {
    cleanup = fn();
  },
}));

import { useScrollActiveIntoView } from "@/lib/hooks/use-scroll-active-into-view";

function fakeStrip(opts: {
  clientWidth: number;
  scrollWidth: number;
  scrollLeft?: number;
  stripLeft: number;
  active?: { left: number; width: number };
}) {
  const listeners: Record<string, () => void> = {};
  const max = Math.max(0, opts.scrollWidth - opts.clientWidth);
  let left = opts.scrollLeft ?? 0;
  const strip = {
    clientWidth: opts.clientWidth,
    scrollWidth: opts.scrollWidth,
    // A browser clamps scrollLeft to the scrollable range.
    get scrollLeft() {
      return left;
    },
    set scrollLeft(v: number) {
      left = Math.min(max, Math.max(0, v));
    },
    dataset: {} as Record<string, string>,
    querySelector: vi.fn(() =>
      opts.active
        ? {
            getBoundingClientRect: () => ({
              left: opts.active!.left,
              width: opts.active!.width,
            }),
          }
        : null,
    ),
    getBoundingClientRect: () => ({
      left: opts.stripLeft,
      width: opts.clientWidth,
    }),
    addEventListener: vi.fn((e: string, fn: () => void) => {
      listeners[e] = fn;
    }),
    removeEventListener: vi.fn(),
  };
  return { strip, listeners };
}

describe("useScrollActiveIntoView", () => {
  beforeEach(() => {
    vi.stubGlobal("window", {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    cleanup = undefined;
  });

  it("scrolls the active tab into view and stops fading at the end", () => {
    // 358px strip, 409px of tabs, the fourth tab (90px wide) at x=300.
    const { strip } = fakeStrip({
      clientWidth: 358,
      scrollWidth: 409,
      stripLeft: 0,
      active: { left: 300, width: 90 },
    });
    useScrollActiveIntoView({ current: strip as never }, "/public-scans");
    expect(strip.querySelector).toHaveBeenCalledWith(
      '[aria-current="page"], [aria-selected="true"]',
    );
    // 300 - (358 - 90) / 2 = 166, clamped to 409 - 358 = 51: the end, no fade.
    expect(strip.scrollLeft).toBe(51);
    expect(strip.dataset.fadeEnd).toBe("false");
  });

  it("drops the fade once the strip is scrolled to its end, and picks it up on scroll", () => {
    const { strip, listeners } = fakeStrip({
      clientWidth: 358,
      scrollWidth: 409,
      scrollLeft: 51,
      stripLeft: 0,
    });
    useScrollActiveIntoView({ current: strip as never }, "a");
    expect(strip.dataset.fadeEnd).toBe("false");
    strip.scrollLeft = 0;
    listeners.scroll();
    expect(strip.dataset.fadeEnd).toBe("true");
  });

  it("does not fade a strip that fits, and leaves a hidden strip alone", () => {
    const fits = fakeStrip({
      clientWidth: 600,
      scrollWidth: 600,
      stripLeft: 0,
    });
    useScrollActiveIntoView({ current: fits.strip as never }, "a");
    expect(fits.strip.dataset.fadeEnd).toBe("false");

    const hidden = fakeStrip({
      clientWidth: 0,
      scrollWidth: 0,
      stripLeft: 0,
      active: { left: 300, width: 90 },
    });
    useScrollActiveIntoView({ current: hidden.strip as never }, "a");
    expect(hidden.strip.scrollLeft).toBe(0);
  });

  it("removes what it added", () => {
    const { strip } = fakeStrip({
      clientWidth: 1,
      scrollWidth: 1,
      stripLeft: 0,
    });
    useScrollActiveIntoView({ current: strip as never }, "a");
    (cleanup as () => void)();
    expect(strip.removeEventListener).toHaveBeenCalledWith(
      "scroll",
      expect.any(Function),
    );
  });
});

describe("the scrolling strips use it", () => {
  it.each([
    ["components/history/history-view-tabs.tsx", "stripRef"],
    ["app/profile/page.tsx", "mobileTabStripRef"],
    ["components/docs/docs-tab-strip.tsx", "listRef"],
  ])("%s", (file, ref) => {
    const src = read(file);
    expect(src).toContain('from "@/lib/hooks/use-scroll-active-into-view"');
    expect(src).toContain(`useScrollActiveIntoView(${ref},`);
    expect(src).toContain(`ref={${ref}}`);
    // Either spelled out, or through the shared SCROLL_FADE that spells it.
    expect(
      src.includes("data-[fade-end=true]:[mask-image:") ||
        src.includes("SCROLL_FADE"),
    ).toBe(true);
    // One copy of the centring, not one per strip.
    expect(src).not.toMatch(/\.scrollLeft\s*=/);
  });
});
