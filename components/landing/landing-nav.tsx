"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight, LayoutDashboard, Menu, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  APP_NAME,
  BILLING_ENABLED,
  ROUTES,
} from "@/lib/config/client-constants";
import { chatHiddenOn } from "@/components/ai-chat/chat-visibility";
import { openAiChat } from "@/components/ai-chat/open-chat";
import { ThemedLogo } from "@/components/shared/themed-logo";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { LanguageMenu } from "@/components/shared/language-menu";
import { backdrops, focus, transitions } from "@/lib/ui/animations";
import { cn } from "@/lib/ui/utils";
import { useClientConfig } from "@/lib/hooks/use-client-config";

interface LandingNavProps {
  /** Short label rendered beside the wordmark, e.g. "Staff", "Shared report". */
  badge?: string;
}

// The inner row is capped at the same measure on every public page. There used
// to be a containerClass prop so the docs shell could widen its bar to
// max-w-360 and line the wordmark up with its sidebar; that made the docs top
// bar the only one that did not match the rest of the public surface, so it is
// gone. If a page needs a wider measure, widen the page, not the nav.
const NAV_CONTAINER = "max-w-6xl";

interface NavLink {
  href: string;
  /** The link's key under the "nav" namespace; the component translates it. */
  label: "pricing" | "docs" | "checks" | "demo" | "changelog" | "contact";
  /** Left out of the inline row below this breakpoint. */
  inlineFrom?: "xl";
}

function navLinks(demoEnabled: boolean): NavLink[] {
  return [
    ...(BILLING_ENABLED
      ? [{ href: ROUTES.PRICING, label: "pricing" as const }]
      : []),
    { href: ROUTES.DOCS, label: "docs" as const },
    // The ~800 per-check fix guides are the site's main search surface and
    // were linked only from the footer. Inline from xl only: as a sixth link
    // at lg it pushed the wordmark out of the bar in French at 1024px
    // (tests/components/landing/landing-nav-layout.test.ts prices it). It is
    // in the HTML at every width and in the menu panel below lg.
    { href: ROUTES.CHECKS, label: "checks", inlineFrom: "xl" },
    ...(demoEnabled ? [{ href: ROUTES.DEMO, label: "demo" as const }] : []),
    { href: ROUTES.CHANGELOG, label: "changelog" as const },
    { href: ROUTES.CONTACT, label: "contact" as const },
  ];
}

