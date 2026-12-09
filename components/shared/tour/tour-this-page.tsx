"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { CircleHelp } from "lucide-react";
import { useAuth } from "@/components/providers/auth-provider";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/ui/utils";
import { LOCATION_CHANGE_EVENT } from "@/lib/ui/url-state";
import { tourSession } from "@/lib/tour/tour-session";
import { toursForLocation } from "@/lib/tour/tour-routes";

/**
 * The header's "Tour this page" control.
 *
 * Enabled only on a route that declares a tour, and quiet: it starts nothing
 * itself, it asks for the tour the way Replay in Profile does (a session
 * record the tour picks up), so the one runner decides whether the page has
 * anything to point at. The step copy is imported only when it is pressed,
 * because the header is on every signed-in page and the copy is not.
 *
 * Two shapes for the two headers: an icon button on a wide desktop, where the
 * row has no room to spare below that width (tests/components/scanner/
 * header-layout.test.ts measures it), and a menu row in the phone and tablet
 * sheet.
 */
export function TourThisPage({
  variant,
  onStarted,
}: {
  variant: "icon" | "row";
  onStarted?: () => void;
}) {
  const t = useTranslations("nav");
  const pathname = usePathname();
  const { isStaff } = useAuth();
  const [search, setSearch] = useState("");

  useEffect(() => {
    const sync = () => setSearch(window.location.search);
    // oxlint-disable-next-line react/set-state-in-effect -- the query string is read from the URL, an external store, and is not available while rendering on the server
    sync();
    window.addEventListener(LOCATION_CHANGE_EVENT, sync);
    return () => window.removeEventListener(LOCATION_CHANGE_EVENT, sync);
  }, []);

  const enabled = toursForLocation(pathname ?? "", search, isStaff).length > 0;

  async function start() {
    const { pickTour } = await import("@/lib/tour/steps");
    const def = pickTour(
      window.location.pathname,
      window.location.search,
      isStaff,
      true,
    );
    if (def) tourSession.request(def.id);
    onStarted?.();
  }

  if (variant === "icon") {
    return (
      <Button
        variant="ghost"
        size="icon"
        disabled={!enabled}
        onClick={start}
        aria-label={t("tourThisPage")}
        title={enabled ? t("tourThisPage") : t("noTourHere")}
        className="hidden h-10 w-10 text-muted-foreground hover:text-foreground 2xl:inline-flex"
      >
        <CircleHelp className="h-4 w-4" aria-hidden="true" />
      </Button>
    );
  }

  return (
    <button
      type="button"
      disabled={!enabled}
      onClick={start}
      className={cn(
        "flex min-h-11 w-full items-center gap-2 rounded-md px-3 py-2 text-sm text-muted-foreground transition-colors",
        "hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-50",
      )}
    >
      <CircleHelp className="h-4 w-4" aria-hidden="true" />
      {t("tourThisPage")}
    </button>
  );
}
