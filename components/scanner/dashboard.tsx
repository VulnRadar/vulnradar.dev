"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Globe,
  History,
  TrendingDown,
  TrendingUp,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/ui/utils";
import { useLocale, useTranslations } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";
import { useSeverityLabel } from "@/lib/i18n/severity-hooks";
import { useNow } from "@/lib/ui/clock";
import {
  scanRowState,
  type ScanRowState,
} from "@/components/history/history-types";
import { parseUrl } from "@/lib/ui/parse-url";
import { API, FEATURES, ROUTES } from "@/lib/config/client-constants";
import {
  SEVERITY_ORDER,
  SEVERITY_TONE,
  severityTone,
} from "@/components/scanner/severity-badge";
import { Button } from "@/components/ui/button";
import {
  fetchChecklist,
  GettingStarted,
  orderChecklist,
} from "@/components/dashboard/getting-started";
import { fetchSchedules } from "@/components/scanner/watch-site-card";
import { useDashboardSeed } from "@/components/dashboard/dashboard-seed";
import { ScanPrivacyNotice } from "@/components/dashboard/scan-privacy-notice";
import { TrialEndingNotice } from "@/components/dashboard/trial-ending-notice";
import { WatchedSitesPanel } from "@/components/dashboard/watched-sites-panel";
import { useCheckText } from "@/components/scanner/use-check-text";
import { EmptyState } from "@/components/shared/empty-state";
import { StatStrip, StatStripSkeleton } from "@/components/shared/stat-strip";
import {
  SkeletonBlock,
  SkeletonRegion,
  SkeletonText,
} from "@/components/shared/skeleton";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { CONFIG_DASHBOARD_WIDGET_LIMIT } from "@/lib/config/config-values";
import type { Severity } from "@/lib/scanner/types";

/**
 * How many rows each list widget holds. The API caps both the recent-scans and
 * the top-findings queries at DASHBOARD_WIDGET_LIMIT, so the skeleton reads the
 * same default rather than hardcoding a row count that could drift from it, and
 * the loaded list slices to it rather than to a separate literal 6.
 */
const WIDGET_ROWS = CONFIG_DASHBOARD_WIDGET_LIMIT;

interface DashboardData {
  totalScans: number;
  uniqueSites: number;
  recentScans: {
    // Opaque public_id, carried straight into the ?scan= link the History tab
    // resolves. This route keeps its own snake_case row; nothing numeric rides
    // in it.
    public_id: string;
    url: string;
    summary: {
      critical?: number;
      high?: number;
      medium?: number;
      low?: number;
      info?: number;
      total?: number;
    };
    findings_count: number;
    duration: number;
    scanned_at: string;
    source?: string;
    status?: string;
    error_message?: string | null;
    incomplete?: boolean;
    /** Letter grade of the scan, when the route sends one (result_meta.siteGrade). */
    site_grade?: string | null;
  }[];
  severityBreakdown: {
    critical: number;
    high: number;
    medium: number;
    low: number;
    info: number;
  };
  topVulnerabilities: { title: string; severity: string; count: number }[];
  dailyActivity: { day: string; scans: number; issues: number }[];
  sourceBreakdown: { source: string; count: number }[];
}

/**
 * A day on the activity strip, written the way the reader's language writes
 * it. It was pinned to en-US, so a German reader got "Sep 14" in a column
 * whose every other word was German.
 */
function fmtDay(day: string, locale: string) {
  return new Date(day + "T12:00:00").toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
  });
}

/**
 * The one place a dashboard row meets the shared row-state rule, which reads
 * the History row shape. A component takes one row shape, so the widget's own
 * row is mapped here rather than making scanRowState accept both.
 */
function rowStateOf(scan: DashboardData["recentScans"][number]): ScanRowState {
  return scanRowState({
    status: scan.status,
    errorMessage: scan.error_message,
    findingsCount: scan.findings_count,
    incomplete: scan.incomplete,
  });
}

