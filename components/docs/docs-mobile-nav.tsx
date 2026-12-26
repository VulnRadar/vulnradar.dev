"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/ui/utils";
import { useInertBackground } from "@/lib/hooks/use-modal-a11y";
import { ChevronDown, Search, X } from "lucide-react";
import { GrabHandle } from "@/components/ui/grab-handle";
import {
  DOCS_SECTION_HEADING,
  docsAudienceGroups,
  docsPageContext,
  isNavItemActive,
} from "./docs-nav";
import { useDocsContext, useDocsText } from "./docs-context";
import {
  DocsTabStrip,
  panelDomId,
  tabDomId,
  type DocsTabDef,
} from "./docs-tab-strip";
import type { TocItem } from "./docs-types";

export type DocsDrawerTab = "page" | "all";

/** A page with an outline opens on it: that is why the bar got pressed. */
export function defaultDrawerTab(tocItems: TocItem[]): DocsDrawerTab {
  return tocItems.length > 0 ? "page" : "all";
}

/**
 * The bar under the site nav, in flow and sticky: one 44px picker that says
 * where you are (the group and the page, "Using VulnRadar: Scheduled Scans")
 * and opens the sheet of every page, and a 44px search button beside it. It
 * replaced a floating pill that sat over the content, and it stays until the
 * right rail exists at xl so a laptop-width reader still has the outline: from
 * lg the sidebar is there and carries search, so the picker then names the
 * section of the page you are reading ("On this page: Roles") and the sheet
 * opens on its outline.
 */
