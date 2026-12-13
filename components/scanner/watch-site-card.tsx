"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Eye } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/shared/inline-alert";
import { inlineLinkClass } from "@/components/shared/inline-link";
import { useAuth } from "@/components/providers/auth-provider";
import { useClientConfig } from "@/lib/hooks/use-client-config";
import { isSurfaceEnabled } from "@/lib/config/feature-surfaces";
import { API, BILLING_ENABLED, ROUTES } from "@/lib/config/client-constants";
import { getPlanById } from "@/lib/billing/catalog";
import { formatDate } from "@/lib/ui/format-date";
import { cn } from "@/lib/ui/utils";

/** The schedule fields this card and the watched-sites panel read. */
export interface WatchedSchedule {
  id: number;
  url: string;
  frequency: string;
  active: boolean;
  user_id?: number;
  last_run_at: string | null;
  next_run_at: string | null;
  last_outcome?: string | null;
  last_outcome_reason?: string | null;
  consecutive_failures?: number;
  /** The letter grade of the last scan, when the list carries it. */
  last_grade?: string | null;
}

const DISMISSED_KEY = "vulnradar_watch_dismissed";
export const MAX_DISMISSED_HOSTS = 50;

export const WATCH_LINKS = {
  alerts: ROUTES.ALERTS,
  manage: ROUTES.SCHEDULES,
} as const;

/** The site a URL names, lowercased and without a leading www. */
export function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

export function readDismissedHosts(): string[] {
  try {
    const parsed: unknown = JSON.parse(
      localStorage.getItem(DISMISSED_KEY) ?? "[]",
    );
    return Array.isArray(parsed)
      ? parsed.filter((h): h is string => typeof h === "string")
      : [];
  } catch {
    return [];
  }
}

/** Remembers a host on this browser, keeping the newest MAX_DISMISSED_HOSTS. */
export function rememberDismissedHost(host: string): void {
  const kept = readDismissedHosts().filter((h) => h !== host);
  kept.push(host);
  try {
    localStorage.setItem(
      DISMISSED_KEY,
      JSON.stringify(kept.slice(-MAX_DISMISSED_HOSTS)),
    );
  } catch {
    // storage blocked or full: the card comes back next time, which is harmless
  }
}

/** The list GET /schedules answers with: the named-key envelope or a bare array. */
export async function fetchSchedules(): Promise<WatchedSchedule[] | null> {
  try {
    const res = await fetch(API.SCHEDULES);
    if (!res.ok) return null;
    const data: unknown = await res.json();
    const list = Array.isArray(data)
      ? data
      : (data as { schedules?: unknown } | null)?.schedules;
    return Array.isArray(list) ? (list as WatchedSchedule[]) : null;
  } catch {
    return null;
  }
}

export type WatchOutcome =
  { ok: true; nextRunAt: string | null } | { ok: false; error: string | null };

/** The one-click watch: a weekly, private scan of the site. Idempotent. */
export async function watchSite(url: string): Promise<WatchOutcome> {
  try {
    const res = await fetch(API.SCHEDULES, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, watch: true }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      error?: unknown;
      schedule?: { next_run_at?: unknown };
      next_run_at?: unknown;
    };
    if (!res.ok) {
      return {
        ok: false,
        error: typeof data.error === "string" ? data.error : null,
      };
    }
    const next = data.schedule?.next_run_at ?? data.next_run_at;
    return { ok: true, nextRunAt: typeof next === "string" ? next : null };
  } catch {
    return { ok: false, error: null };
  }
}

/**
 * Whether this account is already at the schedule limit of its plan. The
 * server is the authority (limits are admin-editable and it answers 400 at the
 * cap), so this only spares a click that is certain to fail.
 */
export function atScheduleLimit(
  plan: string,
  isStaff: boolean,
  ownSchedules: number,
): boolean {
  if (!BILLING_ENABLED || isStaff) return false;
  const limit = getPlanById(plan)?.limits.scheduledScans;
  return limit !== undefined && limit !== -1 && ownSchedules >= limit;
}

