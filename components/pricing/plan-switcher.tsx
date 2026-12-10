"use client";

import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";

interface PlanSwitcherProps {
  plans: { id: string; name: string }[];
  value: string;
  onChange: (planId: string) => void;
  /** Names the control for a screen reader, since two of these sit on /pricing. */
  label: string;
  className?: string;
}

/**
 * The phone's replacement for a four-column rail and a sideways-scrolling
 * table: one plan at a time, picked here. Four equal segments, each 44px tall
 * (the touch minimum), so every plan is one tap away and nothing scrolls
 * sideways. Same segmented grammar as the billing toggle above it.
 *
 * Phones only (`sm:hidden`): from sm up the page shows every plan side by side.
 */
export function PlanSwitcher({
  plans,
  value,
  onChange,
  label,
  className,
}: PlanSwitcherProps) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "grid grid-cols-4 gap-0.5 bg-muted/50 rounded-lg border border-border/50 p-1 sm:hidden",
        className,
      )}
    >
      {plans.map((plan) => (
        <button
          key={plan.id}
          type="button"
          aria-pressed={value === plan.id}
          onClick={() => onChange(plan.id)}
          className={cn(
            "min-h-11 rounded-md px-2 text-sm font-medium transition-colors",
            focus.ring,
            value === plan.id
              ? "bg-background text-foreground shadow-xs"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {plan.name}
        </button>
      ))}
    </div>
  );
}
