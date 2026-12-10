import { useEffect } from "react";
import { LAUNCHER_BOTTOM_VAR } from "@/lib/ui/overlay-offsets";

/**
 * Publishes the launcher's current `bottom` (a CSS length, or null while no
 * launcher is drawn) as --vr-launcher-bottom on the root element, which the
 * toast viewport stacks above. Removed again when the launcher goes, so the
 * stack falls back to the resting position.
 */
export function usePublishLauncherBottom(bottom: string | null): void {
  useEffect(() => {
    if (bottom === null) return;
    const root = document.documentElement;
    root.style.setProperty(LAUNCHER_BOTTOM_VAR, bottom);
    return () => {
      root.style.removeProperty(LAUNCHER_BOTTOM_VAR);
    };
  }, [bottom]);
}
