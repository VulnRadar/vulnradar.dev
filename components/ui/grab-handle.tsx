"use client";

import { useEffect, useEffectEvent, useRef } from "react";
import { cn } from "@/lib/ui/utils";

/** Letting go past this share of the sheet's height closes it. */
const CLOSE_RATIO = 0.3;
/** Finger speed at release, in px per ms, that counts as a flick. */
const FLICK = 0.5;
/** Speed is measured over the end of the gesture, not all of it. */
const VELOCITY_WINDOW_MS = 100;

const SPRING_BACK = "transform 200ms cubic-bezier(0, 0, 0.2, 1)";

/** Whether a sheet let go `distance` px below its place closes. */
export function shouldCloseSheet(
  distance: number,
  height: number,
  velocity: number,
): boolean {
  if (distance <= 0 || velocity <= -FLICK) return false;
  return velocity >= FLICK || distance >= height * CLOSE_RATIO;
}

/** Whether anything between the finger and the panel is scrolled down. */
function isScrolled(target: EventTarget | null, panel: HTMLElement): boolean {
  for (
    let el = target as Element | null;
    el && panel.contains(el);
    el = el.parentElement
  ) {
    if (el.scrollTop > 0) return true;
  }
  return false;
}

/**
 * Swipe down to close, on the panel itself. Native listeners because React
 * registers touchmove as passive, and the gesture has to preventDefault the
 * first move: after that the browser owns the touch, and spends it on
 * scrolling or on pull to refresh.
 *
 * A gesture is a drag only when it starts downwards with everything under the
 * finger scrolled to its top. Any other is left alone until the finger lifts.
 */
function bindSheetDrag(
  panel: HTMLElement,
  handle: HTMLElement,
  close: () => void,
): () => void {
  let start: { x: number; y: number } | null = null;
  // Where the finger was when the sheet began to follow it.
  let grabbedAt = 0;
  let dragging = false;
  // From the touch itself: a fast flick, or a busy phone, merges into a single
  // touchmove, and measured from there it would have no distance or speed.
  let moves: { y: number; t: number }[] = [];

  const springBack = () => {
    panel.style.transition = SPRING_BACK;
    panel.style.transform = "";
  };

  const onStart = (e: TouchEvent) => {
    start = null;
    if (dragging) {
      // A second finger: this is no longer a swipe.
      dragging = false;
      springBack();
      return;
    }
    if (
      e.touches.length !== 1 ||
      panel.dataset.state === "closed" ||
      getComputedStyle(handle).display === "none" ||
      isScrolled(e.target, panel)
    )
      return;
    start = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    moves = [{ y: start.y, t: e.timeStamp }];
  };

  const onMove = (e: TouchEvent) => {
    if (!start) return;
    const { clientX: x, clientY: y } = e.touches[0];
    if (!dragging) {
      const down = y - start.y;
      const across = Math.abs(x - start.x);
      if (down === 0 && across === 0) return;
      if (down <= across || !e.cancelable) {
        start = null;
        return;
      }
      dragging = true;
      // From here, not from the touch: the browser holds back the first few
      // pixels, and counting them would make the sheet jump.
      grabbedAt = y;
      // A running entrance would win over the inline transform.
      panel.getAnimations?.().forEach((a) => a.finish());
      panel.style.transition = "none";
    }
    e.preventDefault();
    moves.push({ y, t: e.timeStamp });
    panel.style.transform = `translateY(${Math.max(0, y - grabbedAt)}px)`;
  };

  const onEnd = (e: TouchEvent) => {
    const from = start;
    start = null;
    if (!dragging || !from) return;
    dragging = false;
    const last = moves[moves.length - 1];
    // The last known point before the window, so a finger that rested before
    // letting go reads as still.
    const first =
      moves.findLast((m) => e.timeStamp - m.t >= VELOCITY_WINDOW_MS) ??
      moves[0];
    const velocity = (last.y - first.y) / Math.max(1, e.timeStamp - first.t);
    if (
      e.type === "touchcancel" ||
      !shouldCloseSheet(last.y - from.y, panel.offsetHeight, velocity)
    ) {
      springBack();
      return;
    }
    if (!panel.dataset.state) {
      // Not a Radix panel, so nothing animates it out: finish the slide first.
      panel.style.transition = "transform 150ms ease-out";
      panel.style.transform = "translateY(100%)";
      setTimeout(close, 150);
      return;
    }
    close();
    // Closing is a request: a dialog with unsaved changes stays and asks. Two
    // frames, so the state it was refused in has rendered.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (panel.isConnected && panel.dataset.state !== "closed") springBack();
      }),
    );
  };

  // Opened again during its own exit, the panel is the same element: it comes
  // in from the bottom, not from where the finger left it.
  const onAnimation = (e: AnimationEvent) => {
    if (e.target === panel && panel.dataset.state === "open" && !dragging) {
      panel.style.transition = "";
      panel.style.transform = "";
    }
  };

  panel.addEventListener("touchstart", onStart, { passive: true });
  panel.addEventListener("touchmove", onMove, { passive: false });
  panel.addEventListener("touchend", onEnd);
  panel.addEventListener("touchcancel", onEnd);
  panel.addEventListener("animationstart", onAnimation);
  return () => {
    panel.removeEventListener("touchstart", onStart);
    panel.removeEventListener("touchmove", onMove);
    panel.removeEventListener("touchend", onEnd);
    panel.removeEventListener("touchcancel", onEnd);
    panel.removeEventListener("animationstart", onAnimation);
  };
}

/**
 * The bar at the top of a bottom sheet, and the swipe it promises. Rendering
 * it as a direct child of the panel is what makes that panel swipe down to
 * close, so there is no handle without the gesture; hide it at a breakpoint
 * and the gesture goes with it. Shown for a finger only: a mouse has the close
 * button.
 *
 * `onClose` should do what the sheet's own close button does, so a sheet that
 * asks before it closes asks here too.
 */
export function GrabHandle({
  onClose,
  className,
}: {
  onClose: () => void;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useEffectEvent(onClose);
  useEffect(() => {
    const handle = ref.current;
    const panel = handle?.parentElement;
    if (!handle || !panel) return;
    return bindSheetDrag(panel, handle, () => close());
  }, []);
  return (
    <div
      ref={ref}
      aria-hidden
      className={cn(
        "mx-auto mb-1 mt-2 hidden h-1 w-9 shrink-0 rounded-full bg-muted-foreground/40 pointer-coarse:block",
        className,
      )}
    />
  );
}
