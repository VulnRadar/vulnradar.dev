// @vitest-environment jsdom
/**
 * Opening a scan from History started in the middle of it: the list and the
 * scan are one route, and nothing moved the window when one replaced the
 * other.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, renderHook } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import "../../_helpers/dom";
import { jumpTo, useViewScroll } from "@/lib/hooks/use-view-scroll";

const read = (rel: string) =>
  readFileSync(path.resolve(__dirname, "../../..", rel), "utf8");

const scrollTo = vi.fn((o: ScrollToOptions) => scrolledTo(o.top ?? 0));

/** The window at `y`, with the event a real scroll sends. */
function scrolledTo(y: number) {
  Object.defineProperty(window, "scrollY", { configurable: true, value: y });
  fireEvent.scroll(window);
}

beforeEach(() => {
  scrollTo.mockClear();
  Object.defineProperty(window, "scrollTo", {
    configurable: true,
    value: scrollTo,
  });
  scrolledTo(0);
});

describe("useViewScroll", () => {
  const setup = (view = "") =>
    renderHook(({ view }) => useViewScroll(view), { initialProps: { view } });

  it("starts what was opened at the top", () => {
    const { rerender } = setup();
    scrolledTo(1626);
    rerender({ view: "scan-a" });
    expect(scrollTo).toHaveBeenLastCalledWith({
      top: 0,
      left: 0,
      behavior: "instant",
    });
  });

  it("gives the list back its position, whatever was read in between", () => {
    const { rerender } = setup();
    scrolledTo(1626);
    rerender({ view: "scan-a" });
    scrolledTo(900);
    rerender({ view: "scan-b" });
    expect(window.scrollY).toBe(0);
    scrolledTo(400);
    rerender({ view: "" });
    expect(window.scrollY).toBe(1626);
  });

  it("does not move a page that has only mounted or rendered again", () => {
    const { rerender } = setup("scan-a");
    scrolledTo(300);
    rerender({ view: "scan-a" });
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("starts at the given element when there is one", () => {
    const el = document.createElement("div");
    el.scrollIntoView = vi.fn();
    const ref = { current: el };
    const { rerender } = renderHook(({ view }) => useViewScroll(view, ref), {
      initialProps: { view: "" },
    });
    rerender({ view: "17" });
    expect(el.scrollIntoView).toHaveBeenCalledWith({
      block: "start",
      behavior: "instant",
    });
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("jumps rather than glides", () => {
    jumpTo(50);
    expect(scrollTo).toHaveBeenCalledWith(
      expect.objectContaining({ behavior: "instant" }),
    );
  });
});

describe("pages that swap views in place", () => {
  it.each([
    ["app/history/page.tsx", 'useViewScroll(selectedScanId ?? "")'],
    ["app/dashboard/page.tsx", 'useViewScroll(isIdle ? "" : status)'],
    ["app/teams/page.tsx", "useViewScroll(selectedTeam ?"],
    ["app/repos/page.tsx", 'useViewScroll(activeRepo?.fullName ?? "")'],
    ["app/compare/page.tsx", 'useViewScroll(region === "hosts"'],
    [
      "components/support/support-tickets.tsx",
      "useViewScroll(ticketId === null",
    ],
    ["components/admin/features/support-inbox.tsx", "useViewScroll("],
    ["app/admin/page.tsx", "useViewScroll("],
  ])("%s names the view on screen", (file, call) => {
    expect(read(file)).toContain(call);
  });
});
