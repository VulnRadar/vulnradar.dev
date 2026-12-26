"use client";

import { useRef } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/ui/utils";
import {
  SCROLL_FADE,
  useScrollActiveIntoView,
} from "@/lib/hooks/use-scroll-active-into-view";

export interface CategoryTab {
  href: string;
  label: string;
  count: number | string;
}

/**
 * The category browser below lg, where the rail beside the list does not fit:
 * one scrolling row of links with the count on each, "All" first and current.
 * The links are the same ones the rail has, so nothing is reachable from one
 * and not the other. The edge fade says the row scrolls.
 */
export function CategoryTabs({ tabs }: { tabs: CategoryTab[] }) {
  const t = useTranslations("checks");
  const ref = useRef<HTMLElement>(null);
  useScrollActiveIntoView(ref, "all");

  return (
    <nav
      ref={ref}
      aria-label={t("categoriesNav")}
      className={cn(
        "flex gap-0.5 scroll-x-only scrollbar-hide border-b border-border lg:hidden",
        SCROLL_FADE,
      )}
    >
      {tabs.map((tab, i) => (
        <Link
          key={tab.href}
          href={tab.href}
          aria-current={i === 0 ? "page" : undefined}
          className={cn(
            "-mb-px flex min-h-11 shrink-0 items-center gap-1 whitespace-nowrap border-b-2 px-3 text-sm font-medium transition-colors",
            "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
            i === 0
              ? "border-primary text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          {tab.label}
          <span className="text-xs font-normal tabular-nums text-muted-foreground">
            {tab.count}
          </span>
        </Link>
      ))}
    </nav>
  );
}
