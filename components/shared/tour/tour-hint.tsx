"use client";

import { Button } from "@/components/ui/button";

/**
 * The one small offer a page makes the first time a person lands on it.
 *
 * Not a modal and not a banner across the page: a card under the header that
 * takes nothing over and names its two answers. Either answer, or finishing
 * the tour some other way, retires it for good (users.ui_state tourHints), so
 * it is shown once per tour per account and never nags. Fixed under the header
 * because the pages' headings sit at different heights and a hint that moves
 * with each of them is a layout shift on every page it appears on.
 */
export function TourHint({
  steps,
  onStart,
  onDismiss,
}: {
  steps: number;
  onStart: () => void;
  onDismiss: () => void;
}) {
  return (
    <aside
      aria-label="Page tour"
      className="fixed right-3 top-[calc(4.75rem+var(--vr-banner-h,0px)+var(--vr-imp-banner-h,0px))] z-40 w-[min(22rem,calc(100vw-1.5rem))] rounded-lg border border-border bg-card p-3 shadow-lg sm:right-6"
    >
      <p className="text-sm text-foreground">
        This page has a {steps}-step tour.
      </p>
      <div className="mt-2 flex items-center gap-1">
        <Button
          size="sm"
          onClick={onStart}
          className="h-11 px-3 text-xs sm:h-8"
        >
          Start
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={onDismiss}
          className="h-11 px-3 text-xs text-muted-foreground sm:h-8"
        >
          No thanks
        </Button>
      </div>
    </aside>
  );
}
