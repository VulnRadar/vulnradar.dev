import { useEffect, type RefObject } from "react";

const ACTIVE = '[aria-current="page"], [aria-selected="true"]';

/**
 * The edge fades a strip carries so it reads as scrolling: the end edge while
 * there is more to the right, the start edge once it has been scrolled, both
 * when it is in the middle. The hook below keeps the two data attributes; a
 * strip adds this to its className. The stacked variant is more specific than
 * either single one, so it wins in the middle without relying on source order.
 */
export const SCROLL_FADE =
  "data-[fade-end=true]:[mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)] data-[fade-start=true]:[mask-image:linear-gradient(to_right,transparent,black_2rem)] data-[fade-start=true]:data-[fade-end=true]:[mask-image:linear-gradient(to_right,transparent,black_2rem,black_calc(100%-2rem),transparent)]";

/**
 * Scrolls a horizontally scrolling tab strip so the active tab is centred, and
 * keeps `data-fade-end` and `data-fade-start` on the strip true while there
 * is more to scroll to on that side, so the strip can fade an edge only when it
 * actually overflows there (SCROLL_FADE).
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
      strip.dataset.fadeStart = String(strip.scrollLeft > 1);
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
