"use client";

import { useEffect, useEffectEvent } from "react";
import { ROUTES } from "@/lib/config/client-constants";

/** For a control that opens /dashboard without being a link (the command palette). */
export const DASHBOARD_HOME_EVENT = "vr:dashboard-home";

/**
 * Runs `onHome` when a plain link to /dashboard is clicked while already on it:
 * the logo, the nav's Scanner link, the phone tab bar.
 *
 * Such a click only changes the query string, so nothing remounts and the page
 * has to put itself back. Watching the URL is not enough: a failed scan has no
 * param of its own to lose, and on a clean /dashboard nothing changes at all.
 */
export function useDashboardLink(onHome: () => void): void {
  const run = useEffectEvent(onHome);
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      // A new-tab click leaves this page as it is.
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
        return;
      const link = (e.target as Element | null)?.closest?.("a[href]");
      if (link?.getAttribute("href") === ROUTES.DASHBOARD) run();
    };
    const onEvent = () => run();
    document.addEventListener("click", onClick);
    window.addEventListener(DASHBOARD_HOME_EVENT, onEvent);
    return () => {
      document.removeEventListener("click", onClick);
      window.removeEventListener(DASHBOARD_HOME_EVENT, onEvent);
    };
  }, []);
}
