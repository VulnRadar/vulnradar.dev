"use client";

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { jumpTo } from "@/lib/hooks/use-view-scroll";

/**
 * What the admin page does with scrolling when the operator changes tab.
 *
 * Two things, both about the sidebar and the content being separate scrollers:
 *
 * 1. Each tab remembers where the window was. Switching Users -> Audit Log ->
 *    Users used to land back at wherever the shorter tab had clamped the page
 *    to, so a long table lost the operator's place on every round trip. A tab
 *    seen for the first time starts at the top.
 * 2. The active sidebar item is brought into view inside the sidebar's own
 *    scroll box. The sidebar is height-capped and scrolls on its own, so a tab
 *    opened by a deep link or the health banner can sit below its fold.
 *    `block: "nearest"` scrolls the sidebar only as far as needed and never
 *    drags the page.
 */
export function useAdminScroll(
  activeTab: string,
  navRef: RefObject<HTMLElement | null>,
  /** The nav only exists once the panel has loaded; re-run when it appears. */
  navReady: boolean,
) {
  const positions = useRef<Record<string, number>>({});
  const current = useRef(activeTab);
  const first = useRef(true);

  useEffect(() => {
    const onScroll = () => {
      positions.current[current.current] = window.scrollY;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Layout effect so the restore lands before paint: the new tab's content has
  // already replaced the old one in this commit, and the browser's own clamp
  // scroll event fires on a later frame, after `current` points at the new tab.
  useLayoutEffect(() => {
    current.current = activeTab;
    if (first.current) {
      first.current = false;
      return;
    }
    jumpTo(positions.current[activeTab] ?? 0);
  }, [activeTab]);

  useEffect(() => {
    if (!navReady) return;
    const item = navRef.current?.querySelector<HTMLElement>(
      '[aria-current="page"]',
    );
    // jsdom and old engines have no scrollIntoView on every element.
    item?.scrollIntoView?.({ block: "nearest" });
  }, [activeTab, navReady, navRef]);
}
