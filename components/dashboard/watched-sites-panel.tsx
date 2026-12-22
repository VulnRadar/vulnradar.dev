"use client";

import { useCallback, useEffect, useState } from "react";
import { Eye } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/shared/inline-alert";
import { useAuth } from "@/components/providers/auth-provider";
import { useDashboardSeed } from "@/components/dashboard/dashboard-seed";
import { useClientConfig } from "@/lib/hooks/use-client-config";
import { isSurfaceEnabled } from "@/lib/config/feature-surfaces";
import { useFormatters } from "@/lib/i18n/hooks";
import { useNow } from "@/lib/ui/clock";
import { formatDate } from "@/lib/ui/format-date";
import { parseUrl } from "@/lib/ui/parse-url";
import { cn } from "@/lib/ui/utils";
import { tourAnchor } from "@/lib/tour/anchors";
import { scheduleStatus } from "@/components/profile/tabs/developer/schedule-form-utils";
import {
  WATCH_LINKS,
  fetchSchedules,
  hostOf,
  watchSite,
  type WatchedSchedule,
} from "@/components/scanner/watch-site-card";

/** Rows shown before the rest are summed up under the list. */
export const WATCHED_ROWS = 5;

const FREQUENCY_KEYS = {
  hourly: "frequencyHourly",
  "6hourly": "frequency6hourly",
  daily: "frequencyDaily",
  weekly: "frequencyWeekly",
  monthly: "frequencyMonthly",
} as const;

function gradeTone(grade: string): string {
  if (grade === "A+" || grade === "A") return "text-[hsl(var(--success))]";
  if (grade === "B") return "text-primary";
  if (grade === "C") return "text-[hsl(var(--severity-medium))]";
  return "text-destructive";
}

/**
 * The sites this account watches (its own schedules and its teams'), with the
 * state each one is in. It is where "come back" has something to show. The
 * empty state offers the same one-click watch for the most recent scan.
 */
export function WatchedSitesPanel({
  latestUrl,
  initial,
}: {
  /** The most recently scanned site, offered when nothing is watched yet. */
  latestUrl: string | null;
  /** The list when the page already fetched it with its own data. */
  initial?: WatchedSchedule[] | null;
}) {
  const t = useTranslations("dashboard");
  const devT = useTranslations("profileDeveloper");
  const fmt = useFormatters();
  const now = useNow();
  const { me } = useAuth();
  const config = useClientConfig();
  const seed = useDashboardSeed();
  const signedIn = Boolean(me?.userId || seed);
  const surfaceOn = config.loaded
    ? isSurfaceEnabled("schedules", config)
    : Boolean(seed?.schedules);

  const [schedules, setSchedules] = useState<WatchedSchedule[] | null>(
    initial ?? null,
  );
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const list = await fetchSchedules();
    setSchedules(list);
    setFailed(list === null);
  }, []);

  useEffect(() => {
    if (!signedIn || !surfaceOn || initial) return;
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-mount: setState only fires once the request resolves, not synchronously here
    void load();
  }, [signedIn, surfaceOn, initial, load]);

  if (!signedIn || !surfaceOn) return null;
  if (schedules === null && !failed) return null;

  const rows = schedules ?? [];
  const latestHost = latestUrl ? hostOf(latestUrl) : null;

  async function watchLatest() {
    if (!latestUrl) return;
    setBusy(true);
    setError(null);
    const outcome = await watchSite(latestUrl);
    if (outcome.ok) await load();
    else setError(outcome.error ?? t("watchFailed"));
    setBusy(false);
  }

  return (
    <section
      id="watched-sites"
      {...tourAnchor("watchCard")}
      className="flex flex-col overflow-hidden rounded-xl border border-border bg-card"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/30 px-4 py-2.5">
        <h2 className="flex items-center gap-2 text-base font-semibold tracking-tight text-foreground">
          <Eye aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
          {t("watchedTitle")}
        </h2>
        <a
          href={WATCH_LINKS.manage}
          className="inline-flex min-h-6 items-center rounded-sm text-xs font-medium text-primary transition-colors hover:text-primary/80 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t("watchedManage")}
        </a>
      </div>

      {failed ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">
          {t("watchedLoadFailed")}
        </p>
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-start gap-3 px-4 py-4">
          <p className="text-sm text-muted-foreground">{t("watchedEmpty")}</p>
          {latestHost && (
            <Button
              variant="outline"
              size="sm"
              className="h-11 bg-transparent sm:h-8"
              data-primary-action
              disabled={busy}
              onClick={() => void watchLatest()}
            >
              {busy
                ? t("watchBusy")
                : t("watchedEmptyAction", { host: latestHost })}
            </Button>
          )}
          {error && <InlineAlert tone="error">{error}</InlineAlert>}
        </div>
      ) : (
        <>
          <ul className="flex flex-col divide-y divide-border">
            {rows.slice(0, WATCHED_ROWS).map((site) => {
              const status = scheduleStatus(
                {
                  ...site,
                  created_at: "",
                  last_run: site.last_run_at,
                  next_run: site.next_run_at,
                },
                devT,
              );
              const frequencyKey =
                FREQUENCY_KEYS[site.frequency as keyof typeof FREQUENCY_KEYS];
              return (
                <li key={site.id} className="flex flex-col gap-0.5 px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate font-mono text-sm text-foreground">
                      {parseUrl(site.url).full}
                    </span>
                    {site.last_grade && (
                      <span
                        className={cn(
                          "shrink-0 rounded-md border border-border bg-muted/40 px-1.5 text-xs font-semibold tabular-nums",
                          gradeTone(site.last_grade),
                        )}
                      >
                        <span className="sr-only">
                          {t("watchedGrade", { grade: site.last_grade })}
                        </span>
                        <span aria-hidden>{site.last_grade}</span>
                      </span>
                    )}
                  </div>
                  {/* The server's time zone may name another day. */}
                  <p
                    className="text-xs text-muted-foreground"
                    suppressHydrationWarning
                  >
                    {[
                      frequencyKey ? t(frequencyKey) : site.frequency,
                      !site.active
                        ? t("watchedPaused")
                        : site.next_run_at
                          ? t("watchedNext", {
                              date: formatDate(site.next_run_at),
                            })
                          : null,
                      site.last_run_at
                        ? t("watchedLastScan", {
                            when: fmt.relativeTime(site.last_run_at, now) ?? "",
                          })
                        : t("watchedNeverRun"),
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </p>
                  {status && (
                    <p
                      className={cn(
                        "text-xs",
                        status.kind === "failed"
                          ? "text-destructive"
                          : "text-[hsl(var(--warning))]",
                      )}
                    >
                      {status.text}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          {rows.length > WATCHED_ROWS && (
            <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
              {t("watchedMore", { count: rows.length - WATCHED_ROWS })}
            </p>
          )}
        </>
      )}
    </section>
  );
}
