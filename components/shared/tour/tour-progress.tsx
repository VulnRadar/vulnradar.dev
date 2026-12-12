"use client";

import { useTranslations } from "next-intl";
import { cn } from "@/lib/ui/utils";

/**
 * One segment per step, filled up to and including the current one.
 *
 * A page tour is at most six steps, so a segment each is readable and the
 * rail needs nothing more. Non-interactive on purpose: a step is skipped when
 * its target is not on screen, so a jump target could land on a step that is
 * not there. Moving on is the footer's job.
 */
export function TourProgress({
  position,
  total,
}: {
  /** 1-based, among the steps that are on screen right now. */
  position: number;
  total: number;
}) {
  const t = useTranslations("tour");
  return (
    <div
      role="progressbar"
      aria-label={t("progress")}
      aria-valuemin={1}
      aria-valuemax={total}
      aria-valuenow={position}
      aria-valuetext={t("stepOf", { position, total })}
      className="flex items-center gap-1"
    >
      {Array.from({ length: total }, (_, i) => (
        <span
          key={i}
          className={cn(
            "h-[3px] flex-1 rounded-full",
            i < position ? "bg-primary" : "bg-border",
          )}
        />
      ))}
    </div>
  );
}
