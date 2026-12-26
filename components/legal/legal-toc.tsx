"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Check, ChevronDown } from "lucide-react";

import { BottomSheet } from "@/components/shared/bottom-sheet";
import { cn } from "@/lib/ui/utils";

export interface LegalTocItem {
  id: string;
  label: string;
}

/**
 * The clause whose heading was passed last, so the contents can say where the
 * reader is. A heading counts as passed once it is within the top quarter of
 * the viewport; before the first one is, the first clause is current.
 */
function useCurrentClause(items: LegalTocItem[]): string {
  const [current, setCurrent] = useState(items[0]?.id ?? "");

  useEffect(() => {
    const ids = items.map((item) => item.id);
    const headings = ids
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => el !== null);
    if (headings.length === 0) return;

    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) visible.add(entry.target.id);
          else visible.delete(entry.target.id);
        }
        // Topmost visible clause; when none is in the band, keep the last one.
        const first = ids.find((id) => visible.has(id));
        if (first) setCurrent(first);
      },
      { rootMargin: "-80px 0px -70% 0px" },
    );
    headings.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [items]);

  return current;
}

/**
 * The contents of a legal page. From lg it is a sticky rail in the second
 * column of the page (the grid is set up by LegalShell; this carries
 * data-legal-toc so the shell leaves its column alone), with the current
 * clause marked. Below lg it is one 44px button that names the current clause
 * and opens a bottom sheet with every clause in it, so a phone has the same
 * list the desktop does.
 *
 * Links are plain anchors in the server HTML either way. The sheet's links are
 * intercepted only to close it before scrolling: the dialog holds a scroll
 * lock while it is open, which swallows a jump to a heading behind it.
 */
export function LegalToc({ items }: { items: LegalTocItem[] }) {
  const t = useTranslations("legal");
  const [open, setOpen] = useState(false);
  const current = useCurrentClause(items);
  if (items.length === 0) return null;
  const selected = items.find((item) => item.id === current) ?? items[0];

  function jump(id: string) {
    setOpen(false);
    window.setTimeout(() => {
      document.getElementById(id)?.scrollIntoView();
      window.history.replaceState(null, "", `#${id}`);
    }, 60);
  }

  return (
    <div data-legal-toc className="lg:col-start-2 lg:row-[3/span_200]">
      <div className="lg:hidden">
        <BottomSheet
          open={open}
          onOpenChange={setOpen}
          title={t("onThisPage")}
          trigger={
            <button
              type="button"
              data-primary-action
              className="flex min-h-11 w-full items-center justify-between gap-3 rounded-md border border-border bg-card px-3.5 text-left text-sm transition-colors hover:bg-muted/40 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex min-w-0 items-baseline gap-2">
                <span className="shrink-0 font-semibold text-foreground">
                  {t("onThisPage")}
                </span>
                <span className="min-w-0 truncate text-muted-foreground">
                  {selected.label}
                </span>
              </span>
              <ChevronDown
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground"
              />
            </button>
          }
        >
          <ol className="flex list-none flex-col">
            {items.map((item) => (
              <li key={item.id}>
                <a
                  href={`#${item.id}`}
                  data-primary-action
                  aria-current={
                    item.id === selected.id ? "location" : undefined
                  }
                  onClick={(event) => {
                    event.preventDefault();
                    jump(item.id);
                  }}
                  className={cn(
                    "flex min-h-12 items-center gap-3 rounded-md px-2.5 py-2 text-sm transition-colors hover:bg-muted/60",
                    "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
                    item.id === selected.id
                      ? "bg-muted font-medium text-foreground"
                      : "text-muted-foreground",
                  )}
                >
                  <span className="min-w-0 flex-1 leading-snug">
                    {item.label}
                  </span>
                  {item.id === selected.id && (
                    <Check
                      aria-hidden="true"
                      className="size-4 shrink-0 text-primary"
                    />
                  )}
                </a>
              </li>
            ))}
          </ol>
        </BottomSheet>
      </div>

      <nav
        aria-label={t("onThisPage")}
        className="hidden text-[13.5px] lg:sticky lg:top-24 lg:block"
      >
        <h2 className="mb-2 text-base font-semibold tracking-tight text-foreground">
          {t("onThisPage")}
        </h2>
        <ol className="flex list-none flex-col">
          {items.map((item) => (
            <li key={item.id}>
              <a
                href={`#${item.id}`}
                aria-current={item.id === selected.id ? "location" : undefined}
                // Padding on the link, not around it: the target is the whole
                // 32px row, not the 19px of text inside it.
                className={cn(
                  "block border-l-2 py-1.5 pl-3 leading-snug transition-colors",
                  "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  item.id === selected.id
                    ? "border-primary text-foreground"
                    : "border-border text-muted-foreground hover:text-foreground",
                )}
              >
                {item.label}
              </a>
            </li>
          ))}
        </ol>
      </nav>
    </div>
  );
}
