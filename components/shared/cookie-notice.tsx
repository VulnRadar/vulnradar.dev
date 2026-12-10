"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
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
  <a href={ROUTES.LEGAL_PRIVACY} className="text-primary hover:underline">
    {chunks}
  </a>
);

/**
 * Dismissible cookie notice, shown once until dismissed (persisted in
 * localStorage). VulnRadar sets only strictly-necessary cookies (session, CSRF,
 * theme, consent), so this is an informational bottom bar, not a
 * blocking accept/reject consent gate.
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

  // Publish the bar's real height the way site-notifications.tsx publishes
  // --vr-banner-h. This bar is mounted last in the root layout, so at an equal
  // z-index it painted over every fixed bottom control in the app: the "Save
  // Changes" bars on /profile and two admin editors, and the docs "Contents"
  // button. At 375px it is roughly 125px tall (three lines of copy plus a
  // button row), which covered those controls completely. Anything fixed to
  // the bottom offsets by --vr-cookie-h instead of guessing a constant.
  useEffect(() => {
    const el = barRef.current;
    const root = document.documentElement;
    if (!el) {
      root.style.setProperty("--vr-cookie-h", "0px");
      delete root.dataset.cookieNotice;
      return;
    }
    // The height is not enough on a phone. Everything fixed to the bottom
    // lifts by --vr-cookie-h, so while this bar is up the support launcher
    // sits 137px higher than usual and lands on whatever the page has there:
    // on the landing hero at 390px that is the "Try the demo" button, with a
    // 56px circle over its corner. The flag lets app/globals.css take the
    // launcher out of the way until the notice is answered, which is one
    // decision at a time rather than two overlays fighting for the same
    // corner.
    root.dataset.cookieNotice = "open";
    const observer = new ResizeObserver(([entry]) => {
      root.style.setProperty("--vr-cookie-h", `${entry.contentRect.height}px`);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.setProperty("--vr-cookie-h", "0px");
      delete root.dataset.cookieNotice;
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
      // Everything fixed to the bottom already adds --vr-cookie-h, so the chat
      // launcher's collision probe must not also climb over this bar.
      data-publishes-bottom-offset="--vr-cookie-h"
      // z-60, above the z-50 floating save bars, so the two never tie on
      // paint order; they offset above it via --vr-cookie-h.
      className={cn(
        "vr-cookie-notice fixed inset-x-0 bottom-0 z-60 border-t border-border bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/80",
        covered && "invisible",
      )}
    >
      <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-2 sm:gap-4 sm:px-6 sm:py-3">
        {/* Two renderings of the same notice: the full sentence is three
            lines at 375px and made the bar 161px tall, so a phone gets the
            short one. The unused one is display:none, so a screen reader
            hears it once. On a phone the sentence and both controls share one
            row (two lines of text beside a 44px button, about 60px in all)
            instead of stacking the buttons under it. */}
        <p className="min-w-0 flex-1 text-[13px] leading-snug text-muted-foreground sm:text-sm">
          <span className="sm:hidden">{t.rich("bodyShort", { link })}</span>
          <span className="hidden sm:inline">{t.rich("body", { link })}</span>
        </p>
        {/* Both controls at 44px on a phone, stepping back down from sm. This
            bar sits over the bottom of every page in the product and its two
            dismiss controls were 32px and 28px tall, which is the wrong place
            to make someone aim. The bar republishes --vr-cookie-h on resize,
            so the extra height is picked up by everything anchored above it. */}
        <div className="flex shrink-0 items-center gap-2">
          <Button size="sm" onClick={dismiss} className="h-11 sm:h-8">
            {t("gotIt")}
          </Button>
          <button
            type="button"
            onClick={dismiss}
            aria-label={t("dismiss")}
            className="flex h-11 w-11 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:h-auto sm:w-auto sm:p-1.5"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
