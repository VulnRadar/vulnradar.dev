"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { CHAT_LAUNCHER } from "@/lib/ui/overlay-offsets";

/**
 * Keeps the launcher off the footer, from sm up (a phone's launcher never
 * moves: see launcherBottoms in chat-launcher.tsx).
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
/** The launcher's own size (h-12 w-12), used to tell whether it can fit above a footer. */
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

/**
 * True when the footer's content ends left of the launcher, so the launcher
 * can rest in its corner over the footer's empty margin. On a wide screen the
 * max-w-6xl content stops well short of the corner, and lifting there parked
 * the launcher mid-screen on a short page like /demo.
 */
export function clearsLauncher(
  footer: Element,
  viewportWidth: number,
): boolean {
  const content = footer.firstElementChild ?? footer;
  const right =
    content.getBoundingClientRect().right -
    (parseFloat(getComputedStyle(content).paddingRight) || 0);
  const launcherLeft = viewportWidth - CHAT_LAUNCHER.inset - LAUNCHER_SIZE;
  return right + FOOTER_GAP <= launcherLeft;
}

// The launcher that replaces another starts where it left off, not at rest.
let lastLift = 0;

/** `enabled` is false where the launcher is not shown, so nothing is observed. */
export function useFooterStop(enabled = true): number {
  const pathname = usePathname();
  const [lift, setLift] = useState(lastLift);

  useEffect(() => {
    if (!enabled || typeof IntersectionObserver === "undefined") return;
    const lifts = new Map<Element, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          lifts.set(
            entry.target,
            clearsLauncher(entry.target, window.innerWidth)
              ? 0
              : footerLift(entry, window.innerHeight),
          );
        }
        const next = Math.round(Math.max(0, ...lifts.values()));
        lastLift = next;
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
    // A width change moves the footer's content toward or away from the
    // corner without changing its intersection, so nothing else would re-run.
    const rewatch = () => {
      observer.disconnect();
      schedule();
    };
    window.addEventListener("resize", rewatch);

    return () => {
      window.removeEventListener("resize", rewatch);
      mutations.disconnect();
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
      setLift(0);
    };
  }, [enabled, pathname]);

  return lift;
}
