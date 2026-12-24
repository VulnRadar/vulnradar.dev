"use client";

import { useEffect } from "react";
import { TOAST_PRESENT_ATTR } from "@/lib/ui/overlay-offsets";

let showing = 0;

/**
 * Marks the root element while any toast is on screen, from either toast
 * stack (components/ui/toaster.tsx and the site notices). The closed chat
 * launcher and its callout hide on that attribute, in CSS, and the toast
 * takes the corner. A count, not a flag, because the two stacks can overlap.
 */
export function usePublishToastPresence(visible: boolean): void {
  useEffect(() => {
    if (!visible) return;
    const root = document.documentElement;
    showing += 1;
    root.setAttribute(TOAST_PRESENT_ATTR, "");
    return () => {
      showing -= 1;
      if (showing <= 0) {
        showing = 0;
        root.removeAttribute(TOAST_PRESENT_ATTR);
      }
    };
  }, [visible]);
}
