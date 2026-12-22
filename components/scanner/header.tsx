"use client";

import { useTranslations } from "next-intl";
import { NotificationBell } from "@/components/shared/notification-center";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { cn } from "@/lib/ui/utils";
import { APP_NAME, ROUTES } from "@/lib/config/client-constants";
import { backdrops, transitions } from "@/lib/ui/animations";
import { ThemedLogo } from "@/components/shared/themed-logo";
import { useAuth } from "@/components/providers/auth-provider";
import { useClientConfig } from "@/lib/hooks/use-client-config";
import { visibleSurfaces } from "@/lib/config/feature-surfaces";
import { tourAnchor } from "@/lib/tour/anchors";
import {
  SCROLL_FADE,
  useScrollActiveIntoView,
} from "@/lib/hooks/use-scroll-active-into-view";
import {
  ADMIN_DESTINATION,
  DESKTOP_NAV,
  isNavActive,
} from "@/components/shared/app-nav";
import { MobileTabBar } from "@/components/shared/mobile-tab-bar";
import {
  AccountMenu,
  MoreSheet,
  PhoneAvatarButton,
} from "@/components/shared/more-sheet";

const linkClass =
  "inline-flex items-center whitespace-nowrap rounded-md px-2.5 py-1.5 text-sm transition-colors";

/**
 * The signed-in shell's chrome: the top bar and, below sm, the bottom tab bar.
 *
 * From sm up the top bar carries the six destinations (Scan, History, Compare,
 * Repos, Teams, Badge) and, for staff, Admin after a separator at the right
 * end of the row. Badge stays a tab on purpose (standing owner rule: an
 * earlier change swapped it for a Developer link, and the owner wanted the
 * opposite). Everything else (Shared, Schedules, Alerts, Profile, language,
 * theme, the tour, the assistant, log out) is in the avatar menu.
 *
 * Below sm the top bar shrinks to logo, notifications and avatar, and the tab
 * bar plus the More sheet reach everything else. The avatar and the tab bar's
 * More open the same sheet, which is why the sheet's state lives here.
 *
 * The inline nav is in the row's flow, between the logo and the right cluster,
 * and scrolls sideways (with an edge fade, scrolled to the active link) when a
 * long translation does not fit between 640px and the width where it does,
 * instead of running under the controls beside it. The wordmark waits for lg
 * for the same reason.
 */
export function Header() {
  const t = useTranslations("nav");
  const pathname = usePathname() ?? "";
  const [moreOpen, setMoreOpen] = useState(false);
  const { isStaff } = useAuth();
  const navRef = useRef<HTMLElement>(null);
  useScrollActiveIntoView(navRef, pathname);
  // FEATURE_TEAMS is enforced on every /api/internal/teams route, so with it off the
  // Teams page loaded and then 403'd on its first request: the user found out
  // the deployment has no teams from an error, having already navigated. The
  // flag reads its compiled build-time default until the live config lands, so
  // a deployment that sets flags at build time never changes this row after
  // paint; only an admin-panel override corrects it, once.
  const flags = useClientConfig();
  const navLinks = useMemo(() => visibleSurfaces(DESKTOP_NAV, flags), [flags]);

  return (
    <>
      {/* Spacer so page content isn't hidden under the fixed header. Grows
          by --vr-banner-h (site-notifications.tsx) and --vr-imp-banner-h
          (impersonation-banner.tsx) when either is showing, since the
          header itself shifts down to stay below both rather than
          covering them. */}
      <div
        className="h-[calc(4rem+var(--vr-banner-h,0px)+var(--vr-imp-banner-h,0px))] shrink-0"
        aria-hidden="true"
      />
      <header
        className={`fixed top-[calc(var(--vr-banner-h,0px)+var(--vr-imp-banner-h,0px))] left-0 right-0 z-50 border-b border-border/50 transition-[top] duration-300 ${backdrops.header}`}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center gap-4">
          {/* Logo - left */}
          <Link
            href={ROUTES.DASHBOARD}
            className={`flex items-center gap-2.5 hover:opacity-80 shrink-0 ${transitions.opacity}`}
            aria-label={`${APP_NAME}: ${t("goToScanner")}`}
            onClick={(e) => {
              // If already on dashboard with a ?scan= param (viewing scan results),
              // clear the param and dispatch popstate so the dashboard can reset
              if (pathname === ROUTES.DASHBOARD) {
                const params = new URLSearchParams(window.location.search);
                if (params.has("scan")) {
                  e.preventDefault();
                  window.history.pushState(null, "", ROUTES.DASHBOARD);
                  window.dispatchEvent(new PopStateEvent("popstate"));
                }
              }
            }}
          >
            <ThemedLogo
              width={24}
              height={24}
              className="h-6 w-6"
              alt={t("logoAlt", { app: APP_NAME })}
            />
            <span className="text-lg font-mono font-semibold text-foreground tracking-tight hidden lg:inline">
              {APP_NAME}
            </span>
          </Link>

          {/* aria-current is the only machine-readable "you are here" signal:
              the active state was expressed purely as a colour swap, which a
              screen reader cannot see and which fails on its own for anyone
              who cannot distinguish the two greys. The inner row is w-max with
              auto margins: centred when it fits, and when it does not the
              margins collapse so the first link is reachable (justify-center
              on the scroller itself would cut it off). */}
          <nav
            aria-label={t("main")}
            ref={navRef}
            className={cn(
              "hidden sm:block min-w-0 flex-1 overflow-x-auto scrollbar-hide",
              SCROLL_FADE,
            )}
          >
            <div className="mx-auto flex w-max items-center gap-0.5">
              {navLinks.map(({ href, label, tour }) => {
                const active = isNavActive(pathname, href);
                return (
                  <Link
                    key={href}
                    href={href}
                    aria-current={active ? "page" : undefined}
                    {...(tour ? tourAnchor(tour) : {})}
                    className={cn(
                      linkClass,
                      active
                        ? "bg-primary/10 text-primary font-medium"
                        : "text-muted-foreground hover:text-foreground hover:bg-muted",
                    )}
                  >
                    {t(label)}
                  </Link>
                );
              })}
              {isStaff && (
                <>
                  <span
                    aria-hidden="true"
                    className="mx-1.5 h-5 w-px shrink-0 bg-border"
                  />
                  <Link
                    href={ADMIN_DESTINATION.href}
                    aria-current={
                      isNavActive(pathname, ADMIN_DESTINATION.href)
                        ? "page"
                        : undefined
                    }
                    className={cn(
                      linkClass,
                      isNavActive(pathname, ADMIN_DESTINATION.href)
                        ? "bg-primary/10 text-primary font-medium"
                        : "text-muted-foreground hover:text-foreground hover:bg-muted",
                    )}
                  >
                    {t(ADMIN_DESTINATION.label)}
                  </Link>
                </>
              )}
            </div>
          </nav>

          {/* Right side - pushed to end. shrink-0, so the nav (which has
              min-w-0) is the item that gives up width, never these. */}
          <div className="flex items-center gap-1 ml-auto shrink-0">
            <NotificationBell />
            <PhoneAvatarButton
              open={moreOpen}
              onOpen={() => setMoreOpen(true)}
            />
            <AccountMenu />
          </div>
        </div>
      </header>

      <MobileTabBar moreOpen={moreOpen} onMore={() => setMoreOpen(true)} />
      <MoreSheet open={moreOpen} onOpenChange={setMoreOpen} />
    </>
  );
}
