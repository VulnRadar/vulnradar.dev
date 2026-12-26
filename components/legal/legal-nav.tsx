"use client";

import { useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/ui/utils";
import {
  SCROLL_FADE,
  useScrollActiveIntoView,
} from "@/lib/hooks/use-scroll-active-into-view";
import { LEGAL_NAV_PAGES } from "./legal-pages";

/**
 * The six documents as one underline tab row, the same shape the product's
 * other page-level tab rows use. It scrolls on a phone (the labels are wider
 * than 343px together), with the edge fade that says so, and the current
 * document is scrolled into view when the page opens on a deep one.
 */
export function LegalNav() {
  const t = useTranslations("legal");
  const pathname = usePathname();
  const ref = useRef<HTMLElement>(null);
  useScrollActiveIntoView(ref, pathname);

  return (
    <nav
      ref={ref}
      aria-label={t("documents")}
      className={cn(
        "flex gap-0.5 scroll-x-only scrollbar-hide border-b border-border",
        SCROLL_FADE,
      )}
    >
      {LEGAL_NAV_PAGES.map((page) => {
        const isActive = pathname === page.href;
        return (
          <Link
            key={page.href}
            href={page.href}
            aria-current={isActive ? "page" : undefined}
            className={cn(
              // The underline sits on the row's own rule (-mb-px), the same
              // geometry as the docs and history tab rows.
              "-mb-px flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-2 px-3 text-sm font-medium transition-colors",
              "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              isActive
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t(`pages.${page.key}.short`)}
          </Link>
        );
      })}
    </nav>
  );
}
