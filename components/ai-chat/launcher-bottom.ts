import { useEffect } from "react";
import {
  LAUNCHER_BOTTOM_PHONE_VAR,
  LAUNCHER_BOTTOM_VAR,
  LAUNCHER_CLEAR_VAR,
} from "@/lib/ui/overlay-offsets";

/**
 * Publishes the launcher's current `bottom` on desktop and on a phone (CSS
 * lengths, or null while no launcher is drawn) as --vr-launcher-bottom and
 * --vr-launcher-bottom-phone on the root element, which the toast stacks sit
 * above. Removed again when the launcher goes, so the stacks fall back to the
 * resting position.
 */
export function usePublishLauncherBottom(
  bottoms: { desktop: string; phone: string; clear: string } | null,
): void {
  const desktop = bottoms?.desktop;
  const phone = bottoms?.phone;
  const clear = bottoms?.clear;
  useEffect(() => {
    if (desktop === undefined || phone === undefined || clear === undefined)
      return;
    const root = document.documentElement;
    root.style.setProperty(LAUNCHER_BOTTOM_VAR, desktop);
    root.style.setProperty(LAUNCHER_BOTTOM_PHONE_VAR, phone);
    root.style.setProperty(LAUNCHER_CLEAR_VAR, clear);
    return () => {
      root.style.removeProperty(LAUNCHER_BOTTOM_VAR);
      root.style.removeProperty(LAUNCHER_BOTTOM_PHONE_VAR);
      root.style.removeProperty(LAUNCHER_CLEAR_VAR);
    };
  }, [desktop, phone, clear]);
}