/** Worst severity present on a scan, used to colour its row marker. */
function worstSeverity(
  summary: DashboardData["recentScans"][0]["summary"],
): Severity | null {
  if (summary?.critical) return "critical";
  if (summary?.high) return "high";
  if (summary?.medium) return "medium";
  if (summary?.low) return "low";
  if (summary?.info) return "info";
  return null;
}

function gradeTone(grade: string): string {
  if (grade === "A+" || grade === "A") return "text-[hsl(var(--success))]";
  if (grade === "B") return "text-primary";
  if (grade === "C") return "text-[hsl(var(--severity-medium))]";
  return "text-[hsl(var(--severity-high))]";
}

function TrendBadge({
  current,
  previous,
}: {
  current: number;
  previous: number;
}) {
  const t = useTranslations("dashboard");
  if (previous === 0) return null;
  const delta = current - previous;
  const pct = (delta / previous) * 100;
  if (Math.abs(pct) < 1) return null;
  const isUp = delta > 0;
  const Icon = isUp ? TrendingUp : TrendingDown;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium tabular-nums",
        isUp ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
      )}
    >
      <Icon aria-hidden className="h-2.5 w-2.5" />
      <span className="sr-only">{isUp ? t("trendUp") : t("trendDown")} </span>
      {Math.abs(pct).toFixed(0)}%
    </span>
  );
}

const PANEL = "overflow-hidden rounded-xl border border-border bg-card";
const PANEL_HEAD =
  "flex items-center justify-between gap-2 border-b border-border bg-muted/30 px-4 py-2.5";
const PANEL_TITLE = "text-base font-semibold tracking-tight text-foreground";
const LINK_FOCUS =
  "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";

/**
 * What the dashboard shows while it fetches: the same panels, in the same
 * order, at the heights the loaded rows come out at, so nothing moves when the
 * numbers arrive. Each block carries the data-skeleton-section name of the
 * section it stands in for.
 */
