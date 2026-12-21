"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowRight, ChevronLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/ui/utils";
import { OVERLAY_PASSTHROUGH } from "@/lib/hooks/use-modal-a11y";
import {
  placeCallout,
  type TourPlacement,
  type TourSide,
} from "@/lib/tour/placement";
import type { AnchorRect } from "@/lib/tour/use-anchor-rect";
import { TourProgress } from "./tour-progress";

export interface TourCalloutProps {
  /** Padded, viewport-clipped anchor box. */
  rect: AnchorRect;
  viewport: { width: number; height: number };
  placement: TourPlacement;
  /** Which step this is, among the steps that are on screen. 1-based. */
  position: number;
  total: number;
  /** The tour's own name, shown above the step title. */
  tourTitle: string;
  title: string;
  body: string;
  /** Identifies the step, so focus and the side choice reset when it changes. */
  stepKey: string;
  canGoBack: boolean;
  isLast: boolean;
  onBack: () => void;
  onAdvance: () => void;
  /** Ends the tour and records it as dismissed. On every step, the last too. */
  onEnd: () => void;
}

/** Width of the callout, before the viewport clamps it on a small screen. */
const CALLOUT_WIDTH = 360;
const GUTTER = 12;

const FOCUSABLE = "button:not([disabled])";

export function TourCallout({
  rect,
  viewport,
  placement,
  position,
  total,
  tourTitle,
  title,
  body,
  stepKey,
  canGoBack,
  isLast,
  onBack,
  onAdvance,
  onEnd,
}: TourCalloutProps) {
  const t = useTranslations("tour");
  const panelRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const bodyId = useId();
  const [size, setSize] = useState({ width: CALLOUT_WIDTH, height: 220 });

  // Measured rather than assumed: the copy varies by a few lines between the
  // shortest and longest step, and the placement maths needs the real height
  // or a callout below a control near the fold gets clamped upward and covers
  // the thing it is pointing at. useLayoutEffect so the first paint is already
  // in the right place instead of visibly jumping there.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const measure = () => {
      const box = panel.getBoundingClientRect();
      setSize((prev) =>
        Math.abs(prev.width - box.width) < 1 &&
        Math.abs(prev.height - box.height) < 1
          ? prev
          : { width: box.width, height: box.height },
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [title, body]);

  // Focus moves into the callout on every step, so a screen reader reads the
  // dialog's name and description and a keyboard user starts at its buttons.
  useEffect(() => {
    panelRef.current?.focus({ preventScroll: true });
  }, [stepKey]);

  // Tab stays inside the callout. The scrim already swallows every click
  // outside it, so a keyboard that could walk onto the page behind would reach
  // controls a pointer cannot. Escape is the runner's, because it ends the
  // tour and records that.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Tab") return;
      const panel = panelRef.current;
      if (!panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!panel.contains(active) || active === panel) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // The side the callout is currently on, fed back into the next placement so
  // it can be sticky. Without it placeCallout decides from scratch on every
  // rect update (which is every animation frame), and an anchor whose height
  // changes by a text line while its step is on screen crosses the "does the
  // callout fit below this" threshold repeatedly, throwing the callout from
  // under the anchor to over it and back at frame rate. State rather than a
  // ref, adjusted during render, which is React's documented shape for a value
  // derived from a prop; cleared on a step change because the next step has
  // its own preferred side.
  const [side, setSide] = useState<TourSide | undefined>(undefined);
  const [sideForStep, setSideForStep] = useState(stepKey);
  if (sideForStep !== stepKey) {
    setSideForStep(stepKey);
    setSide(undefined);
  }

  const placed = placeCallout(rect, size, viewport, placement, side);
  if (placed.side !== side) setSide(placed.side);

  // The pointer is a 10px square rotated 45 degrees. `placed.arrow` is where
  // its CENTRE should sit along the anchored edge, so both offsets are half
  // the square.
  const ARROW_HALF = 5;
  const arrowStyle: Record<string, string | number> = {};
  if (placed.arrow >= 0) {
    if (placed.side === "top" || placed.side === "bottom") {
      arrowStyle.left = placed.arrow - ARROW_HALF;
      arrowStyle[placed.side === "bottom" ? "top" : "bottom"] = -ARROW_HALF;
    } else {
      arrowStyle.top = placed.arrow - ARROW_HALF;
      arrowStyle[placed.side === "right" ? "left" : "right"] = -ARROW_HALF;
    }
  }

  // Safe areas are CSS, not arithmetic: env() has no value to read from
  // script. The clamp keeps the callout off the notch, the home indicator and
  // a landscape phone's rounded corners, while placeCallout's numbers still
  // decide everything on a screen that has none.
  const inset = (edge: "top" | "right" | "bottom" | "left") =>
    `max(${GUTTER}px, env(safe-area-inset-${edge}, 0px))`;

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      tabIndex={-1}
      style={{
        top: `clamp(${inset("top")}, ${placed.top}px, calc(100dvh - ${size.height}px - ${inset("bottom")}))`,
        left: `clamp(${inset("left")}, ${placed.left}px, calc(100vw - ${size.width}px - ${inset("right")}))`,
        width: `min(${CALLOUT_WIDTH}px, calc(100vw - 2 * ${GUTTER}px - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px)))`,
      }}
      // The callout is mounted in the root layout, so to a modal opening over
      // the page it looks like a sibling to be inerted along with everything
      // else behind the dialog. It is not: it is the thing holding End tour.
      {...{ [OVERLAY_PASSTHROUGH]: "" }}
      className="fixed z-100 rounded-lg border bg-card shadow-lg outline-hidden"
    >
      {placed.arrow >= 0 && (
        <span
          aria-hidden="true"
          style={arrowStyle}
          className={cn(
            "absolute h-2.5 w-2.5 rotate-45 border bg-card",
            // Only the two edges facing the anchor keep their border, so the
            // square reads as a spur off the panel rather than a diamond
            // stuck to it.
            placed.side === "bottom" && "border-b-0 border-r-0",
            placed.side === "top" && "border-l-0 border-t-0",
            placed.side === "right" && "border-r-0 border-t-0",
            placed.side === "left" && "border-b-0 border-l-0",
          )}
        />
      )}

      <div className="px-4 pb-3.5 pt-3.5">
        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] uppercase tracking-[0.14em]">
          <span className="min-w-0 text-primary">{tourTitle}</span>
          <span aria-hidden="true" className="text-border">
            /
          </span>
          <span className="shrink-0 tabular-nums text-muted-foreground">
            {t("position", { position, total })}
          </span>
        </div>

        <div className="mt-2.5">
          <TourProgress position={position} total={total} />
        </div>

        <h2
          id={titleId}
          className="mt-3 text-sm font-semibold tracking-tight text-balance text-foreground"
        >
          {title}
        </h2>
        <p
          id={bodyId}
          className="mt-1.5 text-[13px] leading-relaxed text-pretty text-muted-foreground"
        >
          {body}
        </p>
        {/* The step change, said aloud. Focus returning to the same dialog does
            not re-read its new title and description, so the text goes through
            a live region as well. */}
        <span aria-live="polite" className="sr-only">
          {t("announce", { position, total, title, body })}
        </span>
      </div>

      {/* Back and Next share a row by design: the layout gate does not ask
          this row to stack like a dialog footer. */}
      <div
        className="flex items-center justify-between gap-2 border-t border-border/50 px-3 py-2"
        data-shared-row
      >
        <Button
          variant="ghost"
          size="sm"
          onClick={onBack}
          data-primary-action
          disabled={!canGoBack}
          className="h-11 gap-1 px-2 text-xs sm:h-7"
        >
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          {t("back")}
        </Button>

        <div className="flex shrink-0 items-center gap-1">
          {!isLast && (
            <Button
              variant="ghost"
              size="sm"
              onClick={onEnd}
              data-primary-action
              className="h-11 gap-1 px-2 text-xs text-muted-foreground sm:h-7"
            >
              {t("end")}
            </Button>
          )}
          <Button
            size="sm"
            onClick={onAdvance}
            data-primary-action
            className="h-11 shrink-0 gap-1 px-3 text-xs sm:h-7 sm:px-2.5"
          >
            {isLast ? t("finish") : t("next")}
            {!isLast && (
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
