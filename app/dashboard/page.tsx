"use client";

import { useState, useCallback, useEffect, Suspense, useRef } from "react";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useViewScroll } from "@/lib/hooks/use-view-scroll";
import { ROUTES } from "@/lib/config/client-constants";
import { useConfirm } from "@/components/shared/use-confirm";
import { fetchAiInfo, isAiAvailable } from "@/components/shared/ai-info";
import {
  clearQueryParams,
  setQueryParams,
  removeQueryParam,
  LOCATION_CHANGE_EVENT,
} from "@/lib/ui/url-state";
import { AppPageShell } from "@/components/shared/app-page-shell";
import { InlineAlert } from "@/components/shared/inline-alert";
import { PlanChangeNotice } from "@/components/billing/plan-change-notice";
import { ScanHero } from "@/components/scanner/scan-hero";
import {
  ScanForm,
  type ScanMode,
  type ScanFormPayload,
  type InlineAuthValue,
} from "@/components/scanner/scan-form";
import { discoverUrl } from "@/components/scanner/scan-target";
import { ScanningIndicator } from "@/components/scanner/scanning-indicator";
import { Dashboard } from "@/components/scanner/dashboard";
import {
  DashboardErrorState,
  describeFailure,
  type ErrorKind,
} from "@/components/scanner/dashboard-error-state";
import { errorKindForFailure } from "@/components/scanner/scan-failure";
import type { AccessRuleDetail } from "@/components/scanner/dashboard-error-state";
import { DashboardBulkResult } from "@/components/scanner/dashboard-bulk-result";
import { toast } from "@/components/ui/use-toast";
import { DashboardResults } from "@/components/scanner/dashboard-results";
import type { ScanAuthReport } from "@/lib/scanner/auth/types";
import {
  AiChoiceModal,
  type AiSummary,
} from "@/components/scanner/ai-choice-modal";
import { CrawlUrlSelector } from "@/components/scanner/crawl-url-selector";
import type { CrawlInfo } from "@/components/scanner/crawl-pages-info";
import type { ScanTag } from "@/components/history";
// The status poll loop and its types live in their own module so they can be
// exercised by a test without mounting this whole page (AUDIT-014#scanui-09).
import {
  pollScanStatus,
  maxWaitMs,
  PollAbortedError,
  PollGaveUpError,
  type ScanProgressState,
} from "./poll-scan-status";
import { buildScanRequest, createdScanId } from "./scan-request";
import { readCreateRefusal } from "./v4-scan";
import { scanResultFromV4 } from "@/lib/history/detail";
import { readErrorEnvelope } from "@/lib/api/client";
import { useApiErrorMessage } from "@/components/scanner/use-api-error-message";
import { announcementMessage, currentAnnouncement } from "./scan-announcement";
import {
  scanAgainPayload,
  scanParamIsTarget,
  scanParamPrefill,
  scanParamToStart,
} from "./scan-param";
import { consumeScanAgain } from "@/lib/ui/scan-again";
import { readRememberedScan, rememberRunningScan } from "./running-scan";
import { useDashboardLink } from "./use-dashboard-link";
import { useBulkProgress } from "./use-bulk-progress";

import type {
  ScanResult,
  ScanStatus,
  Vulnerability,
} from "@/lib/scanner/types";
import type {
  V4ApiError,
  V4AuthenticatedScan,
  V4BulkResult,
  V4Scan,
  V4ScanStatus,
} from "@/lib/api/v4/public-types";
import { DEFAULT_SCAN_NOTE } from "@/lib/config/client-constants";
import { API } from "@/lib/config/client-constants";
import { useClientConfig } from "@/lib/hooks/use-client-config";
import { DashboardDataSkeleton } from "@/components/dashboard/dashboard-skeleton";
import {
  PremiumUpgradeModal,
  PREMIUM_FEATURES,
} from "@/components/modals/premium-upgrade-modal";
import { useAuth } from "@/components/providers/auth-provider";
import {
  crawlInfoFromV4,
  hasUnreadPages,
} from "@/components/scanner/crawl-pages-utils";

// Only a crawl shows it, and it brings the findings list and detail with it.
const CrawlLiveResult = dynamic(
  () =>
    import("@/components/scanner/crawl-live-result").then(
      (m) => m.CrawlLiveResult,
    ),
  { loading: () => null },
);

/** Gap between retries of a bulk URL that was refused for concurrency, and the
 *  ceiling on how long one URL is allowed to wait for a slot before it is
 *  reported as refused. See handleBulkScan. */
const BULK_CONCURRENCY_RETRY_MS = 3000;
const BULK_CONCURRENCY_MAX_WAIT_MS = 120000;

/**
 * The shell sits OUTSIDE the Suspense boundary on purpose. DashboardContent
 * reads useSearchParams, so it suspends on first render; with the boundary
 * around the whole page the fallback used to redraw Header and Footer as grey
 * boxes over chrome that needs no data at all. Only the console itself waits.
 *
 * pb-16 with no top padding is this page's own measurement: ScanHero carries
 * the top spacing.
 */
export default function DashboardPage() {
  return (
    <AppPageShell padding="pb-16">
      <Suspense fallback={<DashboardDataSkeleton />}>
        <DashboardContent />
      </Suspense>
    </AppPageShell>
  );
}

function DashboardContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { me } = useAuth();
  const t = useTranslations("dashboard");
  const tScan = useTranslations("scan");
  const apiErrorText = useApiErrorMessage();
  const {
    scanStatusPollIntervalMs,
    scanTimeoutSeconds,
    crawlScanTimeoutSeconds,
  } = useClientConfig();
  const runScanRef = useRef<
    | ((
        url: string,
        crawlUrls?: string[],
        mode?: ScanMode,
        categoryFilter?: string[],
        auth?: InlineAuthValue,
        isPublic?: boolean,
        captureScreenshot?: boolean,
        portScan?: boolean,
        targetType?: ScanFormPayload["targetType"],
      ) => Promise<void>)
    | null
  >(null);
  /** The last scan the user asked for, so a failure can be retried as-is. */
  const lastScanPayloadRef = useRef<ScanFormPayload | null>(null);
  // Set by handleCancelScan, read once by runScan right after
  // pollScanStatus settles. Without this, a user-initiated cancel resets
  // the UI to idle immediately, but the poll loop's in-flight request is
  // still running underneath -- it resolves moments later with the
  // server's own "status: failed, error: Cancelled" (from the DELETE
  // handler) and would otherwise clobber the idle reset with a jarring
  // "scan failed" screen right after the user clicked away.
  const cancelledRef = useRef(false);
  // Aborts the in-flight status-poll loop. Replaced per run, aborted on
  // cancel and on unmount (the App Router keeps this module's JS context
  // alive across a client navigation, so without the unmount abort the loop
  // outlives the page).
  const pollAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => pollAbortRef.current?.abort(), []);
  const [status, setStatus] = useState<ScanStatus>("idle");
  const [showLimitModal, setShowLimitModal] = useState(false);
  const [result, setResult] = useState<ScanResult | null>(null);
  // The completed scan's public id: the one id every v4 and history route
  // takes, and the one that goes in the ?scan= URL. Null for a result the
  // server did not save (the authenticated route answers id: null then).
  const [scanId, setScanId] = useState<string | null>(null);
  // The in-flight job's id, tracked separately from scanId (which only gets
  // set once a scan actually finishes) -- this is what "Cancel scan" targets
  // while status === "scanning". Cleared whenever the poll loop exits for any
  // reason, so a stale id can never be cancelled after its own run already
  // ended.
  const [runningScanId, setRunningScanId] = useState<string | null>(null);
  const { confirm, confirmDialog } = useConfirm();
  const [scanTags, setScanTags] = useState<ScanTag[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [errorDetails, setErrorDetails] = useState<string | null>(null);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  // The server's code for a refusal, so the failure screen does not have to
  // tell three kinds of 429 apart by reading their sentences.
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [errorRefusal, setErrorRefusal] = useState<{
    reasonCode: string | null;
    rule: AccessRuleDetail | null;
  } | null>(null);
  const [errorUrl, setErrorUrl] = useState<string | null>(null);
  const [errorForcedKind, setErrorForcedKind] = useState<ErrorKind | undefined>(
    undefined,
  );
  const [authReport, setAuthReport] = useState<ScanAuthReport | null>(null);
  const [scanningUrl, setScanningUrl] = useState<string | null>(null);
  const [scanningMode, setScanningMode] = useState<ScanMode>("quick");
  const [scanningCategories, setScanningCategories] = useState<
    string[] | undefined
  >(undefined);
  const [scanProgress, setScanProgress] = useState<ScanProgressState | null>(
    null,
  );
  const [selectedIssue, setSelectedIssue] = useState<Vulnerability | null>(
    null,
  );
  const [scanNotes, setScanNotes] = useState("");
  // Findings the result had when it appeared, kept for the completion
  // announcement. Reading result.findings at render would re-announce "Scan
  // complete" whenever the list is later replaced (a false positive marked, an
  // AI review applied).
  const [completedFindings, setCompletedFindings] = useState<number | null>(
    null,
  );
  // Set by Stop, which returns to the form with nothing on screen to say why.
  const [cancelledNotice, setCancelledNotice] = useState(false);
  // Whether the result on screen has a ?scan= address of its own. A result the
  // server could not save has none, and the URL-sync effect below takes a
  // finished result with no ?scan= to mean "the person navigated away" and
  // clears it: the only copy of a scan they waited for, gone without a word.
  const resultHasUrlRef = useRef(false);
  const [notSaved, setNotSaved] = useState(false);
  // "Scan this site again" on a scan that signed in lands on the form with the
  // site filled in, because the login is never kept to repeat it with.
  const [scanAgainNeedsLogin, setScanAgainNeedsLogin] = useState(false);
  const [crawlInfo, setCrawlInfo] = useState<CrawlInfo | null>(null);
  const [crawlDiscoveryUrls, setCrawlDiscoveryUrls] = useState<string[]>([]);
  const [crawlDiscovering, setCrawlDiscovering] = useState(false);
  const [showCrawlSelector, setShowCrawlSelector] = useState(false);
  const [pendingCrawlUrl, setPendingCrawlUrl] = useState("");
  const [pendingIsPublic, setPendingIsPublic] = useState<boolean | undefined>(
    undefined,
  );
  // Carried across the crawl-URL-selector step so a "deep" scan that opted
  // into a screenshot still requests one once the user confirms which pages
  // to scan (handleCrawlConfirm runs runScan after the selector closes).
  const [pendingScreenshot, setPendingScreenshot] = useState(false);
  const [pendingPortScan, setPendingPortScan] = useState(false);
  const [pendingTargetType, setPendingTargetType] =
    useState<ScanFormPayload["targetType"]>(undefined);
  // Same carry-across, for the check families and active probes the user
  // picked. This was missing entirely, so handleCrawlConfirm passed undefined
  // as the categoryFilter and every deep scan silently ran the full set:
  // unticking a family or ticking an active probe had no effect at all, with
  // nothing to say the configuration had been dropped. POST
  // /api/v4/scan/crawl accepts `scanners` and the extension already sends it.
  const [pendingScanners, setPendingScanners] = useState<string[] | undefined>(
    undefined,
  );
  // Same carry-across, for the login supplied with a "deep" scan. Without it
  // handleCrawlConfirm passed undefined as the auth argument and the confirmed
  // crawl ran signed out, which is the second half of the bug fixed in
  // handleScan below (AUDIT-011#drift-21). Login material lives in this state
  // only for the seconds between submitting the form and confirming the page
  // picker, and is cleared the moment either path finishes or is cancelled.
  const [pendingAuth, setPendingAuth] = useState<InlineAuthValue | undefined>(
    undefined,
  );
  const [bulkStatus, setBulkStatus] = useState<"idle" | "scanning" | "done">(
    "idle",
  );
  const [bulkProgress, setBulkProgress] = useState<
    { current: number; total: number } | undefined
  >(undefined);
  /** Why a whole batch was refused, when it was. */
  const [bulkError, setBulkError] = useState<string | null>(null);
  const {
    items: bulkItems,
    start: startBulk,
    clear: clearBulk,
  } = useBulkProgress({
    pollIntervalMs: scanStatusPollIntervalMs,
    maxWaitMs: maxWaitMs(scanTimeoutSeconds),
    onAllDone: (items) => {
      const ran = items.filter((item) => item.state !== "refused");
      if (ran.length === 0) return;
      toast({
        variant: ran.some((item) => item.state === "done") ? "success" : "info",
        title: t("bulkAllDone", { count: ran.length }),
        description: t("bulkToastBody"),
      });
    },
  });
  const aiAvailableRef = useRef(false);
  const [showAiModal, setShowAiModal] = useState(false);
  // Separate from showAiModal on purpose. Completion used to open the modal
  // itself, a fixed inset-0 backdrop-blur overlay over results that had just
  // finished rendering, so the payoff of the scan was a blur the user had to
  // dismiss before they could read anything. Completion now only offers the
  // run, inline and above the results, and the modal opens when they ask.
  const [aiDeepLoading, setAiDeepLoading] = useState(false);
  const [aiSummary, setAiSummary] = useState<AiSummary | undefined>(undefined);
  const [aiError, setAiError] = useState<string | null>(null);

  useEffect(() => {
    if (!me?.userId) return;
    fetchAiInfo(me.userId)
      .then((info) => {
        aiAvailableRef.current = isAiAvailable(info);
      })
      .catch(() => {});
  }, [me?.userId]);

  const updateUrlWithScan = useCallback((id: string | number | null) => {
    if (typeof window === "undefined") return;
    if (id) {
      // Land on a clean, shareable ?scan=<id> result URL. The scan-option
      // params the form wrote while configuring the scan (mode, screenshot,
      // port_scan, active_probes) are cleared in the same history entry, so a
      // finished result reads as its own result link instead of the long
      // ?mode=...&screenshot=1&port_scan=1&active_probes=... URL it was
      // launched from -- which never looked like it had navigated to a result.
      //
      // replace, not push: finishing a scan is not a navigation the user
      // made, and pushing here put a second entry on the stack for one
      // action. Back then landed on the pre-completion URL, whose missing
      // ?scan= told the sync effect below to throw the results away, and
      // Forward returned to an id the effect bounced to History with a full
      // document load. Replacing keeps the shareable result URL without
      // making the back button destroy the result it is pointing at.
      setQueryParams(
        {
          scan: String(id),
          mode: null,
          screenshot: null,
          port_scan: null,
          active_probes: null,
        },
        { replace: true },
      );
    } else {
      removeQueryParam("scan", { replace: true });
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const syncFromUrl = () => {
      const params = new URLSearchParams(window.location.search);
      const scan = params.get("scan");
      if (!scan) {
        if (status === "done" && resultHasUrlRef.current) {
          setStatus("idle");
          setResult(null);
          setScanId(null);
          setError(null);
          setErrorDetails(null);
          setSelectedIssue(null);
          setScanNotes("");
          setCrawlInfo(null);
        }
        return;
      }
      // A URL/host-looking value is a scan target, handled by the effect
      // below; leave it alone here. Anything else is a saved scan's id
      // (opaque public_id or legacy numeric), so bounce to the History tab,
      // which resolves either shape.
      if (scanParamIsTarget(scan)) return;
      if (status === "idle") {
        // router.replace, not window.location.href: a full document reload
        // for what is a move between two routes of the same app, and it
        // pushed the dashboard URL it was leaving onto the stack, so Back
        // bounced straight here again.
        router.replace(`${ROUTES.HISTORY}?scan=${encodeURIComponent(scan)}`);
      }
    };

    syncFromUrl();
    // Clicking the Scanner nav link while viewing a finished scan clears ?scan=
    // via a soft navigation that fires neither popstate nor a remount, so the
    // results would otherwise stay on screen. Re-read on any location change.
    window.addEventListener(LOCATION_CHANGE_EVENT, syncFromUrl);
    window.addEventListener("popstate", syncFromUrl);
    return () => {
      window.removeEventListener(LOCATION_CHANGE_EVENT, syncFromUrl);
      window.removeEventListener("popstate", syncFromUrl);
    };
  }, [status, router]);

  const handleFindingsUpdated = useCallback((findings: Vulnerability[]) => {
    setResult((prev) => (prev ? { ...prev, findings } : prev));
  }, []);

  // Mirrors app/history/page.tsx's handleVerdictChanged: the server already
  // recalculates dangerScore/summary excluding false_positive-marked
  // findings (lib/scanner/recompute-scan-score.ts), this just refetches so
  // the currently-open live scan view picks it up instead of showing a
  // stale score until the scan is reopened from history.
  const handleVerdictChanged = useCallback(async () => {
    if (!scanId) return;
    try {
      const res = await fetch(API.HISTORY_ITEM(scanId));
      if (!res.ok) return;
      const mapped = scanResultFromV4((await res.json()) as V4Scan);
      setResult((prev) =>
        prev
          ? {
              ...prev,
              dangerScore: mapped.dangerScore,
              summary: mapped.summary,
            }
          : prev,
      );
    } catch {
      // Best-effort: the score is correct server-side either way and will
      // show up next time this scan is reopened.
    }
  }, [scanId]);

  // A target type change regrades the scan and moves findings in and out of
  // the not-applicable list server-side, so the whole result is read again.
  const handleTargetTypeChanged = useCallback(async () => {
    if (!scanId) return;
    try {
      const res = await fetch(API.HISTORY_ITEM(scanId));
      if (!res.ok) return;
      const mapped = scanResultFromV4((await res.json()) as V4Scan);
      setResult((prev) =>
        prev
          ? { ...prev, ...mapped, notApplicable: mapped.notApplicable }
          : prev,
      );
    } catch {
      // Best-effort, like handleVerdictChanged: reopening the scan shows it.
    }
  }, [scanId]);

  // Returns null on success, the message to show on failure. The catch used
  // to swallow the failure outright, so the notes editor closed and the text
  // was gone with nothing said about it.
  async function handleSaveNotes(notes: string): Promise<string | null> {
    if (!scanId) return t("notSavedYet");
    try {
      const res = await fetch(API.HISTORY_ITEM(scanId), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes }),
      });
      if (res.ok) {
        setScanNotes(notes);
        return null;
      }
      const data = readErrorEnvelope(await res.json().catch(() => null));
      return apiErrorText(data, t("notesSaveFailed"));
    } catch {
      return t("notesNetwork");
    }
  }

  // Return null on success, the message to show on failure. Same silent-write
  // problem the history page had: no !res.ok branch and no catch at all.
  const handleAddTag = async (
    taggedScanId: string | number,
    tag: string,
  ): Promise<string | null> => {
    if (!tag.trim()) return null;
    try {
      const res = await fetch(API.SCAN_TAGS, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scanId: taggedScanId, tag: tag.trim() }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        return apiErrorText(data, t("tagAddFailed"));
      }
      const data = await res.json();
      setScanTags(data.tags);
      return null;
    } catch {
      return t("tagAddNetwork");
    }
  };

  const handleRemoveTag = async (
    taggedScanId: string | number,
    tag: string,
  ): Promise<string | null> => {
    try {
      const res = await fetch(API.SCAN_TAGS, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scanId: taggedScanId,
          tag,
          action: "remove",
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        return apiErrorText(data, t("tagRemoveFailed"));
      }
      const data = await res.json();
      setScanTags(data.tags);
      return null;
    } catch {
      return t("tagRemoveNetwork");
    }
  };

  const handleScan = useCallback(async (payload: ScanFormPayload) => {
    // Kept so the failure screen's "Try again" can re-run the same scan
    // rather than dumping the user back on an empty form to retype the URL
    // and re-pick every option (see handleRetryScan below).
    lastScanPayloadRef.current = payload;
    const {
      url,
      mode,
      scanners,
      auth,
      isPublic,
      captureScreenshot,
      portScan,
      targetType,
    } = payload;
    setPendingIsPublic(isPublic);
    setPendingScreenshot(!!captureScreenshot);
    setPendingPortScan(!!portScan);
    setPendingTargetType(targetType);
    setScanningMode(mode);
    // "Deep" always crawls, with or without a login. This used to read
    // `mode === "deep" && !auth`, which sent every auth-carrying request to
    // the single-page endpoint: asking for a crawl AND supplying credentials
    // silently produced a one-page scan, with nothing on screen to say the
    // crawl had been dropped. POST /api/v4/scan/crawl takes the same `auth`
    // block as the single-page route (it establishes the session once and
    // threads it through every page fetch), so the login is carried through
    // discovery and into the crawl instead. AUDIT-011#drift-21.
    if (mode === "deep") {
      setPendingCrawlUrl(url);
      setPendingScanners(scanners);
      setPendingAuth(auth);
      setShowCrawlSelector(true);
      setCrawlDiscovering(true);
      setCrawlDiscoveryUrls([url]);

      try {
        const res = await fetch(API.SCAN_CRAWL_DISCOVER, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          // Discovery signs in too when a login was supplied, otherwise the
          // picker would only ever list the pages a signed-out visitor can
          // reach and an "authenticated crawl" would cover the marketing site.
          body: JSON.stringify({
            url: discoverUrl(url),
            ...(auth ? { auth } : {}),
          }),
        });
        const data = await res.json();
        if (res.ok && data.urls) {
          setCrawlDiscoveryUrls(data.urls);
        }
      } catch {
        /* keep the entry URL at minimum */
      }
      setCrawlDiscovering(false);
      return;
    }

    runScanRef.current?.(
      url,
      undefined,
      mode,
      scanners,
      auth,
      isPublic,
      captureScreenshot,
      portScan,
      targetType,
    );
  }, []);

  /**
   * Follow a running scan to its end: poll it, report a failure, and hand back
   * the finished result, or null when there is nothing to show (it failed,
   * was cancelled, or the tracking was aborted). Split out of runScan so a
   * scan picked back up after a reload goes through the same path.
   */
  const followScan = useCallback(
    async (
      jobId: string,
      url: string,
      isCrawl: boolean,
      mode: ScanMode,
    ): Promise<V4Scan | null> => {
      setRunningScanId(jobId);
      rememberRunningScan({ scanId: jobId, url, mode, isCrawl });
      pollAbortRef.current?.abort();
      const pollAbort = new AbortController();
      pollAbortRef.current = pollAbort;
      let statusData: V4ScanStatus;
      try {
        statusData = await pollScanStatus(
          jobId,
          // The server's own budget plus a minute, read live: an admin can
          // raise either, and a fixed wait made the dashboard call a scan that
          // was still inside its budget failed.
          maxWaitMs(isCrawl ? crawlScanTimeoutSeconds : scanTimeoutSeconds),
          setScanProgress,
          scanStatusPollIntervalMs,
          pollAbort.signal,
        );
      } catch (pollError) {
        // A user-initiated cancel already reset the UI to idle
        // (handleCancelScan) -- don't clobber that with a "scan
        // failed" screen just because this in-flight poll's own
        // request lost the race and errored out afterward.
        if (cancelledRef.current) {
          cancelledRef.current = false;
          rememberRunningScan(null);
          return null;
        }
        // Aborted for any other reason (unmount, a newer run taking
        // over): nothing left on screen to report to.
        if (pollError instanceof PollAbortedError) return null;
        // This page stopped watching, which says nothing about the scan: it is
        // a background job and carries on. Say that, not "failed".
        if (pollError instanceof PollGaveUpError) {
          setError(
            pollError.reason === "timeout"
              ? t("pollTimeout")
              : t("pollConnection"),
          );
          setErrorForcedKind("still_running");
          setErrorUrl(url);
          setStatus("failed");
          return null;
        }
        setError(
          pollError instanceof Error ? pollError.message : t("pollLost"),
        );
        setErrorUrl(url);
        setStatus("failed");
        return null;
      } finally {
        setRunningScanId(null);
      }
      rememberRunningScan(null);
      if (cancelledRef.current) {
        // Same reasoning as above: the cancel already reset the UI,
        // this resolved poll is just the DELETE's own "status: failed,
        // failureKind: cancelled" answer arriving after the fact.
        cancelledRef.current = false;
        return null;
      }
      if (statusData.status === "failed" || !statusData.result) {
        setError(statusData.errorMessage || t("scanFailedFallback"));
        // The status route says why it failed, which beats guessing from its
        // sentence; undefined (a kind this build does not know) falls back to
        // the guess.
        setErrorForcedKind(errorKindForFailure(statusData.failureKind));
        setErrorUrl(url);
        setStatus("failed");
        return null;
      }
      return statusData.result;
    },
    [scanStatusPollIntervalMs, scanTimeoutSeconds, crawlScanTimeoutSeconds, t],
  );

  /** Put a finished scan on screen. Shared by runScan and the reload path. */
  const showScanResult = useCallback(
    (finalData: V4Scan | V4AuthenticatedScan) => {
      // A crawl shows its own merged findings, the way History does. This used
      // to show the first page's, so the DNS, TLS, email and reputation
      // findings, which belong to the host and to no page, were on screen
      // nowhere.
      const effectiveFindings: Vulnerability[] = finalData.findings || [];
      setResult({
        ...scanResultFromV4(finalData),
        findings: effectiveFindings,
      });
      // A crawl that read no page still has a "not read" list to show.
      if (
        finalData.crawl &&
        (finalData.crawl.pages?.length > 0 || hasUnreadPages(finalData.crawl))
      )
        setCrawlInfo(crawlInfoFromV4(finalData.crawl));
      setAuthReport(finalData.authReport ?? null);
      // The authenticated route answers id: null for a result it could not
      // save, which is also the only result with no address of its own.
      const savedId = finalData.id;
      setScanId(savedId);
      // Populated for a regular scan/crawl (its result comes from
      // GET /api/v4/scan/status/{id}, which includes tags once auto-
      // tagging has run). The ephemeral authenticated-scan path (runScan
      // passes its POST response straight here) has no tags yet -- that route
      // saves them fire-and-forget after already responding, so they
      // only show up once the user revisits this scan from History.
      setScanTags(Array.isArray(finalData.tags) ? finalData.tags : []);
      setScanNotes(DEFAULT_SCAN_NOTE);
      setCompletedFindings(effectiveFindings.length);
      resultHasUrlRef.current = !!savedId;
      // Nothing to link to means nothing was saved: the authenticated route
      // answers persisted: false when its write failed, and the result on
      // screen is all there is.
      setNotSaved(!savedId);
      setStatus("done");

      if (savedId) updateUrlWithScan(savedId);

      if (aiAvailableRef.current && savedId) {
        // Opens on completion rather than offering an inline banner: the
        // owner wants this as a modal. AUDIT-014#scan-08 argued the other
        // way, that a modal at the end of a scan interrupts the read, and
        // was overruled.
        setShowAiModal(true);
      }
    },
    [updateUrlWithScan],
  );

  // A running scan picked back up after this tab reloads. The scan is a
  // background job and never depended on the page staying open, but nothing
  // on screen followed it again: a reload mid-scan, or a dropped connection
  // the visitor answered with one, left the dashboard empty and the result
  // turned up in History later. Skipped when the URL already names a scan,
  // which the effects above own.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("scan")) return;
    const remembered = readRememberedScan();
    if (!remembered) return;
    void (async () => {
      let data: V4ScanStatus;
      try {
        const res = await fetch(API.SCAN_STATUS(remembered.scanId));
        if (!res.ok) {
          rememberRunningScan(null);
          return;
        }
        data = await res.json();
      } catch {
        return;
      }
      if (data.status === "completed" && data.result) {
        rememberRunningScan(null);
        showScanResult(data.result);
        return;
      }
      if (data.status !== "pending" && data.status !== "running") {
        rememberRunningScan(null);
        return;
      }
      setStatus("scanning");
      setScanningUrl(remembered.url);
      setScanningMode(remembered.mode);
      setScanProgress(null);
      const finalData = await followScan(
        remembered.scanId,
        remembered.url,
        remembered.isCrawl,
        remembered.mode,
      );
      if (finalData) showScanResult(finalData);
    })();
    // Once, on mount: this is about the page load, not later renders.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const runScan = useCallback(
    async (
      url: string,
      crawlUrls?: string[],
      mode: ScanMode = "quick",
      categoryFilter?: string[],
      auth?: InlineAuthValue,
      isPublic?: boolean,
      captureScreenshot?: boolean,
      portScan?: boolean,
      targetType?: ScanFormPayload["targetType"],
    ) => {
      setStatus("scanning");
      setResult(null);
      setScanId(null);
      setError(null);
      setErrorDetails(null);
      setErrorStatus(null);
      setErrorCode(null);
      setErrorRefusal(null);
      setErrorUrl(null);
      setErrorForcedKind(undefined);
      setAuthReport(null);
      setScanningUrl(url);
      setScanningMode(mode);
      setScanningCategories(
        categoryFilter && categoryFilter.length > 0
          ? categoryFilter
          : undefined,
      );
      setScanProgress(null);
      setSelectedIssue(null);
      setScanNotes("");
      setCompletedFindings(null);
      setCancelledNotice(false);
      setNotSaved(false);
      setScanAgainNeedsLogin(false);
      setCrawlInfo(null);
      setShowAiModal(false);
      setAiSummary(undefined);

      const isCrawl = !!crawlUrls;
      // Endpoint + body live in ./scan-request so the routing decision can be
      // tested without mounting this page. A crawl always goes to the crawl
      // endpoint, with or without a login: this used to send ANY auth-carrying
      // request to the single-page route, which silently dropped the crawl
      // URLs and scanned one page. AUDIT-011#drift-21.
      const { endpoint, payload, isInlineAuthScan } = buildScanRequest({
        url,
        crawlUrls,
        scanners: categoryFilter,
        auth,
        isPublic,
        captureScreenshot,
        portScan,
        targetType,
      });

      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

        const data = await response.json();

        if (!response.ok) {
          // Branched on the code the envelope names, never on its sentence.
          const refusal = readCreateRefusal(
            response.status,
            data,
            t("unexpectedError"),
          );
          if (refusal.kind === "daily_limit") {
            setStatus("idle");
            setShowLimitModal(true);
            return;
          }
          // Authenticated scan: a 422 with the login report means login
          // itself failed before any check ran. Nothing partial to show, so
          // this gets its own blocking state instead of the generic
          // scan-failed one.
          if (refusal.kind === "auth_failed") {
            setError(refusal.reason);
            setErrorForcedKind("auth_failed");
            setErrorUrl(url);
            setStatus("failed");
            return;
          }
          setError(refusal.message);
          setErrorDetails(refusal.reason);
          setErrorStatus(refusal.status);
          setErrorCode(refusal.code);
          setErrorRefusal({
            reasonCode: refusal.reasonCode,
            rule: refusal.rule,
          });
          setErrorUrl(url);
          setStatus("failed");
          return;
        }

        // POST /api/v4/scan and /api/v4/scan/crawl run as background jobs
        // (see those route files): the answer is a 202 with
        // { id, status: "pending", quota }, not the final result, so it has
        // to be polled from /api/v4/scan/status/{id}. That includes an
        // AUTHENTICATED crawl. Only the single-page ephemeral endpoint
        // (isInlineAuthScan) replies synchronously with the finished scan.
        let finalData: V4Scan | V4AuthenticatedScan = data;
        if (!isInlineAuthScan) {
          const jobId = createdScanId(data);
          if (!jobId) {
            setError(t("noJobReturned"));
            setErrorStatus(response.status);
            setErrorUrl(url);
            setStatus("failed");
            return;
          }
          const followed = await followScan(jobId, url, isCrawl, mode);
          if (!followed) return;
          finalData = followed;
        }

        showScanResult(finalData);
      } catch {
        setError(t("connectFailed"));
        // The words used to be what classified this as a network failure; they
        // are translated now, so the kind is stated.
        setErrorForcedKind("network");
        setErrorStatus(null);
        setErrorCode(null);
        setErrorUrl(url);
        setStatus("failed");
      }
    },
    [followScan, showScanResult, t],
  );

  // Keep ref in sync with latest runScan so handleScan (defined earlier)
  // can call it without re-running on every callback recreation.
  useEffect(() => {
    runScanRef.current = runScan;
  }, [runScan]);

  function handleCrawlConfirm(selectedUrls: string[]) {
    setShowCrawlSelector(false);
    setCrawlDiscoveryUrls([]);
    runScan(
      pendingCrawlUrl,
      selectedUrls,
      "deep",
      pendingScanners,
      // Was hardcoded undefined, so a crawl confirmed from the picker always
      // ran signed out even once handleScan started carrying the login here.
      pendingAuth,
      pendingIsPublic,
      pendingScreenshot,
      pendingPortScan,
      pendingTargetType,
    );
    // runScan already has the value by argument, so the state copy is dropped
    // immediately: login material never outlives the request it was typed for.
    setPendingAuth(undefined);
  }

  function handleCrawlCancel() {
    setShowCrawlSelector(false);
    setCrawlDiscoveryUrls([]);
    setPendingCrawlUrl("");
    setPendingScanners(undefined);
    setPendingAuth(undefined);
    setCrawlDiscovering(false);
  }

  const handleBulkScan = useCallback(
    async (urls: string[], isPublic?: boolean) => {
      setBulkStatus("scanning");
      setBulkError(null);
      clearBulk();
      // One request for the whole batch, so there is no per-URL network step
      // to count -- the endpoint admits or defers every URL atomically (see
      // the comment below on why this replaced a per-URL loop). `total` is
      // known the moment the caller hands over the list; `current` stays 0
      // until the batch call resolves, which is still real information (the
      // bar and "Queuing 0 of N" now show instead of never appearing at all)
      // rather than a fabricated per-URL tick this request can't produce.
      setBulkProgress({ current: 0, total: urls.length });

      // POST /api/v4/scan/bulk, not a loop of POST /api/v4/scan. The batch
      // endpoint was fully built (quota slicing, per-URL SSRF and access-rule
      // gates, one locked batch reservation, detached execution) and had no
      // caller: the dashboard paid N round trips for what the server does in
      // one, tripped its own burst limiter doing it, and ran a second,
      // separately-audited quota and privacy path. It also meant
      // FEATURE_BULK_SCANS gated only the unused endpoint, so turning the
      // feature off left this tab fully working. ref: AUDIT-011#drift-06
      //
      // The batch is admitted as a unit (lib/rate-limiting/concurrent-scans.ts,
      // reserveConcurrentScanBatch), so concurrency refuses the whole request
      // rather than individual URLs, and only when the account is already at
      // capacity. That is a "not yet", so wait for the running scan to drain
      // and resend, the same way the old per-URL loop did.
      const deadline = Date.now() + BULK_CONCURRENCY_MAX_WAIT_MS;

      try {
        while (true) {
          const res = await fetch(API.SCAN_BULK, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              urls,
              ...(typeof isPublic === "boolean" ? { isPublic } : {}),
            }),
          });
          const data = (await res.json().catch(() => null)) as
            (Partial<V4BulkResult> & Partial<V4ApiError>) | null;

          if (
            res.status === 429 &&
            data?.code === "CONCURRENT_SCAN_LIMIT" &&
            Date.now() < deadline
          ) {
            await new Promise((resolve) =>
              setTimeout(resolve, BULK_CONCURRENCY_RETRY_MS),
            );
            continue;
          }

          if (!res.ok) {
            // Only the daily cap has an upgrade path to offer. The envelope
            // names it, so the client never tells two 429s apart by their
            // message text.
            if (data?.code === "DAILY_LIMIT") setShowLimitModal(true);
            setBulkError(apiErrorText(data, t("bulkRefusedFallback")));
            return;
          }

          if (Number(data?.skipped ?? 0) > 0) setShowLimitModal(true);
          // The batch call just resolved, so every URL is queued or refused
          // by now even though none of them arrived one at a time.
          setBulkProgress({ current: urls.length, total: urls.length });
          startBulk(data?.results ?? []);
          return;
        }
      } catch {
        setBulkError(t("bulkNetworkFailed"));
      } finally {
        setBulkProgress(undefined);
        setBulkStatus("done");
      }
    },
    [t, apiErrorText, startBulk, clearBulk],
  );

  useEffect(() => {
    // Only a target someone armed on purpose starts a scan. Any other
    // URL-looking ?scan= -- a link from another site, a pasted address --
    // lands on a form with the target filled in and waits to be told to go
    // (see scan-param.ts). Any state but a scan already running qualifies:
    // "Scan this site again" pushes a target onto a dashboard showing a
    // finished (or failed) result, and an idle-only check ignored it.
    const start = scanParamToStart(
      searchParams.get("scan"),
      status === "scanning",
      consumeScanAgain,
    );
    if (start?.grant.authenticated) {
      // The scan being repeated signed in, and the login is not kept anywhere:
      // an anonymous run would look like the same scan and find less. Leave the
      // form filled in, say why, and let the person enter the login again.
      // oxlint-disable-next-line react/set-state-in-effect -- reacts once to a one-time grant read from sessionStorage
      setScanAgainNeedsLogin(true);
    } else if (start) {
      // The options travel with the grant, so a scan the person kept private
      // is not repeated as a public one.
      // oxlint-disable-next-line react/set-state-in-effect -- triggers an async scan; setState only fires after its own awaited network calls resolve, not synchronously here
      handleScan(scanAgainPayload(start.url, start.grant));
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Best-effort: fires the server-side cancel (DELETE, see
  // app/api/v4/scan/status/[id]/route.ts) and returns to idle immediately
  // rather than waiting for the in-flight pollScanStatus loop to notice.
  // A failure here is fine to ignore -- the scan keeps running server-side
  // either way, and the user is already back at the form to start a new
  // one; nothing about cancelling a job the UI no longer displays needs a
  // blocking error state.
  // Cancelling throws away a scan that is part-way through and cannot be
  // resumed: the pages already fetched are discarded and the next run starts
  // from nothing. Worth a question, since the button sits next to a progress
  // bar people watch.
  function confirmCancelScan() {
    // "Cancel" is the word for the scan everywhere else (the button, the
    // announcement, the server's own status), and the dialog's dismiss button
    // is the one that must not say it: "Cancel" next to "Stop the scan" was a
    // mis-click waiting to happen.
    confirm({
      title: tScan("cancelTitle"),
      description: tScan("cancelBody"),
      confirmLabel: tScan("cancelScan"),
      cancelLabel: tScan("keepScanning"),
      danger: true,
      onConfirm: handleCancelScan,
    });
  }

  function handleCancelScan() {
    if (!runningScanId) return;
    cancelledRef.current = true;
    pollAbortRef.current?.abort();
    fetch(API.SCAN_STATUS(runningScanId), { method: "DELETE" }).catch(() => {});
    setRunningScanId(null);
    setCancelledNotice(true);
    setStatus("idle");
  }

  // Every non-success path here used to collapse to setShowAiModal(false),
  // which is pixel-identical to clicking "Skip, show the raw findings". So
  // "ran and found nothing", "you are out of AI credits" and "the provider is
  // down" were indistinguishable, and the quota message (the product's own
  // upgrade path) was thrown away. The modal now stays open and says which
  // one happened.
  async function handleDeepScan() {
    if (!scanId) return;
    setAiDeepLoading(true);
    setAiError(null);
    try {
      const res = await fetch(API.SCAN_VERIFY, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scanId }),
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.findings)) {
          const enriched = data.findings as Vulnerability[];
          setResult((prev) => (prev ? { ...prev, findings: enriched } : prev));
          setAiSummary({
            confirmed: enriched.filter((f) => f.aiVerdict === "confirmed")
              .length,
            possibleFp: enriched.filter((f) => f.aiVerdict === "possible_fp")
              .length,
            uncertain: enriched.filter((f) => f.aiVerdict === "uncertain")
              .length,
            skipped: enriched.filter((f) => !f.aiVerdict).length,
          });
        } else {
          setAiError(t("aiNothingToApply"));
        }
      } else {
        const data = readErrorEnvelope(await res.json().catch(() => null));
        const message = apiErrorText(data, t("aiRefused"));
        // An AI allowance 429 used to open the scan-limit modal, which has
        // nothing to do with AI: a paying customer was told they had used
        // their free scans and offered a cheaper plan, and the sentence the
        // server wrote about their allowance was thrown away. The message the
        // route sent is the right text, so it is shown as it is.
        setAiError(message);
      }
    } catch {
      setAiError(t("aiNetworkFailed"));
    } finally {
      setAiDeepLoading(false);
    }
  }

  function handleViewNow() {
    setShowAiModal(false);
    setAiSummary(undefined);
    setAiError(null);
  }

  function handleReset() {
    setStatus("idle");
    setCancelledNotice(false);
    setNotSaved(false);
    setScanAgainNeedsLogin(false);
    resultHasUrlRef.current = false;
    setCompletedFindings(null);
    setResult(null);
    setScanId(null);
    setScanTags([]);
    setError(null);
    setErrorDetails(null);
    setErrorForcedKind(undefined);
    setAuthReport(null);
    setScanProgress(null);
    setSelectedIssue(null);
    setScanNotes("");
    setCrawlInfo(null);
    setShowCrawlSelector(false);
    setCrawlDiscoveryUrls([]);
    setPendingCrawlUrl("");
    setPendingScanners(undefined);
    setCrawlDiscovering(false);
    setShowAiModal(false);
    setAiSummary(undefined);
    setAiError(null);
    updateUrlWithScan(null);
  }

  /**
   * The failure screen's primary action. It used to be handleReset, so a
   * button labelled "Try again" cleared the form and tried nothing: the user
   * had to retype the URL and re-pick the mode, the check families, the
   * screenshot and port-scan options to retry a scan that had failed on a
   * timeout. Runs the same payload again, and only falls back to the reset
   * when there is genuinely nothing to repeat (a scan started from a ?scan=
   * URL on first load, before any form submission).
   */
  function handleRetryScan() {
    const payload = lastScanPayloadRef.current;
    if (!payload) {
      handleReset();
      return;
    }
    handleReset();
    handleScan(payload);
  }

  // What a screen reader is told when the view changes under it. The region
  // is mounted here, outside every status branch, so it exists before its text
  // does: a live region inserted together with its first sentence is not
  // reliably announced, and the scanning card's own status region goes away
  // with the card. See scan-announcement.ts.
  const failure =
    status === "failed" && error
      ? describeFailure(
          error,
          errorStatus ?? undefined,
          errorCode ?? undefined,
          errorForcedKind,
        )
      : null;
  const isIdle = status === "idle";
  const isScanning = status === "scanning";
  const isFailed = status === "failed";
  const isDone = status === "done";
  useViewScroll(isIdle ? "" : status);

  // The logo and the Scanner link bring back the form. A result with its own
  // ?scan= is left to syncFromUrl, so Back still reaches it, and a scan that is
  // running stays on screen.
  useDashboardLink(() => {
    if (!isFailed && !(isDone && !resultHasUrlRef.current)) return;
    // First, because the form seeds its options from the URL as it mounts and
    // would come back with the ones that were just refused.
    clearQueryParams({ replace: true });
    handleReset();
  });
  const announcement = currentAnnouncement({
    status,
    findings: completedFindings,
    failure: failure
      ? { kind: failure.kind, title: tScan(failure.titleKey) }
      : null,
    cancelled: cancelledNotice,
  });
  const announced = announcement ? announcementMessage(announcement) : null;

  // The product tour is no longer mounted here. It spans six routes, so it
  // lives in the root layout (components/shared/tour/tour-mount.tsx) and
  // survives every navigation it asks the reader to make.
  return (
    <>
      <p
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {announced ? t(announced.key, announced.values) : ""}
      </p>

      {/* Idle: the scan console, then whatever this account has already found */}
      {isIdle && (
        <>
          <ScanHero />
          <PlanChangeNotice className="mb-4" />
          {scanAgainNeedsLogin && (
            <InlineAlert
              tone="info"
              className="mb-4"
              onDismiss={() => setScanAgainNeedsLogin(false)}
            >
              {t("scanAgainNeedsLogin")}
            </InlineAlert>
          )}
          <ScanForm
            onScan={handleScan}
            initialUrl={scanParamPrefill(searchParams.get("scan"))}
            status={status}
            onBulkScan={handleBulkScan}
            bulkStatus={bulkStatus}
            bulkProgress={bulkProgress}
            defaultPrivate={me?.scansPrivateByDefault}
          />
          <DashboardBulkResult
            error={bulkError}
            items={bulkItems}
            onDismiss={() => {
              setBulkError(null);
              clearBulk();
              setBulkStatus("idle");
            }}
          />
          <Dashboard />
        </>
      )}

      {/* In progress */}
      {isScanning && (
        <ScanningIndicator
          url={scanningUrl ?? undefined}
          mode={scanningMode}
          categories={scanningCategories}
          currentCategory={scanProgress?.currentCategory ?? null}
          categoriesCompleted={scanProgress?.categoriesCompleted ?? 0}
          categoriesTotal={scanProgress?.categoriesTotal ?? 0}
          partialFindings={scanProgress?.partialFindings}
          onCancel={runningScanId ? confirmCancelScan : undefined}
        >
          {scanProgress?.crawl?.firstResult && (
            <CrawlLiveResult
              progress={scanProgress.crawl}
              selectedIssue={selectedIssue}
              onSelectIssue={setSelectedIssue}
            />
          )}
        </ScanningIndicator>
      )}

      {/* Failed */}
      {isFailed && error && (
        <DashboardErrorState
          error={error}
          details={errorDetails || undefined}
          url={errorUrl ?? undefined}
          status={errorStatus ?? undefined}
          code={errorCode ?? undefined}
          reasonCode={errorRefusal?.reasonCode ?? undefined}
          rule={errorRefusal?.rule ?? undefined}
          forcedKind={errorForcedKind}
          onRetry={handleRetryScan}
          onBack={handleReset}
        />
      )}

      {/* Complete */}
      {isDone && result && notSaved && (
        <InlineAlert tone="warning" className="mb-4">
          {t("resultNotSaved")}
        </InlineAlert>
      )}
      {isDone && result && (
        <DashboardResults
          result={result}
          selectedIssue={selectedIssue}
          onSelectIssue={setSelectedIssue}
          scanId={scanId}
          scanNotes={scanNotes}
          scanTags={scanTags}
          onAddTag={handleAddTag}
          onRemoveTag={handleRemoveTag}
          crawlInfo={crawlInfo}
          authReport={authReport}
          initialIsPublic={pendingIsPublic}
          onReset={handleReset}
          onScanSubdomain={(subUrl) =>
            handleScan({ url: subUrl, mode: "quick" })
          }
          onSaveNotes={handleSaveNotes}
          onFindingsUpdated={handleFindingsUpdated}
          onVerdictChanged={handleVerdictChanged}
          onTargetTypeChanged={handleTargetTypeChanged}
        />
      )}

      {/* Overlays. They are fixed-position, so sitting inside main rather than
          beside it changes nothing about where they land, and it keeps the
          page a single tree under the shell. */}
      {showCrawlSelector && (
        <CrawlUrlSelector
          urls={crawlDiscoveryUrls}
          isLoading={crawlDiscovering}
          onConfirm={handleCrawlConfirm}
          onCancel={handleCrawlCancel}
        />
      )}

      <PremiumUpgradeModal
        open={showLimitModal}
        onOpenChange={setShowLimitModal}
        feature={PREMIUM_FEATURES.scan_limit}
        currentPlan={me?.plan || "free"}
      />

      {showAiModal && result && (
        <AiChoiceModal
          findings={result.findings}
          loading={aiDeepLoading}
          aiSummary={aiSummary}
          error={aiError}
          onDeepScan={handleDeepScan}
          onViewNow={handleViewNow}
        />
      )}
      {confirmDialog}
    </>
  );
}
