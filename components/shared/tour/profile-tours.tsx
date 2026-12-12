"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Play } from "lucide-react";
import { useAuth } from "@/components/providers/auth-provider";
import { Button } from "@/components/ui/button";
import { TOURS, type TourDef } from "@/lib/tour/steps";
import { tourVisibleTo } from "@/lib/tour/tour-routes";
import { tourSession } from "@/lib/tour/tour-session";
import { tourStatus, type TourStatus } from "@/lib/tour/tour-state";

/** The key of each status's words in `tour`. */
const STATUS_KEY = {
  done: "statusDone",
  dismissed: "statusSkipped",
  "not-started": "statusNotStarted",
} as const satisfies Record<TourStatus, string>;

/**
 * Replay starts the tour on its own page: it asks for the tour (the session
 * record the runner picks up once that page is on screen) and navigates
 * there. Nothing about the account changes, so a finished tour stays
 * finished and replaying does not undo it.
 */
export function replayTour(def: TourDef, push: (href: string) => void): void {
  tourSession.request(def.id);
  push(def.routes[0]);
}

/** Every tour this account can see, with where it stands and a way to run it. */
export function ProfileTours() {
  const t = useTranslations("tour");
  const { me, isStaff } = useAuth();
  const router = useRouter();
  const tours = TOURS.filter((def) => tourVisibleTo(def, isStaff));

  return (
    <ul className="divide-y divide-border rounded-xl border border-border bg-card">
      {tours.map((def) => {
        const status = tourStatus(me?.uiState, def.id);
        return (
          <li
            key={def.id}
            className="flex items-center justify-between gap-3 px-4 py-3"
          >
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">
                {t(`title.${def.id}`)}
              </p>
              <p className="text-xs text-muted-foreground">
                {t("stepSummary", {
                  count: def.steps.length,
                  status: t(STATUS_KEY[status]),
                })}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="h-11 shrink-0 gap-1.5 bg-transparent sm:h-8"
              aria-label={t("replayLabel", { title: t(`title.${def.id}`) })}
              onClick={() => replayTour(def, (href) => router.push(href))}
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              {t("replay")}
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
