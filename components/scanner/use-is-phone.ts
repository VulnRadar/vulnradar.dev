import { useSyncExternalStore } from "react";

/** Tailwind's `sm` breakpoint, which is where the scan form changes shape. */
const PHONE_QUERY = "(max-width: 639px)";

function read(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia(PHONE_QUERY).matches
  );
}

function subscribe(onChange: () => void) {
  if (typeof window.matchMedia !== "function") return () => {};
  const query = window.matchMedia(PHONE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/**
 * True below the `sm` breakpoint. The server and the first client render both
 * say false, so hydration matches and the desktop branch paints first; a phone
 * switches before the person can reach the control that depends on it.
 */
export function useIsPhone(): boolean {
  return useSyncExternalStore(subscribe, read, () => false);
}
