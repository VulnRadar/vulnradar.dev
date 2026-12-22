"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  Loader2,
  Search,
  ExternalLink,
  ChevronDown,
  ChevronRight,
  Globe,
  Radar,
  RefreshCw,
  Clock,
  Crown,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { cn, safeHref } from "@/lib/ui/utils";
import { API, ROUTES } from "@/lib/config/client-constants";
import { useTranslations } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";
import { useNow } from "@/lib/ui/clock";
import { useApiErrorMessage } from "@/components/scanner/use-api-error-message";
import { refreshAvailability } from "./panel-freshness";
import { useAvailabilityText } from "./panel-refresh";
import { armScanAgain } from "@/lib/ui/scan-again";
import { useAuth } from "@/components/providers/auth-provider";
import {
  PremiumUpgradeModal,
  PREMIUM_FEATURES,
  hasFeatureAccess,
} from "@/components/modals/premium-upgrade-modal";
import type {
  DiscoveredSubdomain,
  DiscoveryResult,
} from "@/lib/scanner/subdomain-types";
import { LeadingIcon } from "@/components/shared/leading-icon";

// Re-exported so existing importers (e.g. app/shared/[token]/page.tsx) keep
// importing DiscoveryResult from this component unchanged.
export type { DiscoveryResult } from "@/lib/scanner/subdomain-types";

interface SubdomainDiscoveryProps {
  url: string;
  onScanSubdomain?: (url: string) => void;
  /**
   * Anonymous/shared view (app/shared/[token]/page.tsx): the viewer has no
   * session or API key to authenticate a discovery POST with, and it isn't
   * their scan to spend rate-limit budget on. Suppresses the "Discover
   * subdomains" button and the cache-refresh button entirely; the section
   * only ever renders `cachedResult`, read-only, or nothing at all.
   */
  readOnly?: boolean;
  /** Pre-fetched cache snapshot for readOnly mode. Ignored otherwise. */
  cachedResult?: DiscoveryResult | null;
  /**
   * Auto-discovered result captured during the scan (result.subdomains). Used
   * as the initial data for the OWNER view so the subdomain panel renders
   * immediately, with no "Discover subdomains" click. A manual discover or
   * refresh still overrides it. Ignored in readOnly mode, which shows
   * cachedResult instead.
   */
  initialResult?: DiscoveryResult | null;
}

// Source attribution doesn't carry security meaning, so every source gets
// the same neutral treatment instead of an arbitrary rainbow of hues.
const SOURCE_BADGE = "bg-muted text-muted-foreground border-border";

// HTTP status buckets map onto the same success/warning/destructive scale
// used everywhere else, never a raw Tailwind palette colour.
const STATUS_DOT: Record<string, string> = {
  gray: "bg-muted-foreground/30",
  green: "bg-[hsl(var(--success))]",
  blue: "bg-primary",
  amber: "bg-[hsl(var(--warning))]",
  red: "bg-destructive",
};
const STATUS_TEXT: Record<string, string> = {
  gray: "text-muted-foreground",
  green: "text-[hsl(var(--success))]",
  blue: "text-primary",
  amber: "text-[hsl(var(--warning))]",
  red: "text-destructive",
};
function statusBucket(code?: number): string {
  if (!code) return "gray";
  if (code >= 200 && code < 300) return "green";
  if (code >= 300 && code < 400) return "blue";
  if (code >= 400 && code < 500) return "amber";
  return "red";
}

// formatAge used to be redefined here, byte-identical to the exported one,
// while the same import statement above already pulled formatRefreshAvailability
// out of that very module -- and lib/ui/relative-time.ts names this component
// as the consumer its wording came from. The two sibling panels (port sweep,
// DNS records) import it, so the private copy was a silent divergence waiting
// for the next wording change.

// Mirrors the real stage names the server reports from
// lib/scanner/discovery-progress.ts -- this is a label lookup, not a
// simulation. The stage/stageIndex driving the bar comes from the server.
const DISCOVERY_STAGE_KEY: Record<string, string> = {
  queued: "sdStageQueued",
  querying_sources: "sdStageQueryingSources",
  brute_force: "sdStageBruteForce",
  dns_resolution: "sdStageDnsResolution",
  reachability: "sdStageReachability",
  done: "sdStageDone",
};

