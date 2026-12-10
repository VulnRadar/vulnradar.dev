"use client";

import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/ui/utils";

/** Below Tailwind's sm. The same cut every other `sm:` rule on the page uses. */
const PHONE_QUERY = "(max-width: 639px)";

/**
 * Open-or-closed state for a block that is collapsed on a phone and simply
 * there from sm up.
 *
 * It starts open on the server and on the first client render, so a desktop
 * visitor, a crawler and a visitor with scripts off all get the full text, and
 * the markup matches between server and client. A phone closes it right after
 * mount. The blocks that use this sit below the hero, so the change happens
 * off screen and moves nothing the visitor is looking at.
 */
export function useOpenUnlessPhone(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    const phone = window.matchMedia(PHONE_QUERY);
    // Leaving the phone width (a rotated phone, a resized window) opens it
    // again: from sm up the summary click is swallowed, so a block left closed
    // there would have no way back.
    const sync = () => setOpen(!phone.matches);
    // oxlint-disable-next-line react/set-state-in-effect -- one-shot post-mount read of the viewport; the server markup is always the open one
    if (phone.matches) setOpen(false);
    phone.addEventListener("change", sync);
    return () => phone.removeEventListener("change", sync);
  }, []);
  return [open, setOpen];
}

interface PhoneDisclosureProps {
  summary: ReactNode;
  children: ReactNode;
  className?: string;
  summaryClassName?: string;
}

/**
 * A <details> that is a tap-to-open row on a phone and plain, always-open text
 * from sm up (the summary becomes a static heading there).
 *
 * shortcut: on a wide screen the summary is still a <summary>, so it is
 * announced as expandable while its click is swallowed. Upgrade to separate
 * markup per breakpoint if a screen-reader pass flags it.
 */
export function PhoneDisclosure({
  summary,
  children,
  className,
  summaryClassName,
}: PhoneDisclosureProps) {
  const [open, setOpen] = useOpenUnlessPhone();

  function onSummaryClick(event: MouseEvent<HTMLElement>) {
    if (!window.matchMedia(PHONE_QUERY).matches) event.preventDefault();
  }

  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className={cn("group", className)}
    >
      <summary
        onClick={onSummaryClick}
        className={cn(
          "flex list-none items-center justify-between gap-3 rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-12 max-sm:cursor-pointer [&::-webkit-details-marker]:hidden",
          summaryClassName,
        )}
      >
        {summary}
        <ChevronDown
          aria-hidden="true"
          className="h-4 w-4 shrink-0 text-muted-foreground group-open:rotate-180 sm:hidden"
        />
      </summary>
      {children}
    </details>
  );
}
