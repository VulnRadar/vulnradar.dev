// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { createElement } from "react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { launcherBottoms } from "@/components/ai-chat/chat-launcher";
import { CHAT_LAUNCHER, PHONE_LAUNCHER_GAP } from "@/lib/ui/overlay-offsets";
import {
  FOOTER_GAP,
  LAUNCHER_SIZE,
  clearsLauncher,
  footerLift,
  useFooterStop,
} from "@/components/ai-chat/footer-stop";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

const entry = (
  top: number,
  opts: { intersecting?: boolean; root?: number } = {},
) => ({
  isIntersecting: opts.intersecting ?? true,
  boundingClientRect: { top } as DOMRectReadOnly,
  rootBounds:
    opts.root === undefined ? null : ({ height: opts.root } as DOMRectReadOnly),
});

describe("footerLift", () => {
  it("is 0 while the footer is off screen", () => {
    expect(
      footerLift(entry(900, { intersecting: false, root: 800 }), 800),
    ).toBe(0);
    expect(footerLift(entry(800, { root: 800 }), 800)).toBe(0);
  });

  it("puts the launcher's bottom edge a gap above the footer's top edge", () => {
    // Footer top at 600 in an 800px window: 200px of footer is showing, so the
    // launcher sits 200 + gap up from the bottom.
    expect(footerLift(entry(600, { root: 800 }), 800)).toBe(200 + FOOTER_GAP);
  });

  it("falls back to the window height when the observer reports no root", () => {
    expect(footerLift(entry(500), 900)).toBe(400 + FOOTER_GAP);
  });

  it("follows the footer up the screen", () => {
    const at = (top: number) => footerLift(entry(top, { root: 800 }), 800);
    expect(at(400)).toBeGreaterThan(at(500));
    expect(at(500)).toBeGreaterThan(at(600));
  });

  it("stays at rest when there is no room above the footer", () => {
    const room = LAUNCHER_SIZE + FOOTER_GAP * 2;
    expect(footerLift(entry(room - 1, { root: 800 }), 800)).toBe(0);
    expect(footerLift(entry(-300, { root: 800 }), 800)).toBe(0);
    expect(footerLift(entry(room, { root: 800 }), 800)).toBeGreaterThan(0);
  });
});

/** A footer whose content runs to `right` (jsdom lays nothing out). */
function footerTo(right: number, tag = "footer") {
  const el = document.createElement(tag);
  el.getBoundingClientRect = () => ({ right }) as DOMRect;
  return el;
}

describe("clearsLauncher", () => {
  const launcherLeft = 1440 - 20 - LAUNCHER_SIZE;

  it("is true when the content ends left of the launcher, as on a wide screen", () => {
    expect(clearsLauncher(footerTo(1296), 1440)).toBe(true);
    expect(clearsLauncher(footerTo(launcherLeft - FOOTER_GAP), 1440)).toBe(
      true,
    );
  });

  it("is false when the content runs under the launcher", () => {
    expect(clearsLauncher(footerTo(launcherLeft), 1440)).toBe(false);
    expect(clearsLauncher(footerTo(1440), 1440)).toBe(false);
  });
});

describe("useFooterStop", () => {
  type Callback = (entries: unknown[]) => void;
  let callback: Callback;
  let observed: Element[];

  beforeEach(() => {
    observed = [];
    class StubObserver {
      constructor(cb: Callback) {
        callback = cb;
      }
      observe(el: Element) {
        observed.push(el);
      }
      disconnect() {}
      unobserve() {}
    }
    vi.stubGlobal("IntersectionObserver", StubObserver);
  });

  afterEach(() => {
    cleanup();
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  function Probe({ enabled = true }: { enabled?: boolean }) {
    const lift = useFooterStop(enabled);
    return createElement("output", { "data-testid": "lift" }, String(lift));
  }

  it("watches every element marked data-page-footer and reads the lift from the entry", () => {
    const footer = footerTo(window.innerWidth);
    footer.setAttribute("data-page-footer", "");
    document.body.append(footer);

    const { getByTestId } = render(createElement(Probe));
    expect(observed).toEqual([footer]);
    expect(getByTestId("lift").textContent).toBe("0");

    act(() => callback([{ target: footer, ...entry(550, { root: 800 }) }]));
    expect(getByTestId("lift").textContent).toBe(String(250 + FOOTER_GAP));

    act(() =>
      callback([
        { target: footer, ...entry(900, { intersecting: false, root: 800 }) },
      ]),
    );
    expect(getByTestId("lift").textContent).toBe("0");
  });

  it("takes the highest of several footers", () => {
    const a = footerTo(window.innerWidth, "div");
    const b = footerTo(window.innerWidth, "div");
    const { getByTestId } = render(createElement(Probe));
    act(() =>
      callback([
        { target: a, ...entry(700, { root: 800 }) },
        { target: b, ...entry(600, { root: 800 }) },
      ]),
    );
    expect(getByTestId("lift").textContent).toBe(String(200 + FOOTER_GAP));
  });

  it("leaves the launcher in its corner when the footer content stops short of it", () => {
    const footer = footerTo(200);
    footer.setAttribute("data-page-footer", "");
    document.body.append(footer);
    const { getByTestId } = render(createElement(Probe));
    act(() => callback([{ target: footer, ...entry(450, { root: 800 }) }]));
    expect(getByTestId("lift").textContent).toBe("0");
  });

  it("observes nothing when it is turned off", () => {
    const footer = document.createElement("footer");
    footer.setAttribute("data-page-footer", "");
    document.body.append(footer);
    render(createElement(Probe, { enabled: false }));
    expect(observed).toEqual([]);
  });
});

describe("the launcher over a footer", () => {
  it("rises above it on a desktop and never moves on a phone", () => {
    const rest = launcherBottoms(0, 0);
    const lifted = launcherBottoms(0, 640);
    expect(lifted.desktop).toBe(`max(${rest.desktop}, 640px)`);
    expect(lifted.phone).toBe(rest.phone);
  });

  it("has room under both footers' last line on a phone", () => {
    const src = readFileSync(
      path.resolve(__dirname, "../../../components/scanner/footer.tsx"),
      "utf8",
    );
    const room = PHONE_LAUNCHER_GAP * 2 + CHAT_LAUNCHER.size;
    expect(src.match(/<footer\n\s+data-page-footer/g)).toHaveLength(2);
    expect(src.match(/className="[^"]*max-sm:pb-20[^"]*"/g)).toHaveLength(2);
    expect(room).toBe(20 * 4);
  });
});