const PROGRESS_POLL_MS = 700;
/** The client can't know the request is truly done until the POST itself resolves. */
const MAX_LIVE_PERCENT = 96;
/**
 * A cache hit or a genuinely fast discovery can resolve before the first
 * progress poll ever lands, so showing the loading card for a few ms reads
 * as a flash of 0% rather than "it worked, fast." Loading UI stays hidden
 * until this much time has passed; if the request finishes first, the fast
 * path skips it entirely and fades straight into the result instead (see
 * `showProgressUi` below).
 */
const LOADING_UI_DELAY_MS = 800;

/**
 * The card a host with no discovery result yet shows, in every state of the
 * first run. The Discover button stays mounted through loading and errors:
 * this used to swap for a loading card and back, so the keyboard user who
 * pressed it lost the element holding focus and a screen reader heard nothing
 * at all. State changes land in one live region under it, which is mounted
 * whether or not it has anything to say, since a region inserted together with
 * its first text is not reliably announced.
 */
export function DiscoverCard({
  loading,
  showProgressUi,
  progress,
  progressMessage,
  error,
  onDiscover,
}: {
  loading: boolean;
  /** The loading detail stays out of sight for the first moments so a fast or
   *  cached discovery never flashes a near-zero bar; the status text is there
   *  for assistive tech either way. */
  showProgressUi: boolean;
  progress: number;
  progressMessage: string;
  error: string | null;
  onDiscover: () => void;
}) {
  const t = useTranslations("result");
  // The inset is on the children, not this wrapper, so its title and action
  // share the edges of the host rows above it (the layout gate's host-fact
  // column check).
  return (
    <div className="py-4">
      <div className="flex flex-col px-4 sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <LeadingIcon icon={Globe} className="text-muted-foreground" />
          <div>
            <h3 className="text-sm font-semibold text-foreground">
              {t("sdTitle")}
            </h3>
            <p className="text-xs text-muted-foreground">{t("sdDesc")}</p>
          </div>
        </div>
        {/* aria-disabled rather than disabled: a button that disables itself
            while it has focus drops it, and the press that started the run
            would leave the keyboard with nowhere to be. */}
        <Button
          onClick={onDiscover}
          aria-disabled={loading}
          size="sm"
          variant="outline"
          className="gap-2 bg-transparent shrink-0 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        >
          {loading ? (
            <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Search aria-hidden className="h-3.5 w-3.5" />
          )}
          {t("sdDiscover")}
        </Button>
      </div>
      <div aria-live="polite" aria-busy={loading} className="px-4">
        {loading && (
          <div role="status" className={cn(showProgressUi && "mt-4")}>
            <p
              className={cn(
                showProgressUi
                  ? "text-sm font-medium text-foreground"
                  : "sr-only",
              )}
            >
              {t("sdDiscovering")}
            </p>
            {showProgressUi && (
              <>
                <p className="mt-1 text-xs text-muted-foreground">
                  {progressMessage}
                </p>
                <div className="mt-3 w-full max-w-xs">
                  <Progress
                    value={progress}
                    aria-label={t("sdProgressAria")}
                    className="h-2"
                  />
                  <p className="mt-1.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                    {t("sdPercent", { percent: progress })}
                  </p>
                </div>
              </>
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

export function SubdomainDiscovery({
  url,
  onScanSubdomain,
  readOnly = false,
  cachedResult = null,
  initialResult = null,
}: SubdomainDiscoveryProps) {
  const t = useTranslations("result");
  const fmt = useFormatters();
  const now = useNow();
  const availabilityText = useAvailabilityText();
  const apiErrorText = useApiErrorMessage();
  const router = useRouter();
  const { me, isStaff } = useAuth();
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // A manual "Discover"/"Refresh" fills this in and overrides the
  // auto-discovered initialResult; null until the owner runs one by hand.
  const [manualResult, setManualResult] = useState<DiscoveryResult | null>(
    null,
  );
  // What actually renders. readOnly (shared view) never fetches and shows the
  // read-only cache snapshot directly; the owner view shows a manual result if
  // they ran one, otherwise the auto-discovered result captured during the
  // scan. Derived, not mirrored into state, so a prop that changes after mount
  // (e.g. navigating between scans without a remount) is never stale.
  const effectiveResult = readOnly
    ? (cachedResult ?? null)
    : (manualResult ?? initialResult ?? null);
  const [error, setError] = useState<string | null>(null);
  // Auto-discovered (and shared) results start expanded so the subdomains are
  // visible immediately; an owner view with nothing discovered yet stays
  // collapsed behind the "Discover subdomains" button.
  // Collapsed by default on every page, like the other result panels. A manual
  // Discover/refresh still expands it (setExpanded(true) in handleDiscover).
  const [expanded, setExpanded] = useState(false);
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressMessage, setProgressMessage] = useState("");
  // Gates the loading card itself (see LOADING_UI_DELAY_MS above), separate
  // from `loading`, which still tracks whether a request is in flight.
  const [showProgressUi, setShowProgressUi] = useState(false);
  // What a screen reader is told when a run ends. Rendered in a live region
  // that outlives the swap from the Discover card to the result card.
  const [announcement, setAnnouncement] = useState("");
  // The result card's heading button, where focus goes when a run that was
  // started from the Discover button finishes: that button is gone by then.
  const resultToggleRef = useRef<HTMLButtonElement>(null);
  const focusResult = useRef(false);
  const progressInterval = useRef<NodeJS.Timeout | null>(null);
  const loadingUiTimer = useRef<NodeJS.Timeout | null>(null);

  const userPlan = me?.plan || "free";
  // Staff members have access to all premium features
  const canRefreshDNS =
    isStaff ||
    hasFeatureAccess(
      userPlan,
      PREMIUM_FEATURES.subdomain_discovery.requiredPlan,
    );

  useEffect(() => {
    if (focusResult.current && manualResult) {
      focusResult.current = false;
      resultToggleRef.current?.focus();
    }
  }, [manualResult]);

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      if (progressInterval.current) {
        clearInterval(progressInterval.current);
      }
      if (loadingUiTimer.current) {
        clearTimeout(loadingUiTimer.current);
      }
    };
  }, []);

  /**
   * Polls the real server-side stage of an in-flight discovery request
   * (see lib/scanner/discovery-progress.ts). The POST itself is unaffected
   * and stays the source of truth for the final result -- this only reads
   * a live snapshot of how far it has actually gotten.
   */
  function startProgressPolling(progressToken: string) {
    setProgress(0);
    setProgressMessage(t("sdStageQueued"));

    progressInterval.current = setInterval(async () => {
      try {
        const res = await fetch(API.SCAN_DISCOVER_PROGRESS(progressToken));
        if (!res.ok) return;
        const data = await res.json();
        const pct = Math.min(
          MAX_LIVE_PERCENT,
          Math.round((data.stageIndex / data.stagesTotal) * MAX_LIVE_PERCENT),
        );
        setProgress(pct);
        setProgressMessage(
          Object.hasOwn(DISCOVERY_STAGE_KEY, data.stage)
            ? t(DISCOVERY_STAGE_KEY[data.stage])
            : t("sdStageUnknown"),
        );
      } catch {
        // A missed poll just leaves the bar briefly stale, not wrong.
      }
    }, PROGRESS_POLL_MS);
  }

  function stopProgressPolling() {
    if (progressInterval.current) {
      clearInterval(progressInterval.current);
      progressInterval.current = null;
    }
    setProgress(100);
  }

  async function handleDiscover(forceRefresh = false) {
    // Anonymous/shared viewers have no UI path that calls this (no button
    // rendered below), but this is the actual line that would spend
    // rate-limit budget and hit a 401 -- guard it directly too.
    if (readOnly || loading) return;

    // Check if user has premium access for refresh
    if (forceRefresh && !canRefreshDNS) {
      setShowUpgradeModal(true);
      return;
    }

    // v4 names the id a caller polls progress with progressToken; requestId
    // is the correlation id of every v4 response.
    const progressToken = crypto.randomUUID();
    if (forceRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
      setShowProgressUi(false);
      startProgressPolling(progressToken);
      loadingUiTimer.current = setTimeout(
        () => setShowProgressUi(true),
        LOADING_UI_DELAY_MS,
      );
    }
    setError(null);
    try {
      const res = await fetch(API.SCAN_DISCOVER, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, forceRefresh, progressToken }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 401) {
          setError(t("sdNeedLogin"));
        } else {
          setError(apiErrorText(data, t("sdFailed")));
        }
      } else {
        if (!forceRefresh) focusResult.current = true;
        setManualResult(data);
        setExpanded(true);
        setAnnouncement(
          t("sdFinished", { total: data.total, reachable: data.reachable }),
        );
      }
    } catch {
      setError(t("sdRequestFailed"));
    } finally {
      if (loadingUiTimer.current) {
        clearTimeout(loadingUiTimer.current);
        loadingUiTimer.current = null;
      }
      stopProgressPolling();
      setLoading(false);
      setRefreshing(false);
    }
  }

  const liveAnnouncement = (
    <p role="status" aria-live="polite" className="sr-only">
      {announcement}
    </p>
  );

  if (!effectiveResult) {
    // No cached data for this host: the shared page renders nothing at
    // all rather than an empty state or a button anonymous viewers can't
    // use anyway.
    if (readOnly) return null;
    return (
      <>
        {liveAnnouncement}
        <PremiumUpgradeModal
          open={showUpgradeModal}
          onOpenChange={setShowUpgradeModal}
          feature={PREMIUM_FEATURES.subdomain_discovery}
          currentPlan={userPlan}
        />
        <DiscoverCard
          loading={loading}
          showProgressUi={showProgressUi}
          progress={progress}
          progressMessage={progressMessage}
          error={error}
          onDiscover={() => handleDiscover(false)}
        />
      </>
    );
  }

  const cachedAge = effectiveResult.cachedAt
    ? fmt.relativeTime(effectiveResult.cachedAt, now)
    : null;
  const availability =
    effectiveResult.cached && effectiveResult.expiresAt
      ? refreshAvailability(effectiveResult.expiresAt, now)
      : null;
  const reachable = effectiveResult.subdomains.filter((s) => s.reachable);
  const unreachable = effectiveResult.subdomains.filter((s) => !s.reachable);

  return (
    <>
      {liveAnnouncement}
      <PremiumUpgradeModal
        open={showUpgradeModal}
        onOpenChange={setShowUpgradeModal}
        feature={PREMIUM_FEATURES.subdomain_discovery}
        currentPlan={userPlan}
      />
      <div
        className={cn(
          "overflow-hidden",
          // Skipped the loading card (fast/cached path): fade the result
          // in instead of a hard cut so it still reads as deliberate.
          !showProgressUi && "animate-fade-in",
        )}
      >
        <button
          ref={resultToggleRef}
          type="button"
          onClick={() => setExpanded(!expanded)}
          // a11y (SC 4.1.2): every sibling result panel (response headers,
          // threat intel, DNS records, screenshot, software inventory) reports
          // its expanded state; this one was the outlier.
          aria-expanded={expanded}
          className="flex items-center gap-2 w-full px-4 py-3 text-left hover:bg-muted/50 transition-colors"
        >
          <Globe
            aria-hidden
            className="h-4 w-4 shrink-0 text-muted-foreground"
          />
          <span className="text-sm font-semibold text-foreground flex-1">
            {t("sdTitle")}
          </span>
          <span className="text-xs text-muted-foreground">
            {t("sdReachableOfFound", {
              reachable: effectiveResult.reachable,
              total: effectiveResult.total,
            })}
          </span>
          {expanded ? (
            <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" />
          ) : (
            <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />
          )}
        </button>

        {expanded && (
          <div className="border-t border-border">
            {/* Stats bar */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 bg-muted/30 border-b border-border">
              <span className="text-xs text-muted-foreground">
                {t.rich("sdDomain", {
                  domain: effectiveResult.domain,
                  b: (chunks) => (
                    <span className="font-medium text-foreground">
                      {chunks}
                    </span>
                  ),
                })}
              </span>
              <span className="text-xs text-[hsl(var(--success))]">
                {t("sdReachableCount", { count: effectiveResult.reachable })}
              </span>
              <span className="text-xs text-muted-foreground">
                {t("sdUnreachableCount", {
                  count: effectiveResult.total - effectiveResult.reachable,
                })}
              </span>

              {/* Freshness + refresh. Always shown (even for a snapshot older
                  than the cache window) so the panel reads as "here is the
                  latest known set" rather than reverting to the button. */}
              <div className="flex items-center gap-2 ml-auto">
                <div className="flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-[hsl(var(--warning))]" />
                  <span className="text-xs text-muted-foreground">
                    {cachedAge
                      ? t("panelFetched", { age: cachedAge })
                      : t("sdLatestKnown")}
                    {availability && (
                      <>
                        {" "}
                        <span className="font-medium text-foreground">
                          {availabilityText(availability)}
                        </span>
                      </>
                    )}
                  </span>
                </div>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() => handleDiscover(true)}
                    disabled={refreshing}
                    className={cn(
                      "relative inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium transition-colors disabled:opacity-50 after:absolute after:-inset-x-1 after:-inset-y-2 after:content-['']",
                      canRefreshDNS
                        ? "text-foreground hover:bg-muted"
                        : "text-primary hover:bg-primary/10",
                    )}
                    title={
                      canRefreshDNS
                        ? t("sdForceRefresh")
                        : t("panelUpgradeTitle")
                    }
                    aria-label={
                      canRefreshDNS
                        ? t("sdForceRefresh")
                        : t("panelUpgradeTitle")
                    }
                  >
                    {refreshing ? (
                      <Loader2
                        aria-hidden
                        className="h-3.5 w-3.5 animate-spin"
                      />
                    ) : canRefreshDNS ? (
                      <RefreshCw aria-hidden className="h-3.5 w-3.5" />
                    ) : (
                      <Crown aria-hidden className="h-3.5 w-3.5" />
                    )}
                    <span className="hidden @xl:inline">
                      {canRefreshDNS ? t("sdRefreshNow") : "Pro"}
                    </span>
                  </button>
                )}
              </div>
            </div>

            {/* Source breakdown */}
            {effectiveResult.sources && (
              <div className="flex flex-wrap items-center gap-2 px-4 py-2 border-b border-border">
                <span className="text-[11px] uppercase tracking-wider text-muted-foreground font-medium">
                  {t("sdSources")}
                </span>
                {Object.entries(effectiveResult.sources).map(
                  ([source, count]) => (
                    <span
                      key={source}
                      className={cn(
                        "inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-medium border",
                        SOURCE_BADGE,
                      )}
                    >
                      {source}
                      <span className="opacity-60">{count}</span>
                    </span>
                  ),
                )}
              </div>
            )}

            {/* Reachable subdomains */}
            {reachable.length > 0 && (
              <div className="px-4 py-3 border-b border-border">
                <p className="text-[11px] font-medium text-[hsl(var(--success))] uppercase tracking-wider mb-2">
                  {t("sdReachable")}
                </p>
                <div className="flex flex-col gap-1">
                  {reachable.map((sub) => (
                    <SubdomainRow
                      key={sub.subdomain}
                      sub={sub}
                      onScanSubdomain={onScanSubdomain}
                      router={router}
                    />
                  ))}
                </div>
              </div>
            )}

            {/* Unreachable subdomains (collapsed by default) */}
            {unreachable.length > 0 && (
              <UnreachableSection subdomains={unreachable} />
            )}
          </div>
        )}
      </div>
    </>
  );
}