export function DocsMobileBar({
  tocItems,
  activeSection,
  isOpen,
  onOpen,
}: {
  tocItems: TocItem[];
  activeSection: string;
  isOpen: boolean;
  onOpen: () => void;
}) {
  const pathname = usePathname();
  const { openSearch } = useDocsContext();
  const t = useDocsText();
  const { section, current } = docsPageContext(pathname);
  const onPage =
    tocItems.find((item) => item.id === activeSection) ?? tocItems[0];

  return (
    <div
      className={cn(
        "sticky top-[calc(3.5rem+var(--vr-banner-h,0px)+var(--vr-imp-banner-h,0px))] z-30 h-14 -mx-4 -mt-6 mb-6 flex items-center gap-2 border-b border-border/50 bg-background/95 px-4 backdrop-blur-xs transition-[top] duration-300 sm:-mx-6 sm:-mt-8 sm:px-6 lg:-mx-10 lg:-mt-10 lg:mb-10 lg:px-10",
        tocItems.length > 0 ? "xl:hidden" : "lg:hidden",
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        aria-expanded={isOpen}
        aria-controls="docs-mobile-nav"
        data-primary-action
        className="flex min-h-11 min-w-0 flex-1 items-center justify-between gap-2 rounded-md border border-border bg-card px-3 text-left text-sm transition-colors hover:bg-muted/40 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="min-w-0 truncate">
          {onPage ? (
            <span className="hidden lg:inline">
              {t("On this page")}: {t(onPage.label)}
            </span>
          ) : null}
          <span className={onPage ? "lg:hidden" : undefined}>
            {section && (
              // Not on a phone: with it, half the languages are cut off, and
              // the sheet this opens shows the section.
              <span className="hidden text-muted-foreground sm:inline">
                {t(section.title)}:{" "}
              </span>
            )}
            {current ? t(current.label) : t("All docs")}
          </span>
        </span>
        <ChevronDown
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
      </button>
      <button
        type="button"
        onClick={openSearch}
        aria-label={t("Search the docs")}
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-md border border-border bg-card text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring lg:hidden"
      >
        <Search aria-hidden="true" className="size-4" />
      </button>
    </div>
  );
}

interface DocsMobileNavProps {
  tocItems: TocItem[];
  activeSection: string;
  /** Which tab to open on; null while the drawer is closed. */
  openTab: DocsDrawerTab | null;
  onClose: () => void;
}

/** Mounted only while open, so every opening starts on its default tab. */
export function DocsMobileNav({ openTab, ...rest }: DocsMobileNavProps) {
  if (openTab === null) return null;
  return <DocsDrawer initialTab={openTab} {...rest} />;
}

function DocsDrawer({
  tocItems,
  activeSection,
  initialTab,
  onClose,
}: Omit<DocsMobileNavProps, "openTab"> & { initialTab: DocsDrawerTab }) {
  const pathname = usePathname();
  const { section: currentSection } = docsPageContext(pathname);
  const { openSearch } = useDocsContext();
  const t = useDocsText();
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [tab, setTab] = useState<DocsDrawerTab>(initialTab);
  const baseId = useId().replace(/:/g, "");
  const tabs: (DocsTabDef & { id: DocsDrawerTab })[] = [
    { id: "all", label: t("All docs") },
  ];
  if (tocItems.length > 0) tabs.unshift({ id: "page", label: t("This page") });

  // This drawer declares aria-modal="true", which promises the page behind it
  // is inert. Shared with every modal in the product rather than written a
  // third time.
  useInertBackground(true, panelRef);

  // Escape closes the drawer, and focus moves into it on open so a keyboard
  // user is not left tabbing through the page behind it.
  //
  // The drawer declares aria-modal="true", so Tab has to stay inside it: it
  // used to walk straight out into the fully focusable page behind, which
  // tells a screen-reader user the content behind is inert when it is not.
  // The page also scroll-chained at the drawer's ends, so reaching the bottom
  // of the nav started scrolling the article underneath.
  useEffect(() => {
    // a11y (SC 2.4.3): remember where focus came from. Closing with Escape or
    // the X used to drop focus to <body>, so the next Tab restarted at the
    // top of the document rather than at the trigger the user opened this
    // from, halfway down a docs page.
    const previouslyFocused = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const panel = panelRef.current;
      if (!panel) return;
      const focusable = panel.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !panel.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (
        !event.shiftKey &&
        (active === last || !panel.contains(active))
      ) {
        // The `!panel.contains(active)` half was only on the Shift+Tab branch.
        // If focus ever landed outside the drawer (an async re-render between
        // open and the first Tab), forward Tab had no way to pull it back.
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus();
    };
  }, [onClose]);

  // Centre the current link, in the drawer's own scroller. A long list opened
  // at its top put the page you are on a full screen below the fold.
  useEffect(() => {
    const scroller = scrollerRef.current;
    const link = scroller?.querySelector<HTMLElement>("[aria-current]");
    if (scroller && link) {
      scroller.scrollTop =
        link.offsetTop - scroller.clientHeight / 2 + link.offsetHeight / 2;
    }
  }, [tab]);

  return (
    <div className="xl:hidden fixed inset-0 z-40">
      {/* The page behind, dimmed. A tap on it closes the sheet, as it does on
          every other bottom sheet. It stops under the site nav (z-50), so the
          nav's own menu button stays reachable. */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className="absolute inset-0 bg-background/70 backdrop-blur-[2px]"
      />
      <div
        ref={panelRef}
        id="docs-mobile-nav"
        role="dialog"
        aria-modal="true"
        aria-label={t("Documentation navigation")}
        // A bottom sheet, 78% of the screen at most, so the site nav above it
        // (sticky at z-50, h-14 plus the banners) is never covered: with the
        // old full-height drawer the nav painted over the close chip, a tap on
        // it opened the nav's own menu, and focus moved to it on open landed
        // on a control behind a blurred bar (SC 2.4.11).
        className="absolute inset-x-0 bottom-0 z-40 flex max-h-[78dvh] flex-col rounded-t-xl border-t border-border bg-card"
      >
        <GrabHandle onClose={onClose} />
        <div className="flex shrink-0 gap-2 px-4 pt-1 sm:px-6">
          <button
            type="button"
            onClick={() => {
              onClose();
              openSearch();
            }}
            className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-md border border-border bg-background px-3 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Search aria-hidden="true" className="size-4 shrink-0" />
            {t("Search docs")}
          </button>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label={t("Close navigation")}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-md border border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        <div className="shrink-0 px-4 pt-2 sm:px-6">
          <DocsTabStrip
            tabs={tabs}
            active={tab}
            onSelect={(id) => setTab(id as DocsDrawerTab)}
            baseId={baseId}
            label={t("Documentation navigation")}
          />
        </div>

        <div
          ref={scrollerRef}
          role="tabpanel"
          id={panelDomId(baseId, tab)}
          aria-labelledby={tabDomId(baseId, tab)}
          // pb reads --vr-cookie-h: the notice is fixed to this same bottom
          // edge and would otherwise cover the last links.
          className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-2 pb-[calc(1.5rem+var(--vr-cookie-h,0px))] sm:px-6"
        >
          {tab === "page" ? (
            <nav aria-label={t("On this page")} className="space-y-0.5">
              {tocItems.map((item) => (
                <a
                  key={item.id}
                  href={`#${item.id}`}
                  onClick={onClose}
                  aria-current={activeSection === item.id ? "true" : undefined}
                  className={cn(
                    // min-h-11 (44px): this is a touch-only surface.
                    "flex min-h-11 items-center rounded-md px-3 py-2 text-sm transition-colors",
                    "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
                    item.level === 2 && "pl-6",
                    activeSection === item.id
                      ? "bg-muted font-medium text-foreground"
                      : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                  )}
                >
                  {t(item.label)}
                </a>
              ))}
            </nav>
          ) : (
            <nav aria-label={t("Documentation")} className="space-y-6">
              {docsAudienceGroups().map((group) => (
                <div key={group.title}>
                  <h2 className="mb-1 px-3 text-xs font-semibold text-muted-foreground">
                    {t(group.title)}
                  </h2>
                  {group.sections.map((section) => (
                    <div key={section.id}>
                      {DOCS_SECTION_HEADING[section.id] && (
                        <h3 className="mb-1 mt-3 px-3 text-xs font-medium text-muted-foreground">
                          {t(DOCS_SECTION_HEADING[section.id])}
                        </h3>
                      )}
                      <ul className="space-y-1">
                        {section.items.map((item, index) => {
                          const isActive = isNavItemActive(item, pathname);
                          return (
                            <li key={item.href}>
                              <Link
                                href={item.href}
                                onClick={onClose}
                                aria-current={isActive ? "page" : undefined}
                                className={cn(
                                  "flex min-h-11 flex-col justify-center rounded-md px-3 py-1.5 transition-colors",
                                  "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
                                  // The current page is the one muted row, not
                                  // a second brand-blue block in a list of text.
                                  isActive
                                    ? "bg-muted font-medium text-foreground"
                                    : "text-foreground hover:bg-muted/60",
                                )}
                              >
                                <span className="block text-sm font-medium">
                                  {section.path && (
                                    <span className="tabular-nums">
                                      {index + 1}.{" "}
                                    </span>
                                  )}
                                  {t(item.label)}
                                </span>
                                {/* Only the group you are in: twenty-four
                                  summaries were most of why the list ran
                                  1,700px. */}
                                {section.id === currentSection?.id && (
                                  <span className="mt-0.5 block text-xs text-muted-foreground">
                                    {t(item.summary)}
                                  </span>
                                )}
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                </div>
              ))}
            </nav>
          )}
        </div>
      </div>
    </div>
  );
}
