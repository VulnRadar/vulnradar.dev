"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ROUTES } from "@/lib/config/client-constants";
import { cn } from "@/lib/ui/utils";
import { COOKIE_NOTICE_STORAGE_KEY as STORAGE_KEY } from "./cookie-notice-storage";

/**
 * Whether a modal has put this bar out of reach.
 *
 * The bar is a body child mounted beside the page, so an open modal treats it
 * as page content behind the dialog: Radix marks it `aria-hidden`, and our own
 * modal shells (useInertBackground) add `inert` as well. Either way its
 * buttons stop working, but it is z-60, above the z-50 scrim, so it stayed on
 * screen looking clickable and ignoring every click. Reading the same two
 * attributes the modals write means it needs no list of modals to watch.
 */
export function isCoveredByModal(
  el: Pick<Element, "getAttribute" | "hasAttribute">,
): boolean {
  return el.getAttribute("aria-hidden") === "true" || el.hasAttribute("inert");
}

const link = (chunks: ReactNode) => (
  <a
    href={ROUTES.LEGAL_PRIVACY}
    className="rounded-sm text-primary underline underline-offset-2 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
  >
    {chunks}
  </a>
);

/**
 * Cookie notice, shown once until acknowledged (persisted in localStorage).
 * Nothing here needs consent (no advertising or third-party tracking), so it
 * informs and stays out of the way: a small card in the bottom-left corner,
 * where nothing else sits, and on a phone a compact card above the tab bar.
 * One control, because the old "Got it" and X did the same thing. The copy
 * does not say "essential only": the privacy page lists preference cookies
 * and a referral cookie too.
 *
 * Server-rendered, so it is in the first HTML and can paint with the page
 * instead of mounting after hydration, where it kept becoming the LCP element
 * on content-light pages. The server cannot read localStorage, so the head
 * script in app/layout.tsx stamps data-vr-cookie-dismissed on <html> before
 * first paint for a visitor who already answered, and a rule in
 * app/globals.css hides .vr-cookie-notice under it. The effect below then
 * removes the element for real once the page is interactive.
 */
export function CookieNotice() {
  const t = useTranslations("cookie");
  const [visible, setVisible] = useState(true);
  const [covered, setCovered] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let dismissed = false;
    try {
      dismissed = localStorage.getItem(STORAGE_KEY) === "1";
    } catch {
      // Storage blocked (private mode, etc.): show it; dismiss just won't persist.
    }
    // oxlint-disable-next-line react/set-state-in-effect -- one-shot post-mount read of localStorage; the server markup is always the visible bar
    if (dismissed) setVisible(false);
  }, []);

  // Publish the notice's real height, its margin included (the wrapper is what
  // is measured), so everything pinned to the bottom clears it instead of
  // guessing. Right-corner items read --vr-cookie-right-h (app/globals.css),
  // which is 0 once the card has the left corner to itself.
  useEffect(() => {
    const el = barRef.current;
    const root = document.documentElement;
    if (!el) {
      root.style.setProperty("--vr-cookie-h", "0px");
      return;
    }
    const observer = new ResizeObserver(([entry]) => {
      root.style.setProperty(
        "--vr-cookie-h",
        `${entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height}px`,
      );
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.setProperty("--vr-cookie-h", "0px");
    };
  }, [visible]);

  // Hidden, not removed, while a modal covers it: `invisible` keeps the box, so
  // --vr-cookie-h stays published and the modal layer's bottom padding does not
  // jump as the dialog animates in, and the bar is back the moment the modal
  // takes its attributes off. Display none would report a height of 0 and move
  // everything anchored above the bar twice per modal.
  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const observer = new MutationObserver(() => {
      setCovered(isCoveredByModal(el));
    });
    observer.observe(el, {
      attributes: true,
      attributeFilter: ["aria-hidden", "inert"],
    });
    return () => observer.disconnect();
  }, [visible]);

  function dismiss() {
    setVisible(false);
    try {
      localStorage.setItem(STORAGE_KEY, "1");
    } catch {
      /* ignore: nothing to persist to */
    }
  }

  if (!visible) return null;

  return (
    <div
      ref={barRef}
      role="region"
      aria-label={t("label")}
      data-publishes-bottom-offset="--vr-cookie-h"
      // z-60 so it wins over other bottom furniture whatever their DOM/React
      // paint order; they offset above it via --vr-cookie-h.
      className={cn(
        "vr-cookie-notice pointer-events-none fixed inset-x-0 bottom-0 z-60 p-3 max-sm:bottom-[calc(var(--vr-tab-bar-h,0px)+env(safe-area-inset-bottom))] sm:right-auto sm:p-5",
        covered && "invisible",
      )}
    >
      <div className="pointer-events-auto flex items-center gap-3 rounded-lg border border-border bg-card py-2 pl-4 pr-2 shadow-lg sm:w-[340px] sm:flex-col sm:items-start sm:p-4">
        <div className="min-w-0 flex-1 text-[13px] leading-snug">
          <p className="font-medium text-foreground sm:text-sm">{t("title")}</p>
          {/* The unused one is display:none, so a screen reader hears one. */}
          {/* On its own line it is a tap target, so its box is padded to 24px. */}
          <p className="sm:hidden [&>a]:-my-1 [&>a]:inline-block [&>a]:py-1">
            {link(t("privacy"))}
          </p>
          <p className="mt-1 hidden leading-relaxed text-muted-foreground sm:block">
            {t.rich("body", { link })}
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={dismiss}
          className="h-11 shrink-0 sm:h-8"
        >
          {t("gotIt")}
        </Button>
      </div>
    </div>
  );
}
