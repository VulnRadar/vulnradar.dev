"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { CHAT_LAUNCHER } from "@/lib/ui/overlay-offsets";

/**
 * Keeps the desktop launcher off the footer.
 *
 * The launcher floats at the bottom-right while the page scrolls and, once a
 * footer comes up under it, stops at the footer's top edge instead of riding
 * over the links. Footers opt in with `data-page-footer` (the app footer and
 * the marketing footer carry it), so this file names no page and no footer
 * component.
 *
 * An IntersectionObserver reports the footer's position as it enters the
 * viewport, so there is no scroll handler reading layout on every frame. The
 * thresholds are every 1%, which is what makes the callback fire often enough
 * for the launcher to follow the footer up the screen rather than jump.
 */
export const FOOTER_SELECTOR = "[data-page-footer]";

/** Space between the launcher's bottom edge and the footer's top edge. */
export const FOOTER_GAP = 12;
/** The launcher's own size (h-11 w-11), used to tell whether it can fit above a footer. */
export const LAUNCHER_SIZE = CHAT_LAUNCHER.size;

const THRESHOLDS = Array.from({ length: 101 }, (_, i) => i / 100);

type FooterEntry = Pick<
  IntersectionObserverEntry,
  "isIntersecting" | "boundingClientRect" | "rootBounds"
>;

/**
 * How far to raise the launcher's `bottom` so it ends FOOTER_GAP above the
 * footer. This is a bottom offset from the viewport edge, so the caller takes
 * the larger of it and the launcher's resting offset.
 *
 * 0 while the footer is not on screen, and also when there is no room above it
 * (a footer taller than the window that has scrolled past the top): raising
 * the launcher then would push it off the top of the screen, and resting over a
 * footer that fills the window is the lesser harm.
 */
export function footerLift(entry: FooterEntry, fallbackHeight: number): number {
  if (!entry.isIntersecting) return 0;
  const viewportHeight = entry.rootBounds?.height ?? fallbackHeight;
  const top = entry.boundingClientRect.top;
  if (top >= viewportHeight) return 0;
  if (top < LAUNCHER_SIZE + FOOTER_GAP * 2) return 0;
  return viewportHeight - top + FOOTER_GAP;
}

/** `enabled` is false where the launcher is not shown, so a phone observes nothing. */
export function useFooterStop(enabled = true): number {
  const pathname = usePathname();
  const [lift, setLift] = useState(0);

  useEffect(() => {
    if (!enabled || typeof IntersectionObserver === "undefined") return;
    const lifts = new Map<Element, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          lifts.set(entry.target, footerLift(entry, window.innerHeight));
        }
        const next = Math.round(Math.max(0, ...lifts.values()));
        setLift((prev) => (prev === next ? prev : next));
      },
      { threshold: THRESHOLDS },
    );

    // A footer can mount after this effect (a page that streams in, a route
    // change), so the document is looked at again on DOM changes. observe() on
    // an element that is already watched does nothing, and the scan is queued
    // to a frame so a burst of mutations costs one querySelectorAll.
    let frame = 0;
    const scan = () => {
      frame = 0;
      document
        .querySelectorAll(FOOTER_SELECTOR)
        .forEach((el) => observer.observe(el));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(scan);
    };
    scan();
    const mutations = new MutationObserver(schedule);
    mutations.observe(document.body, { childList: true, subtree: true });

    return () => {
      mutations.disconnect();
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
      setLift(0);
    };
  }, [enabled, pathname]);

  return lift;
}
