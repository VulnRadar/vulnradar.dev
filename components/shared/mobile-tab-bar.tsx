"use client";

import { useEffect, useMemo } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Menu } from "lucide-react";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import { useClientConfig } from "@/lib/hooks/use-client-config";
import { visibleSurfaces } from "@/lib/config/feature-surfaces";
import { TAB_BAR_HEIGHT } from "@/lib/ui/overlay-offsets";
import {
  ADMIN_DESTINATION,
  MORE_DESTINATIONS,
  TAB_BAR,
  isNavActive,
} from "@/components/shared/app-nav";

const itemClass = cn(
  "flex min-h-11 flex-col items-center justify-center gap-0.5 text-xs font-medium transition-colors",
  focus.ring,
);

/**
 * The phone's bottom bar: Scan, History, Teams and More. Below sm only, and
 * only on signed-in app pages (Header mounts it, and Header is the signed-in
 * shell's), so public pages keep the public navbar.
 *
 * Fixed to the bottom with the home-indicator inset as padding, each item at
 * least 44px tall. The page column leaves room under it
 * (TAB_BAR_CLEARANCE in app-nav.ts), which is how the footer ends at the bar's
 * top edge rather than behind it.
 *
 * More lights up on the destinations that live behind it, so every page has a
 * tab that says where you are.
 */
export function MobileTabBar({
  moreOpen,
  onMore,
}: {
  moreOpen: boolean;
  onMore: () => void;
}) {
  const t = useTranslations("nav");
  const pathname = usePathname() ?? "";
  const flags = useClientConfig();
  const tabs = useMemo(() => visibleSurfaces(TAB_BAR, flags), [flags]);

  // Fixed bottom bars (the floating save bar) stack above this one by reading
  // --vr-tab-bar-h, so it is set only while the bar is mounted; public pages
  // have no tab bar and resolve it to 0.
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--vr-tab-bar-h", `${TAB_BAR_HEIGHT}px`);
    return () => {
      root.style.removeProperty("--vr-tab-bar-h");
    };
  }, []);

  const onTab = tabs.some((tab) => isNavActive(pathname, tab.href));
  const moreActive =
    moreOpen ||
    (!onTab &&
      [...MORE_DESTINATIONS, ADMIN_DESTINATION].some((dest) =>
        isNavActive(pathname, dest.href),
      ));

  return (
    <nav
      aria-label={t("mobile")}
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card pb-[env(safe-area-inset-bottom)] sm:hidden"
    >
      {/* h-16 is the 4rem TAB_BAR_CLEARANCE leaves room for (app-nav.ts). */}
      <div className="grid h-16 auto-cols-fr grid-flow-col">
        {tabs.map(({ href, label, icon: Icon }) => {
          const active = isNavActive(pathname, href);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={cn(
                itemClass,
                active ? "text-primary" : "text-muted-foreground",
              )}
            >
              <Icon aria-hidden="true" className="h-[22px] w-[22px]" />
              {t(label)}
            </Link>
          );
        })}
        <button
          type="button"
          onClick={onMore}
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          className={cn(
            itemClass,
            moreActive ? "text-primary" : "text-muted-foreground",
          )}
        >
          <Menu aria-hidden="true" className="h-[22px] w-[22px]" />
          {t("more")}
        </button>
      </div>
    </nav>
  );
}