export function LandingNav({ badge }: LandingNavProps) {
  const t = useTranslations("nav");
  const { featureDemoMode } = useClientConfig();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  // Read without `loaded`: the pre-fetch value is the build-time FEATURES
  // default, so a deployment configured at build time never sees the row move.
  const links = navLinks(featureDemoMode);
  // nav.askAssistant is added to every locale by the shell cluster; until it
  // lands the English text stands in rather than printing a missing-key path.
  const askLabel = t.has("askAssistant")
    ? t("askAssistant")
    : "Ask the assistant";

  function isActive(href: string) {
    return pathname === href || pathname.startsWith(`${href}/`);
  }

  return (
    <>
      {/* a11y (SC 1.3.1): the landing page renders more than one navigation
          landmark (this bar plus the footer's), and an unnamed one cannot be
          told apart in a screen reader's landmark list. Named the way
          components/scanner/header.tsx and components/legal/legal-nav.tsx
          already name theirs. */}
      <nav
        aria-label={t("main")}
        className={cn(
          // top offset matches the real height of whichever fixed banners are
          // showing (0 when none are): --vr-banner-h from
          // site-notifications.tsx and --vr-imp-banner-h from
          // components/admin/impersonation-banner.tsx. Otherwise a banner
          // overlaps this nav instead of sitting above it. The impersonation
          // one is z-60 against this nav's z-50, so while a staff member was
          // impersonating a user it covered every link in here.
          "sticky top-[calc(var(--vr-banner-h,0px)+var(--vr-imp-banner-h,0px))] z-50 border-b border-border/50 transition-[top] duration-300",
          backdrops.header,
        )}
      >
        <div
          className={cn(
            NAV_CONTAINER,
            "mx-auto px-4 sm:px-6 h-14 flex items-center gap-3 sm:gap-6",
          )}
        >
          {/* The one item that gives way, and it gives way in a fixed order.
              This used to be shrink-0, so at 375px with a French or German
              label on the sign-up button the row came out wider than the
              screen and the clipped end was the menu button, the only way to
              reach any link on a phone. A wordmark with nothing left to sit in
              is a better failure than losing the way in.

              flex-wrap with a fixed height and overflow-hidden is what puts
              the order in: whatever does not fit in this item's share of the
              row wraps onto a second line that the height clips away, last
              item first. So the badge (decoration) goes before the wordmark,
              and the mark never goes. Shrinking the text instead (truncate)
              kept the badge and squeezed the wordmark to a sliver at 1024px
              in French on the docs pages that carry one. */}
          <Link
            href={ROUTES.HOME}
            className={cn(
              "flex h-6 min-w-0 flex-wrap items-center gap-x-2.5 overflow-hidden rounded-sm",
              focus.ring,
            )}
          >
            <ThemedLogo
              width={26}
              height={26}
              className="h-6 w-6 shrink-0"
              alt={t("logoAlt", { app: APP_NAME })}
            />
            <span className="font-mono font-semibold text-base tracking-tight">
              {APP_NAME}
            </span>
            {badge && (
              <span className="hidden sm:inline-flex items-center rounded-full border border-border px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
                {badge}
              </span>
            )}
          </Link>

          {/* lg, not md. Five links at gap-6 plus the right group came to about
              826px in English, which does not fit a 768px iPad in portrait, and
              the translated labels are wider again. Below lg the links live in
              the menu panel instead. */}
          <div className="hidden lg:flex items-center gap-6">
            {links.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                aria-current={isActive(link.href) ? "page" : undefined}
                className={cn(
                  "text-sm rounded-sm",
                  link.inlineFrom === "xl" && "hidden xl:inline",
                  transitions.colors,
                  focus.ring,
                  isActive(link.href)
                    ? "text-foreground font-medium"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t(link.label)}
              </Link>
            ))}
          </div>

          <div className="flex shrink-0 items-center gap-2 ml-auto">
            {/* The language menu stays in the bar from sm up. The theme toggle
                is 64px wide and only fits beside the inline links, so below lg
                it moves into the menu panel with them. */}
            <div className="hidden sm:flex sm:items-center">
              <LanguageMenu />
              <div className="hidden lg:block">
                <ThemeToggle />
              </div>
            </div>

            {/* Both calls to action are in the markup and the data-vr-auth
                attribute on <html> picks one (rules in app/globals.css).
                This branched on useAuth(): the server and the first client
                render both saw isLoading, so every visitor got a pulsing grey
                placeholder where the button belongs until /auth/me answered,
                and a signed-in one then watched Start free turn into
                Dashboard. The attribute is stamped before first paint from
                the cached session, so the right button is there at once. */}
            <Button asChild size="sm" className="vr-auth-cta h-8 gap-1.5">
              <Link href={ROUTES.DASHBOARD}>
                <LayoutDashboard className="h-3.5 w-3.5" />
                {t("dashboard")}
              </Link>
            </Button>
            {/* asChild puts `hidden` on the anchor itself. Wrapped around a
                hidden button, the anchor stayed rendered below 640px with no
                text and still took a tab stop. */}
            <Button
              asChild
              variant="ghost"
              size="sm"
              className="vr-anon-only hidden sm:inline-flex h-8"
            >
              <Link href={ROUTES.LOGIN}>{t("logIn")}</Link>
            </Button>
            <Button
              asChild
              size="sm"
              className="vr-anon-only h-8 gap-1.5 px-2.5 sm:px-3"
            >
              <Link href={ROUTES.SIGNUP}>
                {/* "Get Started" was title case on a sentence-case page and
                    named no action. This is the first button a visitor sees
                    on a page whose whole argument is specificity. Below sm the
                    short label stands in: "Commencer gratuitement" alone is
                    wider than a phone's spare room once the wordmark and menu
                    button are in the row. */}
                <span className="sm:hidden">{t("signUp")}</span>
                <span className="hidden sm:inline">{t("startFree")}</span>
                <ArrowRight className="hidden h-3.5 w-3.5 sm:block" />
              </Link>
            </Button>

            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
              aria-controls="landing-nav-mobile"
              aria-label={open ? t("closeMenu") : t("openMenu")}
              className={cn(
                // 44px. This button only exists below lg, so it is only ever
                // hit by a finger, and at 32px it was under the touch
                // minimum while being the only way to reach the nav links on
                // a phone.
                "lg:hidden inline-flex shrink-0 items-center justify-center h-11 w-11 rounded-md border border-border text-muted-foreground hover:text-foreground",
                transitions.colors,
                focus.ring,
              )}
            >
              {open ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {open && (
          <div
            id="landing-nav-mobile"
            className="lg:hidden border-t border-border/50 bg-background"
          >
            <div
              className={cn(
                NAV_CONTAINER,
                "mx-auto px-4 sm:px-6 py-3 flex flex-col",
              )}
            >
              {links.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  onClick={() => setOpen(false)}
                  aria-current={isActive(link.href) ? "page" : undefined}
                  className={cn(
                    "py-2.5 text-sm rounded-sm",
                    transitions.colors,
                    focus.ring,
                    isActive(link.href)
                      ? "text-foreground font-medium"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t(link.label)}
                </Link>
              ))}
              {/* The way into the chat on a phone. There is no floating
                  launcher below sm (components/ai-chat/chat-launcher.tsx), and
                  a public page has no tab bar or More sheet to hold it, so it
                  lives here, wherever the chat is available at all. The menu
                  closes first so the sheet does not open over it. */}
              {!chatHiddenOn(pathname) && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    openAiChat();
                  }}
                  className={cn(
                    "sm:hidden py-2.5 text-left text-sm rounded-sm text-muted-foreground hover:text-foreground",
                    transitions.colors,
                    focus.ring,
                  )}
                >
                  {askLabel}
                </button>
              )}
              <div className="flex items-center justify-between gap-3 pt-3 mt-1 border-t border-border/50">
                <div className="flex items-center">
                  {/* The bar carries the language menu from sm up, and the
                      log in button too. Repeating either here between sm and
                      lg put the same control on screen twice. */}
                  <div className="sm:hidden">
                    <LanguageMenu />
                  </div>
                  <ThemeToggle />
                </div>
                <Button
                  asChild
                  variant="outline"
                  size="sm"
                  className="vr-anon-only h-8 sm:hidden"
                >
                  <Link href={ROUTES.LOGIN} onClick={() => setOpen(false)}>
                    {t("logIn")}
                  </Link>
                </Button>
              </div>
            </div>
          </div>
        )}
      </nav>
      {/* position: sticky reserves flow space at the nav's UNSHIFTED height
          only -- the extra top-(--vr-banner-h) offset that pushes the
          nav down below a banner is a paint-only shift, so without this the
          nav visually overlaps whatever comes right after it in the page. */}
      <div
        className="h-[calc(var(--vr-banner-h,0px)+var(--vr-imp-banner-h,0px))] transition-[height] duration-300"
        aria-hidden="true"
      />
    </>
  );
}