const CARD = "rounded-xl border border-border bg-card px-4 py-3";

/**
 * One quiet offer under a finished scan: watch this site every week. Nothing is
 * created until the click, and "Not now" is remembered per host on this browser.
 */
export function WatchSiteCard({ url }: { url: string }) {
  const t = useTranslations("dashboard");
  const { me, isStaff } = useAuth();
  const config = useClientConfig();
  const host = hostOf(url);
  const userId = me?.userId;
  const signedIn = Boolean(userId);
  const surfaceOn = config.loaded && isSurfaceEnabled("schedules", config);

  const [schedules, setSchedules] = useState<WatchedSchedule[] | null>(null);
  const [dismissed, setDismissed] = useState(() =>
    host ? readDismissedHosts().includes(host) : true,
  );
  const [created, setCreated] = useState<{ nextRunAt: string | null } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!signedIn || !surfaceOn || !host || dismissed) return;
    let cancelled = false;
    fetchSchedules().then((list) => {
      if (!cancelled) setSchedules(list);
    });
    return () => {
      cancelled = true;
    };
  }, [signedIn, surfaceOn, host, dismissed]);

  if (!signedIn || !surfaceOn || !host) return null;

  if (created) {
    return (
      <div className={CARD} role="status">
        <p className="text-sm text-foreground">
          {created.nextRunAt
            ? t("watchDone", {
                host,
                date: formatDate(created.nextRunAt),
              })
            : t("watchDoneNoDate", { host })}
        </p>
        <p className="mt-1 flex flex-wrap gap-x-4 text-sm">
          <a href={WATCH_LINKS.alerts} className={inlineLinkClass}>
            {t("watchAlertsLink")}
          </a>
          <a href={WATCH_LINKS.manage} className={inlineLinkClass}>
            {t("watchManageLink")}
          </a>
        </p>
      </div>
    );
  }

  if (dismissed || schedules === null) return null;
  const own = schedules.filter((s) => s.user_id === userId);
  if (own.some((s) => hostOf(s.url) === host)) return null;

  if (atScheduleLimit(me?.plan ?? "free", isStaff, own.length)) {
    return (
      <div className={CARD}>
        <p className="text-sm text-muted-foreground">
          {t("watchLimit")}
          {BILLING_ENABLED && (
            <>
              {" "}
              <a href={ROUTES.PRICING} className={inlineLinkClass}>
                {t("watchPlans")}
              </a>
            </>
          )}
        </p>
      </div>
    );
  }

  async function watch() {
    setBusy(true);
    setError(null);
    const outcome = await watchSite(url);
    setBusy(false);
    if (outcome.ok) setCreated({ nextRunAt: outcome.nextRunAt });
    else setError(outcome.error ?? t("watchFailed"));
  }

  // Lead and body on top, the two answers under them: the card sits in a rail
  // beside the verdict (and a phone's Host tab), where a row of text and two
  // buttons side by side is cramped.
  return (
    <div className={cn(CARD, "flex flex-col gap-3")}>
      <p className="text-sm text-muted-foreground">
        <span className="font-medium text-foreground">
          {t("watchLead", { host })}
        </span>{" "}
        {t("watchBody")}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          className="h-11 gap-1.5 sm:h-8"
          data-primary-action
          disabled={busy}
          onClick={() => void watch()}
        >
          <Eye aria-hidden="true" />
          {busy ? t("watchBusy") : t("watchAction")}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="h-11 sm:h-8"
          data-primary-action
          disabled={busy}
          onClick={() => {
            rememberDismissedHost(host);
            setDismissed(true);
          }}
        >
          {t("watchNotNow")}
        </Button>
      </div>
      {error && <InlineAlert tone="error">{error}</InlineAlert>}
    </div>
  );
}
