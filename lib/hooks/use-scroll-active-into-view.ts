import { useEffect, type RefObject } from "react";

const ACTIVE = '[aria-current="page"], [aria-selected="true"]';

/**
 * Scrolls a horizontally scrolling tab strip so the active tab is centred, and
 * keeps `data-fade-end` on the strip true while there is more to scroll to, so
 * the strip can fade its right edge only when it actually overflows.
 *
 * Without it a strip that remounts (a tab change on a different page) or opens
 * on a deep link starts at scrollLeft 0, and the active tab can sit off screen
 * with the scrollbar hidden and nothing saying the row scrolls.
 *
 * It sets scrollLeft itself instead of calling scrollIntoView, which would also
 * scroll the page vertically to reach the strip. `activeKey` is whatever
 * changes when the active tab does (a pathname, a tab id).
 */
export function useScrollActiveIntoView(
  ref: RefObject<HTMLElement | null>,
  activeKey: string,
) {
  useEffect(() => {
    const strip = ref.current;
    if (!strip) return;

    const syncFade = () => {
      const more = strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1;
      strip.dataset.fadeEnd = String(more);
    };

    // A strip at lg is display:none (clientWidth 0): nothing to centre.
    const active = strip.querySelector<HTMLElement>(ACTIVE);
    if (active && strip.clientWidth > 0) {
      const a = active.getBoundingClientRect();
      const s = strip.getBoundingClientRect();
      strip.scrollLeft += a.left - s.left - (s.width - a.width) / 2;
    }
    syncFade();

    strip.addEventListener("scroll", syncFade, { passive: true });
    window.addEventListener("resize", syncFade);
    return () => {
      strip.removeEventListener("scroll", syncFade);
      window.removeEventListener("resize", syncFade);
    };
  }, [ref, activeKey]);
}