function SubdomainRow({
  sub,
  onScanSubdomain,
  router,
}: {
  sub: DiscoveredSubdomain;
  onScanSubdomain?: (url: string) => void;
  router: ReturnType<typeof useRouter>;
}) {
  const t = useTranslations("result");
  function handleScanClick() {
    if (onScanSubdomain) {
      onScanSubdomain(sub.url);
    } else {
      // Pressing Scan on a row is the request. Without the grant the dashboard
      // would only prefill the form (lib/ui/scan-again.ts).
      armScanAgain(sub.url);
      router.push(`${ROUTES.DASHBOARD}?scan=${encodeURIComponent(sub.url)}`);
    }
  }

  return (
    <div className="flex items-center gap-1.5 sm:gap-2 px-1.5 sm:px-2 py-1.5 rounded-md hover:bg-muted/50 transition-colors group">
      <span
        className={cn(
          "w-1.5 h-1.5 rounded-full shrink-0",
          STATUS_DOT[statusBucket(sub.statusCode)],
        )}
      />
      <span
        title={sub.subdomain}
        className="min-w-0 wrap-anywhere text-[11px] sm:truncate sm:text-xs font-mono text-foreground"
      >
        {sub.subdomain}
      </span>
      {/* Source tags */}
      <div className="flex items-center gap-1 shrink-0">
        {sub.sources?.map((source) => (
          <span
            key={source}
            className={cn(
              "hidden @xl:inline-flex px-1 py-px rounded-md text-[11px] font-medium border",
              SOURCE_BADGE,
            )}
          >
            {source}
          </span>
        ))}
      </div>
      <span className="flex-1" />
      {sub.statusCode && (
        <span
          className={cn(
            "text-[11px] font-mono",
            STATUS_TEXT[statusBucket(sub.statusCode)],
          )}
        >
          {sub.statusCode}
        </span>
      )}
      <a
        href={safeHref(sub.url)}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={t("sdOpenAria", { name: sub.subdomain })}
        // The anchor had no box at all: just a 12px glyph, a 12x12 target in
        // a list that can run to dozens of rows. The icon keeps its size, the
        // hit area does not.
        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-primary sm:h-6 sm:w-6"
      >
        <ExternalLink className="h-3 w-3" />
      </a>
      <Button
        variant="ghost"
        size="sm"
        onClick={handleScanClick}
        className="h-9 px-2 text-[11px] gap-1 shrink-0 sm:h-6"
      >
        <Radar className="h-3 w-3" />
        {t("sdScan")}
      </Button>
    </div>
  );
}

