"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/ui/utils";
import { useDocsText } from "./docs-context";
import type { TocItem } from "./docs-types";

/** The element DocsRelated portals into, above the contents list. */
export const DOCS_RAIL_SLOT_ID = "docs-rail-slot";

/**
 * What both side rails share: each scrolls on its own (the page never has to
 * scroll to reach the rest of a long list), stops scrolling the page when the
 * pointer is over it, and fades out over its last 40px instead of being cut
 * off mid-row. The padding is the same 40px, so the last entry can scroll
 * clear of the fade.
 */
export const DOCS_RAIL_FADE_PX = 40;
export const DOCS_RAIL_SCROLL =
  "overflow-y-auto overscroll-contain pb-10 [scrollbar-width:thin] [mask-image:linear-gradient(to_bottom,black_calc(100%-40px),transparent)]";

/**
 * Keeps `item` inside the rail's own viewport. Assigned to scrollTop rather
 * than using scrollIntoView, which would also scroll the window and undo the
 * reader's position on every section change.
 */
export function scrollRailToItem(
  rail: HTMLElement,
  item: HTMLElement,
  bottomInset = 0,
) {
  const top = item.offsetTop;
  const bottom = top + item.offsetHeight;
  const visibleHeight = rail.clientHeight - bottomInset;
  if (top < rail.scrollTop) rail.scrollTop = top;
  else if (bottom > rail.scrollTop + visibleHeight) {
    rail.scrollTop = bottom - visibleHeight;
  }
}

interface DocsTocProps {
  items: TocItem[];
  activeSection: string;
}

/** The rail on the right, shown only where there is room for a third column. */
export function DocsToc({ items, activeSection }: DocsTocProps) {
  const t = useDocsText();
  const railRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const rail = railRef.current;
    const active = rail?.querySelector<HTMLElement>('[aria-current="true"]');
    if (rail && active) scrollRailToItem(rail, active, DOCS_RAIL_FADE_PX);
  }, [activeSection]);

  if (items.length === 0) return null;

  return (
    <aside className="hidden xl:block w-56 shrink-0">
      {/* Same offsets as the sidebar (docs-sidebar.tsx): the nav above moves
          down by the banner heights, so this has to as well. */}
      <div
        ref={railRef}
        className={cn(
          "sticky top-[calc(4rem+var(--vr-banner-h,0px)+var(--vr-imp-banner-h,0px))] max-h-[calc(100vh-4rem-var(--vr-banner-h,0px)-var(--vr-imp-banner-h,0px))] pt-8 px-4 transition-[top] duration-300",
          DOCS_RAIL_SCROLL,
        )}
      >
        <div id={DOCS_RAIL_SLOT_ID} />
        <h2 className="mb-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {t("On this page")}
        </h2>
        <nav
          aria-label={t("On this page")}
          className="border-l border-border/50"
        >
          {items.map((item) => (
            <a
              key={item.id}
              href={`#${item.id}`}
              aria-current={activeSection === item.id ? "true" : undefined}
              className={cn(
                "-ml-px block border-l-2 py-1.5 pl-4 text-sm transition-colors",
                "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset rounded-r-sm",
                item.level === 2 && "pl-7 text-[13px]",
                activeSection === item.id
                  ? "border-primary font-medium text-primary"
                  : "border-transparent text-muted-foreground hover:border-border hover:text-foreground",
              )}
            >
              {t(item.label)}
            </a>
          ))}
        </nav>
      </div>
    </aside>
  );
}
