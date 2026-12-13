"use client";

import { useSyncExternalStore } from "react";

/** Tailwind's `sm` breakpoint from below: where a phone's layout takes over. */
export const PHONE_QUERY = "(max-width: 639px)";

/**
 * Whether a media query matches, read through useSyncExternalStore so the
 * server render and the hydration pass agree (both say `false`) and the client
 * then corrects itself without a tearing warning.
 *
 * Only for the places where the markup itself has to differ, such as a
 * dropdown on a desktop and a bottom sheet on a phone. Anything that can be
 * done with a breakpoint class should be, because CSS has no flash.
 */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (typeof window.matchMedia !== "function") return () => {};
      const mq = window.matchMedia(query);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () =>
      typeof window.matchMedia === "function" &&
      window.matchMedia(query).matches,
    () => false,
  );
}