export function DashboardPanelsSkeleton() {
  const t = useTranslations("dashboard");
  const severityLabel = useSeverityLabel();
  // The panels only some accounts have, drawn as themselves (switched off).
  const seed = useDashboardSeed();
  const checklist = useMemo(
    () => (seed ? orderChecklist(seed.checklist) : null),
    [seed],
  );
  const link = (text: string) => (
    <span className="inline-flex min-h-6 items-center text-xs font-medium">
      <SkeletonText>{text}</SkeletonText>
    </span>
  );
  return (
    <div className="flex flex-col gap-4 pt-4">
      {seed && (
        <div inert className="contents">
          <TrialEndingNotice initial={seed.trial} />
          <ScanPrivacyNotice />
        </div>
      )}
      <section data-skeleton-section="totals" className={PANEL}>
        <div className={PANEL_HEAD}>
          <h2 className={PANEL_TITLE}>{t("panelTotals")}</h2>
          {link(t("allHistory"))}
        </div>
        <StatStripSkeleton
          className="p-4"
          items={[
            {
              label: t("scansRun"),
              sub: t("subInTheLast", {
                scans: t("scansCount", { count: 10 }),
                days: t("daysCount", { count: 14 }),
              }),
            },
            { label: t("hostsCovered"), sub: t("subDistinctAddresses") },
            { label: t("criticalAndHigh"), sub: t("subLatestPerHost") },
            {
              label: t("startedFromApi"),
              sub: t("subApiShare", { api: 0, total: 10 }),
            },
          ]}
        />
      </section>
      {seed && (
        <div inert className="contents">
          <GettingStarted initial={checklist} />
        </div>
      )}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className="flex flex-col gap-4">
          <section data-skeleton-section="recent-scans" className={PANEL}>
            <div className={PANEL_HEAD}>
              <h2 className={PANEL_TITLE}>{t("recentScans")}</h2>
              {link(t("allHistory"))}
            </div>
            <div className="flex flex-col divide-y divide-border">
              {Array.from({ length: WIDGET_ROWS }).map((_, i) => (
                <div key={i} className="flex items-center gap-3 px-4 py-2.5">
                  <SkeletonBlock className="h-8 w-8" />
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block truncate font-mono text-sm">
                      <SkeletonText>https://example.com</SkeletonText>
                    </span>
                    <span className="mt-0.5 flex text-xs">
                      <SkeletonText>00 00 0000</SkeletonText>
                    </span>
                  </span>
                  <SkeletonBlock className="h-4 w-16" />
                </div>
              ))}
            </div>
          </section>
          <section data-skeleton-section="activity" className={PANEL}>
            <div className={PANEL_HEAD}>
              <h2 className={PANEL_TITLE}>{t("panelActivity")}</h2>
              <SkeletonBlock className="h-4 w-20" />
            </div>
            <div className="px-4 py-3">
              <SkeletonBlock className="h-14 w-full" />
              <div className="mt-1.5 flex justify-between text-[11px]">
                <SkeletonText>00 000</SkeletonText>
                <SkeletonText>00 000</SkeletonText>
              </div>
            </div>
          </section>
        </div>
        <div className="flex flex-col gap-4">
          {seed && (
            <div inert className="contents">
              <WatchedSitesPanel
                latestUrl={seed.latestUrl}
                initial={seed.schedules}
              />
            </div>
          )}
          <section data-skeleton-section="severity" className={PANEL}>
            <div className={PANEL_HEAD}>
              <h2 className="flex items-baseline gap-2 text-base font-semibold tracking-tight text-foreground">
                {t("findingsBySeverity")}
                <span className="text-xs font-medium text-muted-foreground">
                  {t("subLatestPerHost")}
                </span>
              </h2>
              <span className="shrink-0 text-xs tabular-nums">
                <SkeletonText>{t("totalCount", { count: 100 })}</SkeletonText>
              </span>
            </div>
            <ul className="flex flex-col px-4 py-2">
              {SEVERITY_ORDER.map((sev) => (
                <li key={sev} className="flex items-center gap-3 py-1.5">
                  <span className="min-w-14 shrink-0 text-xs">
                    <SkeletonText>{severityLabel(sev)}</SkeletonText>
                  </span>
                  <SkeletonBlock className="h-1.5 flex-1 rounded-full" />
                  <span className="w-10 shrink-0 text-right font-mono text-xs">
                    <SkeletonText>00</SkeletonText>
                  </span>
                </li>
              ))}
            </ul>
          </section>
          <section data-skeleton-section="common-findings" className={PANEL}>
            <div className={PANEL_HEAD}>
              <h2 className={PANEL_TITLE}>{t("mostCommonFindings")}</h2>
            </div>
            <ol data-skeleton-varies="rows" className="flex flex-col px-4 py-2">
              {Array.from({ length: WIDGET_ROWS }).map((_, i) => (
                <li key={i} className="flex items-center gap-3 py-1.5">
                  <span className="min-w-0 flex-1 text-sm leading-snug">
                    <SkeletonText>{"x".repeat(23)}</SkeletonText>
                  </span>
                  <SkeletonBlock className="h-4 w-8" />
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>
    </div>
  );
}

/** The panels under their own region: the Dashboard's loading branch. */
export function DashboardSkeleton() {
  const t = useTranslations("dashboard");
  return (
    <SkeletonRegion label={t("loadingScans")}>
      <DashboardPanelsSkeleton />
    </SkeletonRegion>
  );
}

type Extras = {
  checklist: Awaited<ReturnType<typeof fetchChecklist>>;
  schedules: Awaited<ReturnType<typeof fetchSchedules>>;
};

function FirstRunPanel({ checklist }: { checklist: Extras["checklist"] }) {
  const t = useTranslations("dashboard");
  return (
    <div className="mt-6 flex flex-col gap-4">
      <GettingStarted initial={checklist} />
      <div className="rounded-xl border border-dashed border-border bg-card/50 p-5 sm:p-6">
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          {t("firstRunTitle")}
        </h2>
        <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-muted-foreground">
          {t("firstRunBody")}
        </p>
        <ol className="mt-4 flex flex-col gap-2 text-sm text-muted-foreground">
          <li className="flex gap-3">
            <span className="shrink-0 font-mono text-xs text-muted-foreground">
              01
            </span>
            {t("firstRunStep1")}
          </li>
          <li className="flex gap-3">
            <span className="shrink-0 font-mono text-xs text-muted-foreground">
              02
            </span>
            {t("firstRunStep2")}
          </li>
          <li className="flex gap-3">
            <span className="shrink-0 font-mono text-xs text-muted-foreground">
              03
            </span>
            {t("firstRunStep3")}
          </li>
        </ol>
      </div>
    </div>
  );
}

export function Dashboard() {
  const checkText = useCheckText();
  const t = useTranslations("dashboard");
  const tResult = useTranslations("result");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const fmt = useFormatters();
  const now = useNow();
  const severityLabel = useSeverityLabel();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  // Fetched with the data: each sits above a panel, and arriving later it
  // pushed the page down.
  const [extras, setExtras] = useState<Extras | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    setFailed(false);
    fetch(API.DASHBOARD)
      .then((r) => {
        if (!r.ok) {
          if (r.status === 401 || r.status === 403)
            window.location.href = ROUTES.LOGIN;
          throw new Error("unauthorized");
        }
        return r.json();
      })
      .then((d) => {
        if (d && d.severityBreakdown) setData(d);
        else setFailed(true);
        setLoading(false);
      })
      .catch(() => {
        setFailed(true);
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-mount: setState only fires once the request resolves, not synchronously here
    load();
  }, [load]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchChecklist(), fetchSchedules()]).then(
      ([checklist, schedules]) => {
        if (!cancelled) setExtras({ checklist, schedules });
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading || !extras) return <DashboardSkeleton />;
  // A failed /api/internal/dashboard used to return null, leaving the scan form
  // followed by blank space with no message and no way to retry.
  if (failed || !data) {
    return (
      <EmptyState
        className="mt-6"
        icon={AlertTriangle}
        title={t("activityError")}
        description={t("activityErrorBody")}
        action={
          <Button
            variant="outline"
            size="sm"
            className="bg-transparent"
            onClick={load}
          >
            {tCommon("retry")}
          </Button>
        }
      />
    );
  }
  if (data.totalScans === 0) {
    return <FirstRunPanel checklist={extras.checklist} />;
  }

  // Every array below was read unguarded while only severityBreakdown was
  // ever checked, so a partial payload (one field missing, an older API, a
  // truncated proxy response) threw straight into app/dashboard/error.tsx and
  // took out the whole route. Default each one instead.
  const severityBreakdown = data.severityBreakdown ?? {};
  const sb: Record<Severity, number> = {
    critical: Number(severityBreakdown.critical) || 0,
    high: Number(severityBreakdown.high) || 0,
    medium: Number(severityBreakdown.medium) || 0,
    low: Number(severityBreakdown.low) || 0,
    info: Number(severityBreakdown.info) || 0,
  };
  const totalIssues = SEVERITY_ORDER.reduce((sum, s) => sum + sb[s], 0);
  const highPlusCritical = sb.critical + sb.high;
  const sourceBreakdown = Array.isArray(data.sourceBreakdown)
    ? data.sourceBreakdown
    : [];
  const topVulnerabilities = Array.isArray(data.topVulnerabilities)
    ? data.topVulnerabilities
    : [];
  const recentScans = Array.isArray(data.recentScans) ? data.recentScans : [];
  const apiCount = sourceBreakdown.find((s) => s.source === "api")?.count || 0;

  const activity = (
    Array.isArray(data.dailyActivity) ? data.dailyActivity : []
  ).map((d) => ({
    ...d,
    scans: Number(d.scans) || 0,
    issues: Number(d.issues) || 0,
  }));
  const midpoint = Math.floor(activity.length / 2);
  const recentHalf = activity.slice(midpoint).reduce((s, d) => s + d.scans, 0);
  const priorHalf = activity
    .slice(0, midpoint)
    .reduce((s, d) => s + d.scans, 0);
  const windowScans = recentHalf + priorHalf;
  const maxScans = Math.max(...activity.map((d) => d.scans), 1);

  return (
    <div className="flex w-full flex-col gap-4 pt-4">
      <TrialEndingNotice />
      <ScanPrivacyNotice />
      {/* The four totals as one panel of linked cells. Scans run, hosts and
          the API count are all-time and say so by what they count; the
          critical and high number is the latest scan per host, which the cell
          states in words so it is not read as a lifetime tally. */}
      <section data-skeleton-section="totals" className={PANEL}>
        <div className={PANEL_HEAD}>
          <h2 className={PANEL_TITLE}>{t("panelTotals")}</h2>
          <Link
            href={ROUTES.HISTORY}
            className={cn(
              "inline-flex min-h-6 items-center rounded-sm text-xs font-medium text-primary transition-colors hover:text-primary/80",
              LINK_FOCUS,
            )}
          >
            {t("allHistory")}
          </Link>
        </div>
        <StatStrip
          className="p-4"
          items={[
            {
              label: t("scansRun"),
              icon: History,
              tone: "purple",
              value: data.totalScans,
              sub:
                activity.length > 0
                  ? t("subInTheLast", {
                      scans: t("scansCount", { count: windowScans }),
                      days: t("daysCount", { count: activity.length }),
                    })
                  : undefined,
              href: ROUTES.HISTORY,
            },
            {
              label: t("hostsCovered"),
              icon: Globe,
              tone: "primary",
              value: data.uniqueSites,
              sub: t("subDistinctAddresses"),
              href: ROUTES.ASSETS,
            },
            {
              label: t("criticalAndHigh"),
              icon: AlertTriangle,
              tone: "destructive",
              value: highPlusCritical,
              sub: t("subLatestPerHost"),
              href: `${ROUTES.HISTORY}?severity=high`,
            },
            {
              label: t("startedFromApi"),
              icon: Zap,
              tone: "orange",
              value: apiCount,
              sub: t("subApiShare", { api: apiCount, total: data.totalScans }),
              href: FEATURES.API_KEYS
                ? `${ROUTES.PROFILE}?tab=developer`
                : undefined,
            },
          ]}
        />
      </section>

      <GettingStarted initial={extras.checklist} />

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className="flex flex-col gap-4">
          {/* Recent scans: compact rows. Nothing here stretches to the height
              of the column beside it, so four scans stay four short rows. */}
          <section data-skeleton-section="recent-scans" className={PANEL}>
            <div className={PANEL_HEAD}>
              <h2 className={PANEL_TITLE}>{t("recentScans")}</h2>
              {recentScans.length > 0 && (
                <Link
                  href={ROUTES.HISTORY}
                  className={cn(
                    "inline-flex min-h-6 items-center rounded-sm text-xs font-medium text-primary transition-colors hover:text-primary/80",
                    LINK_FOCUS,
                  )}
                >
                  {t("allHistory")}
                </Link>
              )}
            </div>

            {recentScans.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-muted-foreground">
                {t("recentEmpty")}
              </p>
            ) : (
              <ul className="flex flex-col divide-y divide-border">
                {recentScans.slice(0, WIDGET_ROWS).map((scan) => {
                  const worst = worstSeverity(scan.summary);
                  const tone = worst ? SEVERITY_TONE[worst] : null;
                  // Not findings_count alone: a cancelled or still-running scan
                  // has none either, and used to read "Clean" here.
                  const rowState = rowStateOf(scan);
                  const viaApi = scan.source === "api";
                  const partial = rowState === "partial";
                  const grade = scan.site_grade?.trim();
                  return (
                    <li key={scan.public_id}>
                      <Link
                        href={`${ROUTES.HISTORY}?scan=${scan.public_id}`}
                        prefetch={false}
                        className={cn(
                          "group flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:ring-inset",
                          LINK_FOCUS,
                        )}
                      >
                        {grade && (
                          <span
                            title={grade}
                            className={cn(
                              "grid h-8 w-8 shrink-0 place-items-center rounded-md border border-border bg-muted/30 text-sm font-semibold tabular-nums",
                              gradeTone(grade),
                            )}
                          >
                            {grade}
                          </span>
                        )}
                        <span className="min-w-0 flex-1 leading-tight">
                          <span className="block truncate font-mono text-sm text-foreground group-hover:text-primary">
                            {parseUrl(scan.url).full}
                          </span>
                          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                            {fmt.relativeTime(scan.scanned_at, now)}
                            {viaApi && (
                              <span className="rounded-md border border-border px-1.5 text-[11px]">
                                {t("viaApi")}
                              </span>
                            )}
                            {partial && (
                              <span
                                title={t("partialHint")}
                                className="rounded-md border border-border px-1.5 text-[11px]"
                              >
                                {t("partlyChecked")}
                              </span>
                            )}
                          </span>
                        </span>
                        {rowState === "findings" ? (
                          <span
                            className={cn(
                              "flex shrink-0 items-center gap-1.5 text-xs font-semibold tabular-nums",
                              tone?.text || "text-muted-foreground",
                            )}
                          >
                            <span
                              aria-hidden
                              className={cn(
                                "h-2 w-2 rounded-full",
                                tone?.solid ?? "bg-muted-foreground",
                              )}
                            />
                            {tResult("findings", {
                              count: scan.findings_count,
                            })}
                          </span>
                        ) : rowState === "partial" ? null : (
                          <span
                            className={cn(
                              "shrink-0 text-xs font-medium",
                              rowState === "clean"
                                ? "text-[hsl(var(--success))]"
                                : "text-[hsl(var(--warning))]",
                            )}
                          >
                            {rowState === "clean"
                              ? tResult("clean")
                              : rowState === "running"
                                ? tResult("running")
                                : rowState === "cancelled"
                                  ? tResult("cancelled")
                                  : tResult("didNotFinish")}
                          </span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* 14-day activity with its trend. The bars are only a picture of
              the table beside them, so they are hidden from assistive tech and
              the numbers are in a table that is read out. */}
          {activity.length > 0 && (
            <section data-skeleton-section="activity" className={PANEL}>
              <div className={PANEL_HEAD}>
                <h2 className="flex items-baseline gap-2 text-base font-semibold tracking-tight text-foreground">
                  {t("panelActivity")}
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("daysCount", { count: activity.length })}
                  </span>
                </h2>
                <span className="inline-flex shrink-0 items-center gap-1.5 text-xs tabular-nums text-muted-foreground">
                  {t("scansCount", { count: windowScans })}
                  <TrendBadge current={recentHalf} previous={priorHalf} />
                </span>
              </div>
              <div className="px-4 py-3">
                <TooltipProvider delayDuration={100}>
                  <div
                    aria-hidden="true"
                    className="flex h-14 items-end gap-1.5"
                  >
                    {activity.map((d, i) => (
                      <Tooltip key={i}>
                        <TooltipTrigger asChild>
                          <span
                            className={cn(
                              "min-w-0 flex-1 rounded-sm transition-colors",
                              d.scans > 0
                                ? "bg-primary/60 hover:bg-primary/80"
                                : "bg-muted hover:bg-muted-foreground/20",
                            )}
                            style={{
                              height:
                                d.scans > 0
                                  ? `${Math.max((d.scans / maxScans) * 100, 8)}%`
                                  : "8%",
                            }}
                          />
                        </TooltipTrigger>
                        <TooltipContent side="top" className="text-xs">
                          <p className="font-medium">{fmtDay(d.day, locale)}</p>
                          <p className="text-muted-foreground">
                            {t("scansCount", { count: d.scans })}
                            {d.scans > 0 &&
                              `, ${t("issuesCount", { count: d.issues })}`}
                          </p>
                        </TooltipContent>
                      </Tooltip>
                    ))}
                  </div>
                </TooltipProvider>
                <div
                  aria-hidden="true"
                  className="mt-1.5 flex justify-between text-[11px] text-muted-foreground"
                >
                  <span>{fmtDay(activity[0].day, locale)}</span>
                  <span>
                    {fmtDay(activity[activity.length - 1].day, locale)}
                  </span>
                </div>
                {/* A caption escapes a clipped table box and paints on screen,
                    so the wrapper is what gets hidden, as danger-score-trend
                    does. */}
                <div className="sr-only">
                  <table>
                    <caption>
                      {`${t("activityAlt", {
                        from: fmtDay(activity[0].day, locale),
                        to: fmtDay(activity[activity.length - 1].day, locale),
                      })}, ${t("scansTotal", { count: windowScans })}`}
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">{t("colDate")}</th>
                        <th scope="col">{t("colScans")}</th>
                        <th scope="col">{t("colIssues")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activity.map((d) => (
                        <tr key={d.day}>
                          <th scope="row">{fmtDay(d.day, locale)}</th>
                          <td>{fmt.number(d.scans)}</td>
                          <td>{fmt.number(d.issues)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}
        </div>

        <div className="flex flex-col gap-4">
          <WatchedSitesPanel
            latestUrl={recentScans[0]?.url ?? null}
            initial={extras.schedules}
          />

          {/* Severity totals: the parts of one whole, so a proportional bar
              per level. The count is the latest scan per host. */}
          <section data-skeleton-section="severity" className={PANEL}>
            <div className={PANEL_HEAD}>
              <h2 className="flex items-baseline gap-2 text-base font-semibold tracking-tight text-foreground">
                {t("findingsBySeverity")}
                <span className="text-xs font-medium text-muted-foreground">
                  {t("subLatestPerHost")}
                </span>
              </h2>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {t("totalCount", { count: totalIssues })}
              </span>
            </div>
            <ul className="flex flex-col px-4 py-2">
              {SEVERITY_ORDER.map((sev) => {
                const count = sb[sev];
                const tone = SEVERITY_TONE[sev];
                const pct = totalIssues > 0 ? (count / totalIssues) * 100 : 0;
                return (
                  <li key={sev} className="flex items-center gap-3 py-1.5">
                    <span className="min-w-14 shrink-0 text-xs text-muted-foreground">
                      {severityLabel(sev)}
                    </span>
                    <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                      <span
                        className={cn("block h-full rounded-full", tone.solid)}
                        style={{ width: `${pct}%` }}
                      />
                    </span>
                    <span className="w-10 shrink-0 text-right font-mono text-xs tabular-nums text-foreground">
                      {fmt.number(count)}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>

          {/* Most common findings, ranked */}
          <section data-skeleton-section="common-findings" className={PANEL}>
            <div className={PANEL_HEAD}>
              <h2 className={PANEL_TITLE}>{t("mostCommonFindings")}</h2>
            </div>
            {topVulnerabilities.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-muted-foreground">
                {t("patternsLater")}
              </p>
            ) : (
              <ol
                data-skeleton-varies="rows"
                className="flex flex-col px-4 py-2"
              >
                {topVulnerabilities.map((v, i) => {
                  const tone = severityTone(v.severity);
                  return (
                    <li
                      key={`${v.title}-${i}`}
                      className="flex items-center gap-3 py-1.5"
                    >
                      <span
                        aria-hidden
                        className={cn(
                          "h-2 w-2 shrink-0 rounded-full",
                          tone.solid,
                        )}
                      />
                      {/* A check title comes out of our own catalogue, so the
                          row can be sized to hold it. On a 320px phone the
                          dot, the count column and the gaps leave about
                          200px, and "Missing Content-Security-Policy header"
                          measures roughly 260px, so `truncate` here cut the
                          finding's name in half on the one screen that is
                          meant to tell you what keeps going wrong. */}
                      <span className="min-w-0 flex-1 text-sm leading-snug text-foreground">
                        {checkText(v.title)}
                      </span>
                      <span className="w-8 shrink-0 text-right font-mono text-xs tabular-nums text-muted-foreground">
                        {fmt.number(v.count)}
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