function UnreachableSection({
  subdomains,
}: {
  subdomains: DiscoveredSubdomain[];
}) {
  const t = useTranslations("result");
  const [show, setShow] = useState(false);

  return (
    <div className="px-4 py-3">
      <button
        type="button"
        onClick={() => setShow(!show)}
        aria-expanded={show}
        // The visible control is 10px type beside a 12px chevron with no
        // padding, so the tappable box was about 12px tall against the 24px
        // floor in SC 2.5.8 - and its own sibling disclosure higher up this
        // file already uses px-4 py-3. py-1.5 plus an after: hit area widens
        // the target without moving the text, the same trick
        // components/scanner/inline-auth-form.tsx uses for its icon button.
        className="relative text-[11px] font-medium text-muted-foreground uppercase tracking-wider hover:text-foreground transition-colors flex items-center gap-1 py-1.5 after:absolute after:-inset-x-2 after:-inset-y-1 after:content-['']"
      >
        {show ? (
          <ChevronDown className="h-3 w-3" />
        ) : (
          <ChevronRight className="h-3 w-3" />
        )}
        {t("sdUnreachableCount", { count: subdomains.length })}
      </button>
      {show && (
        <div className="flex flex-col gap-1 mt-2">
          {subdomains.map((sub) => (
            <div
              key={sub.subdomain}
              className="flex items-center gap-2 px-2 py-1 rounded-md"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground/30 shrink-0" />
              <span className="min-w-0 wrap-anywhere text-[11px] font-mono text-muted-foreground sm:truncate">
                {sub.subdomain}
              </span>
              <div className="flex items-center gap-1 shrink-0">
                {sub.sources?.map((source) => (
                  <span
                    key={source}
                    className={cn(
                      "hidden @xl:inline-flex px-1 py-px rounded-md text-[11px] font-medium border opacity-60",
                      SOURCE_BADGE,
                    )}
                  >
                    {source}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
