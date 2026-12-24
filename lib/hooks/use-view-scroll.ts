"use client";

import { useEffect, useRef, type RefObject } from "react";
import { useIsomorphicLayoutEffect } from "@/lib/ui/use-isomorphic-layout-effect";

/**
 * Puts the window at `top` at once. `window.scrollTo(0, y)` does not:
 * app/globals.css sets scroll-behavior: smooth on the root, so the plain form
 * glides there from wherever the last view was, over the new view.
 */
export function jumpTo(top: number): void {
  window.scrollTo({ top, left: 0, behavior: "instant" });
}

/**
 * Scrolling for a page that swaps one view for another in place, by state or
 * by a query param (?scan=, ?team=, ?ticket=) and not by a route change. The
 * router scrolls a new route to its top; nothing does that for these, so a
 * view opened at whatever offset the list had been read to.
 *
 * `view` names what is on screen: "" for the page's own list, anything else
 * for what was opened from it. Something opened starts at its top, and the
 * list gets back the position it was left at. `startRef` is where an opened
 * view starts when that is below other content (an admin panel); without it,
 * that is the top of the page.
 */
export function useViewScroll(
  view: string,
  startRef?: RefObject<HTMLElement | null>,
): void {
  const listTop = useRef(0);
  const current = useRef(view);

  // Recorded as it happens. By the time the view has changed, a shorter one
  // has already clamped the window and the old position is gone.
  useEffect(() => {
    const onScroll = () => {
      if (current.current === "") listTop.current = window.scrollY;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // A layout effect, so the jump lands before the new view is painted.
  useIsomorphicLayoutEffect(() => {
    if (current.current === view) return;
    current.current = view;
    if (view === "") {
      jumpTo(listTop.current);
      return;
    }
    const start = startRef?.current;
    if (start) start.scrollIntoView({ block: "start", behavior: "instant" });
    else jumpTo(0);
  }, [view, startRef]);
}
