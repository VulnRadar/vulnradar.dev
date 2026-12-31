"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import dynamic from "next/dynamic";
import { useViewScroll } from "@/lib/hooks/use-view-scroll";
import { useIsomorphicLayoutEffect } from "@/lib/ui/use-isomorphic-layout-effect";
import { AlertTriangle, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SkeletonBlock } from "@/components/shared/skeleton";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useConfirm } from "@/components/shared/use-confirm";
import { AppPageShell } from "@/components/shared/app-page-shell";
import { useToast } from "@/components/ui/use-toast";
import { ScanResultDetail } from "@/components/scanner/scan-result-detail";
import {
  ScanScamCheck,
  fetchScamCheck,
} from "@/components/scanner/scam-verdict";
import type { ScamCheck } from "@/lib/scanner/scam/verdict";
import {
  PaginationControl,
  usePagination,
} from "@/components/ui/pagination-control";
import { API, BILLING_HISTORY_RETENTION } from "@/lib/config/client-constants";
import { worthFiltering } from "@/components/shared/list-filter-bar";
import {
  getQueryParam,
  getQueryParamInt,
  QUERY_CHANGE_EVENT,
  LOCATION_CHANGE_EVENT,
  setQueryParam,
  setQueryParams,
  useQuerySeededState,
} from "@/lib/ui/url-state";
import { useAuth } from "@/components/providers/auth-provider";
import type { ScanResult, Vulnerability } from "@/lib/scanner/types";
import type { FindingRemediation } from "@/lib/scanner/remediation";
import type { V4Scan } from "@/lib/api/v4/public-types";
import { parseHistoryDetail } from "@/lib/history/detail";
import { isLegacyScanId, resolveScanAccess } from "@/lib/history/scan-access";
import {
  historyItemPath,
  parseScanId,
  type ScanId,
} from "@/lib/history/scan-id";
import { useHistoryList } from "@/lib/history/use-history-list";
import { writePageParam } from "@/lib/history/url-writes";
import { singleHostOfList } from "@/lib/history/single-host";

import {
  type ScanRecord,
  type ScanTag,
  HistoryStats,
  HistoryFilters,
  HistoryScanList,
  HistoryEmptyState,
  HistoryDetailHeader,
  HistoryNotes,
  HistoryTagsCard,
  HistoryViewTabs,
  HistoryDataSkeleton,
  getDomain,
} from "@/components/history";
import {
  DEFAULT_HISTORY_QUERY,
  historyQueryFromParams,
  historyQueryKey,
  historyQueryToParams,
  activeFilterCount,
  filterHistory,
  type HistoryQuery,
} from "@/components/history/history-filter-utils";
import { HistoryDetailSkeleton } from "@/components/history/history-detail-skeleton";
import {
  createScanParamTracker,
  scanScopedParamsReset,
  type ScanParamTracker,
} from "@/components/history/scan-param-sync";
import type { CrawlInfo } from "@/components/scanner/crawl-pages-info";
import { InlineAlert } from "@/components/shared/inline-alert";
import { HistorySelectBar } from "@/components/history/history-select-bar";
import { HistoryBulkTagDialog } from "@/components/history/history-bulk-tag-dialog";
import { useHistorySelection } from "@/components/history/use-history-selection";
import { EmptyState } from "@/components/shared/empty-state";

// Both render only once a scan (or a finding in it) is open, and the default
// view of this page is the list. They were static imports, so IssueDetail
// (1,300+ lines) and SubdomainDiscovery sat in the chunk of everyone who only
// browses their history. components/scanner/dashboard-results.tsx already
// splits IssueDetail the same way.
//
// `loading` is not optional. next/dynamic only gives the chunk its own
// Suspense boundary when it is passed one; without it the chunk suspends the
// nearest ancestor instead, which here is this route's loading.tsx, and opening
// a finding would replay the whole route skeleton over a page that had already
// loaded. IssueDetail takes the detail skeleton's place because it REPLACES the
// scan detail; the subdomain panel is one collapsed row at the end of it.
const IssueDetail = dynamic(
  () =>
    import("@/components/scanner/issue-detail").then((m) => ({
      default: m.IssueDetail,
    })),
  { loading: () => <HistoryDetailSkeleton /> },
);
const DangerScoreTrend = dynamic(
  () =>
    import("@/components/host/danger-score-trend").then((m) => ({
      default: m.DangerScoreTrend,
    })),
  { loading: () => null },
);
const SubdomainDiscovery = dynamic(
  () =>
    import("@/components/scanner/subdomain-discovery").then((m) => ({
      default: m.SubdomainDiscovery,
    })),
  {
    loading: () => <SkeletonBlock height={46} className="w-full rounded-xl" />,
  },
);

/** Why the open scan could not be shown. Words live in history.detail*. */
type DetailError = "notFound" | "loadFailed" | "offline";

export default function HistoryPage() {
  const router = useRouter();
  const { me, isLoading: authLoading } = useAuth();
  const { toast } = useToast();
  const th = useTranslations("history");

  // List state. The rows, their counts and every way they are refreshed live
  // in useHistoryList, below the query they depend on.
  const [loading, setLoading] = useState(true);
  const [clearing, setClearing] = useState(false);
  // Seeded from the URL like ?page=, and written back below, so a reload or a
  // shared link keeps the filters the page number belongs to.
  const seededQueryKey = useRef<string | null>(null);
  const [query, setQuery] = useQuerySeededState<HistoryQuery>(() => {
    const seeded = historyQueryFromParams(getQueryParam);
    seededQueryKey.current = historyQueryKey(seeded);
    return seeded;
  }, DEFAULT_HISTORY_QUERY);
  const updateQuery = useCallback(
    (patch: Partial<HistoryQuery>) =>
      setQuery((prev) => ({ ...prev, ...patch })),
    [setQuery],
  );
  const [allTags, setAllTags] = useState<string[]>([]);
  const [currentPage, setCurrentPage] = useQuerySeededState(
    () => getQueryParamInt("page") ?? 1,
    1,
  );
  const [pageSize, setPageSize] = useState(10);
  const [rescanning, setRescanning] = useState<string | null>(null);
  const { confirm, confirmDialog } = useConfirm();
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);
  // Clearing history is the one action in the product that can cost a user
  // everything they have, and there is no soft-delete behind it yet, so the
  // confirmation asks for the word rather than a second click. Same shape as
  // the account-deletion guard on the profile Privacy tab.
  const [clearConfirmText, setClearConfirmText] = useState("");
  // Detail state. selectedScanId is the opaque public_id used for routing and
  // every per-scan route; it is a legacy numeric id only until the resolver has
  // answered for an old ?scan= link. Typed ScanId so no request path can be
  // built from an unchecked ?scan=.
  //
  // Seeded from useSearchParams, which the server can read: the server HTML of
  // /history?scan=X is then the detail branch and its skeleton, rather than the
  // list skeleton the browser painted until hydration swapped it out.
  const searchParams = useSearchParams();
  const [selectedScanId, setSelectedScanId] = useState<ScanId | null>(() =>
    parseScanId(searchParams?.get("scan")),
  );
  const [scanDetail, setScanDetail] = useState<ScanResult | null>(null);
  // Read beside the scan and shown with it, so nothing moves down afterwards.
  const [scamCheck, setScamCheck] = useState<ScamCheck | null>(null);
  const [detailLoading, setDetailLoading] = useState(
    () => selectedScanId !== null,
  );
  const [detailError, setDetailError] = useState<DetailError | null>(null);
  const [selectedIssue, setSelectedIssue] = useState<Vulnerability | null>(
    null,
  );
  // Whether the caller owns the open scan. v4's Scan names no owner, so this
  // comes from the resolver, which also tells an owner from a team reader.
  const [scanOwned, setScanOwned] = useState(false);
  // Owner or a teammate with a write role: who the re-check route accepts.
  const [scanCanWrite, setScanCanWrite] = useState(false);
  const [scanNotes, setScanNotes] = useState("");
  const [scanIsPublic, setScanIsPublic] = useState(true);
  const [scanDetailTags, setScanDetailTags] = useState<ScanTag[]>([]);
  const [crawlInfo, setCrawlInfo] = useState<CrawlInfo | null>(null);

  // Retention info. The plan is only known once /auth/me lands, and this page
  // is fetched independently of it, so `me?.plan || "free"` renders the FREE
  // retention window as fact for a paying account until the two races settle
  // (and forever if that fetch fails). On a line whose whole subject is how
  // long we keep the reader's data, the free number is the worst one to guess:
  // retentionKnown gates the claim rather than the fallback silently standing
  // in for it.
  const isStaff =
    me?.role && ["admin", "moderator", "support"].includes(me.role);
  const retentionKnown = !authLoading && (isStaff || me?.plan !== undefined);
  // Read off the shared /auth/me that AuthProvider already caches, rather than
  // this page issuing its own second copy of that exact request. Two things
  // were wrong with the copy: it was a duplicate round trip, and it settled
  // independently of the scan detail beside it, so on a /history?scan=X deep
  // link the report rendered first and the owner's controls (rename, delete,
  // re-scan, the remediation buttons) appeared afterwards, on their own.
  const currentUserId = me?.userId ?? null;
  // The detail region is fed by two requests: this scan, and who is asking.
  // isOwner decides which half of that panel exists at all, so revealing the
  // report before the identity is known means drawing it twice. Both are in
  // flight together; only the swap is held. authLoading is false the moment
  // /auth/me settles either way, failure included, so a dead auth endpoint
  // degrades to "not the owner" rather than to a permanent skeleton.
  const detailPending = detailLoading || authLoading;
  const userPlan = (me?.plan ||
    "free") as keyof typeof BILLING_HISTORY_RETENTION;
  const retentionDays = isStaff
    ? -1
    : (BILLING_HISTORY_RETENTION[userPlan] ?? BILLING_HISTORY_RETENTION.free);

  // URL query param sync
  const updateUrlWithScan = useCallback(
    (id: string | null, replace = false) => {
      setQueryParam("scan", id, { replace });
    },
    [],
  );

  // page=1 is the implicit default, so it's left out of the URL entirely
  // rather than ever showing up as ?page=1.
  const handlePageChange = useCallback(
    (page: number) => {
      setCurrentPage(page);
      // A filter change goes back to page 1 on every keystroke pause, and the
      // URL already says so in almost every case.
      writePageParam(page, getQueryParamInt("page"), (value) =>
        setQueryParam("page", value, { replace: true }),
      );
    },
    [setCurrentPage],
  );

  // Guards against a last-response-wins race: rapid ?scan= switches (back/
  // forward, fast row clicks) fire overlapping loads, and an older response
  // landing last would render the wrong scan under the selected id. Each call
  // takes a ticket; only the latest applies its result.
  const scanDetailReqRef = useRef(0);
  // Which scan the URL is on and which one is loaded. handleQueryChange below
  // compares the two instead of reloading on every URL change, so a findings
  // filter or an opened finding cannot blank a loaded report behind the
  // skeleton. It also means a row click (which loads, then pushes ?scan=,
  // which fires two events) issues one request instead of three.
  const scanParamRef = useRef<ScanParamTracker | null>(null);
  scanParamRef.current ??= createScanParamTracker();
  const scanParam = scanParamRef.current;
  const loadScanDetail = useCallback(
    async (requested: ScanId) => {
      const reqId = ++scanDetailReqRef.current;
      const isStale = () => reqId !== scanDetailReqRef.current;
      scanParam.claim(requested);
      setDetailLoading(true);
      setCrawlInfo(null);
      // Clear the previous scan's data up front, otherwise a failed switch from
      // scan A to scan B leaves A's findings in state under B's id.
      setScanDetail(null);
      setDetailError(null);
      try {
        // v4 takes only the public id. An old all-digit ?scan= is turned into
        // one first, and the address bar follows, so a bookmark opens once
        // through the resolver and is a public-id link from then on.
        let id: ScanId = requested;
        let access = isLegacyScanId(requested)
          ? await resolveScanAccess(requested)
          : null;
        if (isStale()) return;
        if (access) {
          if (access.kind !== "ok") {
            setDetailError(
              access.kind === "notFound" ? "notFound" : "loadFailed",
            );
            return;
          }
          id = access.id as ScanId;
          scanParam.adopt(id);
          setSelectedScanId(id);
          updateUrlWithScan(id, true);
        }
        const [res, resolved, scam] = await Promise.all([
          fetch(historyItemPath(id)),
          access ?? resolveScanAccess(id),
          fetchScamCheck(id),
        ]);
        access = resolved;
        if (isStale()) return;
        if (!res.ok) {
          // Keep selectedScanId set. Nulling it here bounced the user straight
          // back to the list with no message at all, leaving ?scan=<id> in the
          // address bar and making the designed error state below unreachable
          // on every failure path: a dead deep link, a deleted scan and a 500
          // all looked like the click had simply been ignored.
          setDetailError(res.status === 404 ? "notFound" : "loadFailed");
          return;
        }
        const detail = parseHistoryDetail((await res.json()) as V4Scan);
        if (isStale()) return;
        setScanDetail(detail.result);
        setScamCheck(scam);
        setCrawlInfo(detail.crawl);
        setScanOwned(access.kind === "ok" && access.owned);
        setScanCanWrite(access.kind === "ok" && access.canWrite);
        setScanNotes(detail.notes);
        setScanIsPublic(detail.isPublic);
        setScanDetailTags(detail.tags);
      } catch {
        if (!isStale()) {
          setDetailError("offline");
        }
      } finally {
        if (!isStale()) setDetailLoading(false);
      }
    },
    [scanParam, updateUrlWithScan],
  );

  // Runs on mount and then on every URL change, including LOCATION_CHANGE_EVENT,
  // which fires for ANY history write the app makes and not only for ?scan=.
  // What a given URL change means for the open scan is decided in
  // components/history/scan-param-sync.ts, where it is testable; see its
  // docblock for what reloading unconditionally here used to cost.
  //
  // ?scan= is whatever the link said, so anything not shaped like an id the API
  // issues counts as no scan. Unchecked, "../keys/5/revoke?" made the load
  // below a same-origin request to another API route with the reader's cookie.
  const handleQueryChange = useCallback(() => {
    const id = parseScanId(getQueryParam("scan"));
    const { load, clearFinding } = scanParam.next(id);

    // Ordered before the ?finding= write below on purpose: that write re-enters
    // this handler synchronously through the location bridge, and starting the
    // load first means the re-entrant pass sees the scan already claimed and
    // does not fire a duplicate request for it.
    if (id !== null) {
      setSelectedScanId(id);
      if (load) loadScanDetail(id);
    } else {
      setSelectedScanId(null);
      setScanDetail(null);
      scanParam.claim(null);
    }

    if (clearFinding) {
      setSelectedIssue(null);
      // setQueryParams writes nothing for a URL that would not change, so
      // the replaceState that re-enters this handler only happens when there
      // was a param to drop. The findings filters go with the finding: they
      // belong to the scan that is being left.
      setQueryParams(scanScopedParamsReset(), { replace: true });
    }
  }, [loadScanDetail, scanParam]);

  // Loaded before paint, subscribed after. The branch is already right from
  // the first render (selectedScanId is seeded from the URL above); this
  // starts the scan's load.
  useIsomorphicLayoutEffect(() => {
    handleQueryChange();
  }, [handleQueryChange]);

  useEffect(() => {
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<{ key: string }>).detail;
      if (detail.key === "scan") handleQueryChange();
    };
    window.addEventListener(QUERY_CHANGE_EVENT, onChange);
    // A soft <Link> to /history while viewing /history?scan=X clears the param
    // without firing popstate or our event; re-read on any location change so
    // the detail view collapses back to the list.
    window.addEventListener(LOCATION_CHANGE_EVENT, handleQueryChange);
    window.addEventListener("popstate", handleQueryChange);
    return () => {
      window.removeEventListener(QUERY_CHANGE_EVENT, onChange);
      window.removeEventListener(LOCATION_CHANGE_EVENT, handleQueryChange);
      window.removeEventListener("popstate", handleQueryChange);
    };
  }, [handleQueryChange]);

  // Keeps currentPage in sync with browser back/forward on ?page=.
  useEffect(() => {
    const syncPageFromUrl = () => setCurrentPage(getQueryParamInt("page") ?? 1);
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<{ key: string }>).detail;
      if (detail.key === "page") syncPageFromUrl();
    };
    window.addEventListener(QUERY_CHANGE_EVENT, onChange);
    window.addEventListener(LOCATION_CHANGE_EVENT, syncPageFromUrl);
    window.addEventListener("popstate", syncPageFromUrl);
    return () => {
      window.removeEventListener(QUERY_CHANGE_EVENT, onChange);
      window.removeEventListener(LOCATION_CHANGE_EVENT, syncPageFromUrl);
      window.removeEventListener("popstate", syncPageFromUrl);
    };
  }, [setCurrentPage]);

  // The search box commits to `query` after a pause (HistoryFilters keeps the
  // keystrokes), so the request follows query.search directly: a second
  // debounce here only delayed it. filterHistory still runs over the rows
  // already on screen, so the list narrows as soon as the box commits and the
  // server's answer (which sees scans this page never loaded) replaces it.
  const serverSearch = query.search.trim();
  const serverTag = query.tag;
  const serverType = query.type === "any" ? null : query.type;
  const serverFiltering =
    serverSearch !== "" || serverTag !== null || serverType !== null;

  // `query` renders as the default once and takes the URL's value in a layout
  // effect (useQuerySeededState). Fetching on that first render asked for the
  // unfiltered list and then for ?q=foo, two requests where the first was
  // wrong. The list waits for the seed instead.
  const [querySeeded, setQuerySeeded] = useState(false);
  useIsomorphicLayoutEffect(() => {
    setQuerySeeded(true);
  }, []);

  const onUnauthorized = useCallback(() => router.push("/login"), [router]);
  const {
    scans,
    setScans,
    totalScans,
    setTotalScans,
    matchedScans,
    setMatchedScans,
    hasOlder,
    loadingOlder,
    listError,
    fetchHistory,
    loadOlder,
  } = useHistoryList({
    search: serverSearch,
    tag: serverTag,
    type: serverType,
    paused: selectedScanId !== null,
    onUnauthorized,
  });

  // A failure here is silent on purpose: the tag filter is one control in a
  // row of four and its absence says everything it needs to.
  const fetchTags = useCallback(async () => {
    try {
      const res = await fetch(API.SCAN_TAGS);
      if (!res.ok) return;
      const data = await res.json();
      setAllTags(Array.isArray(data.tags) ? data.tags : []);
    } catch {
      /* the tag dropdown simply does not appear */
    }
  }, []);

  /**
   * The list region has two feeders, and it used to reveal on the first of
   * them. The tag dropdown only exists once the account has tags
   * (HistoryFilters renders it behind `allTags.length > 0`), so the filter row
   * arrived with three controls and grew a fourth a moment later, moving the
   * whole table sideways and down. Both requests still go out together; only
   * the reveal waits for both.
   *
   * allSettled, not all: a dead /scan-tags must not leave this page in its
   * skeleton forever, and neither of these two rejects for an HTTP error
   * anyway, so `all` would only differ on a network fault, which is exactly
   * the case that must not hang.
   */
  const loadList = useCallback(async () => {
    await Promise.allSettled([fetchHistory(), fetchTags()]);
    setLoading(false);
  }, [fetchHistory, fetchTags]);

  // First pass loads both and waits for both, for the reveal reason above.
  // Every later pass is a search or tag change, which only the list cares
  // about: refetching the tag vocabulary on each commit would be a second
  // request for an answer that cannot have changed, and swapping the list into
  // its skeleton mid-search would throw away the rows the user is reading
  // while they type.
  //
  // Neither call needs the react-hooks/set-state-in-effect suppression the
  // single-call version carried: both are async, so their setState calls fire
  // after the request settles rather than synchronously in this effect.
  const listLoadedOnce = useRef(false);
  useEffect(() => {
    if (!querySeeded) return;
    if (listLoadedOnce.current) {
      fetchHistory();
      return;
    }
    listLoadedOnce.current = true;
    loadList();
  }, [querySeeded, loadList, fetchHistory]);

  // Handlers
  const handleViewScan = (scan: ScanRecord) => {
    const id = parseScanId(scan.id);
    if (!id) return;
    setSelectedScanId(id);
    setSelectedIssue(null);
    loadScanDetail(id);
    updateUrlWithScan(id);
  };

  const handleBackToList = () => {
    setSelectedScanId(null);
    setScanDetail(null);
    setSelectedIssue(null);
    setCrawlInfo(null);
    updateUrlWithScan(null);
  };

  // POST /scan queues a background job and answers 202 straight away, so the
  // refetch that used to follow it fired milliseconds after the job started
  // and could never contain the finished scan: the list came back identical
  // and nothing said a scan had begun, been refused, or been rate-limited.
  // A rate limit and a success looked the same, and the rational response to
  // that is to click again and burn another scan off the daily cap. Say what
  // happened instead.
  const handleRescan = async (scan: ScanRecord) => {
    if (rescanning) return;
    setRescanning(scan.id);
    try {
      const res = await fetch(API.SCAN, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: scan.url }),
      });
      if (res.ok) {
        toast({
          variant: "success",
          title: th("toastRescanStarted"),
          description: th("toastRescanStartedBody", {
            domain: getDomain(scan.url),
          }),
        });
        await fetchHistory();
      } else {
        toast({
          variant: "error",
          title: th("toastRescanFailed"),
          description:
            res.status === 429 ? th("rescanLimit") : th("rescanRefused"),
        });
      }
    } catch {
      toast({
        variant: "error",
        title: th("toastRescanFailed"),
        description: th("rescanOffline"),
      });
    } finally {
      setRescanning(null);
    }
  };

  const handleClearHistory = async () => {
    // Belt and braces: the confirm button is already disabled until the word
    // is typed, but the handler should not depend on that being true.
    if (clearConfirmText.trim().toUpperCase() !== "DELETE") return;
    setClearing(true);
    setClearError(null);
    try {
      const res = await fetch(API.HISTORY, { method: "DELETE" });
      if (res.ok) {
        setScans([]);
        // totalScans drove the "N scans on record" line and the confirmation
        // copy, and was left at its old value after a successful clear, so the
        // page still claimed 143 scans over an empty list.
        setTotalScans(0);
        setMatchedScans(0);
        setShowClearConfirm(false);
        setClearConfirmText("");
      } else {
        setClearError(th("clearFailed"));
      }
    } catch {
      setClearError(th("clearFailed"));
    }
    setClearing(false);
  };

  // Shared by both the history list rows and the open scan's detail header:
  // updates whichever of the two is currently showing this scanId, since a
  // tag can be added/removed from either place.
  const applyUpdatedTags = (scanId: string | number, tags: ScanTag[]) => {
    setScans((prev) => prev.map((s) => (s.id === scanId ? { ...s, tags } : s)));
    if (scanId === selectedScanId) setScanDetailTags(tags);
  };

  // Both return null on success and the message to show on failure. Neither
  // had a !res.ok branch or a catch, so a rejected or dropped tag write was
  // completely invisible: the chip row just stayed as it was.
  const handleAddTag = async (
    scanId: string | number,
    tag: string,
  ): Promise<string | null> => {
    if (!tag.trim()) return null;
    try {
      const res = await fetch(API.SCAN_TAGS, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scanId, tag: tag.trim() }),
      });
      if (!res.ok) return th("tagAddFailed");
      const data = await res.json();
      applyUpdatedTags(scanId, data.tags);
      if (!allTags.includes(tag.trim().toLowerCase())) {
        setAllTags((prev) => [...prev, tag.trim().toLowerCase()].sort());
      }
      return null;
    } catch {
      return th("tagAddOffline");
    }
  };

  const handleRemoveTag = async (
    scanId: string | number,
    tag: string,
  ): Promise<string | null> => {
    try {
      const res = await fetch(API.SCAN_TAGS, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scanId, tag, action: "remove" }),
      });
      if (!res.ok) return th("tagRemoveFailed");
      const data = await res.json();
      applyUpdatedTags(scanId, data.tags);
      return null;
    } catch {
      return th("tagRemoveOffline");
    }
  };

  const [bulkTagOpen, setBulkTagOpen] = useState(false);

  const handleFindingsUpdated = useCallback((findings: Vulnerability[]) => {
    setScanDetail((prev) => (prev ? { ...prev, findings } : prev));
  }, []);

  // Marking a finding false_positive already recalculates and persists
  // summary/dangerScore server-side (lib/scanner/recompute-scan-score.ts),
  // excluding that finding -- this just picks the corrected numbers back
  // up for the view that's already open, silently (no detailLoading toggle,
  // so no skeleton flash mid-review).
  const handleVerdictChanged = useCallback(async () => {
    if (!selectedScanId) return;
    try {
      const res = await fetch(historyItemPath(selectedScanId));
      if (!res.ok) return;
      const mapped = parseHistoryDetail((await res.json()) as V4Scan).result;
      setScanDetail((prev) =>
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
  }, [selectedScanId]);

  // A target type change regrades the scan and moves findings in and out of
  // the not-applicable list server-side, so the whole result is read again.
  const handleTargetTypeChanged = useCallback(async () => {
    if (!selectedScanId) return;
    try {
      const res = await fetch(historyItemPath(selectedScanId));
      if (!res.ok) return;
      const mapped = parseHistoryDetail((await res.json()) as V4Scan).result;
      setScanDetail((prev) =>
        prev
          ? { ...prev, ...mapped, notApplicable: mapped.notApplicable }
          : prev,
      );
    } catch {
      // Best-effort, like handleVerdictChanged: reopening the scan shows it.
    }
  }, [selectedScanId]);

  const handleSummaryGenerated = useCallback((aiSummary: string) => {
    setScanDetail((prev) => (prev ? { ...prev, aiSummary } : prev));
  }, []);

  // Owner changed a finding's remediation status in the detail view: patch
  // that finding in place so the list badge reflects it without a refetch.
  // `null` clears the status back to open (drops the remediation field).
  const handleRemediationChanged = useCallback(
    (findingId: string, remediation: FindingRemediation | null) => {
      setScanDetail((prev) =>
        prev
          ? {
              ...prev,
              findings: prev.findings.map((f) =>
                f.id === findingId
                  ? { ...f, remediation: remediation ?? undefined }
                  : f,
              ),
            }
          : prev,
      );
    },
    [],
  );

  // Returns null on success, the message to show on failure. There was no
  // !res.ok branch and no catch at all here, so a rejected PATCH was an
  // unhandled promise rejection and the editor closed as if it had worked.
  const handleSaveNotes = async (notes: string): Promise<string | null> => {
    if (!selectedScanId) return th("notesNoScan");
    try {
      const res = await fetch(historyItemPath(selectedScanId), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes }),
      });
      if (res.ok) {
        setScanNotes(notes);
        return null;
      }
      return th("notesSaveFailed");
    } catch {
      return th("notesSaveOffline");
    }
  };

  const handlePrivacyChanged = useCallback((isPublic: boolean) => {
    setScanIsPublic(isPublic);
  }, []);

  // Filtering, ordering & pagination. The predicate and the comparator live
  // in history-filter-utils.ts as plain .ts so they are unit-testable.
  const filtered = useMemo(() => filterHistory(scans, query), [scans, query]);
  const hasFilters = activeFilterCount(query) > 0;
  // About the account, not the loaded rows: a search, tag or type runs on the
  // server, so no rows can just mean nothing matched.
  const hasAnyScans = scans.length > 0 || totalScans > 0;
  const trendHost = useMemo(
    () => singleHostOfList(query.search, scans),
    [query.search, scans],
  );

  // Skip the very first run: it fires on mount too, and resetting there
  // would immediately wipe out a deep-linked ?page=N before it ever renders.
  // The same goes for the render that applies filters read from the URL: they
  // arrive with their page, so only a change after that goes back to page 1.
  const isFirstFilterRun = useRef(true);
  const filtersChangedByUser = useRef(false);
  useEffect(() => {
    if (isFirstFilterRun.current) {
      isFirstFilterRun.current = false;
      return;
    }
    if (
      !filtersChangedByUser.current &&
      historyQueryKey(query) === seededQueryKey.current
    ) {
      return;
    }
    filtersChangedByUser.current = true;
    handlePageChange(1);
  }, [query, handlePageChange]);

  // Filters go into the URL with replaceState, so the back button still moves
  // between pages and scans rather than through every keystroke of a search.
  // Skipped on the first render, which still holds the defaults and would
  // otherwise erase the parameters it is about to be seeded from.
  const isFirstQueryWrite = useRef(true);
  useEffect(() => {
    if (isFirstQueryWrite.current) {
      isFirstQueryWrite.current = false;
      return;
    }
    setQueryParams(historyQueryToParams(query), { replace: true });
  }, [query]);

  const { totalPages, getPage } = usePagination(filtered, pageSize);
  // Clamp to the current page count. When the list shrinks below currentPage
  // (e.g. deleting the only item on the last page), getPage already clamps its
  // slice but the range label was computed from the raw currentPage, rendering
  // an impossible "21-20 of 20". Use one clamped value everywhere so slice,
  // label, and active-page button all agree.
  const effectivePage = Math.min(currentPage, Math.max(1, totalPages));
  const paginatedScans = getPage(effectivePage);

  // Selection only ever acts on rows that are on screen: a row ticked on
  // another page or filtered out of view is not counted, so Delete cannot
  // remove something the person cannot see.
  const selection = useHistorySelection({
    scans: paginatedScans,
    setScans,
    setTotalScans,
    setMatchedScans,
    fetchHistory,
    addTag: handleAddTag,
  });

  // A 404 will not resolve on a retry, so only the other failures offer one.
  const canRetryDetail = detailError !== null && detailError !== "notFound";

  useViewScroll(selectedScanId ?? "");

  return (
    <AppPageShell className="flex flex-col gap-5">
      {selectedScanId !== null ? (
        /* Detail View */
        <>
          {/* The detail view has no page h1 for the strip to sit under, so
              here it stays at the top where it was. */}
          <HistoryViewTabs />
          {detailPending && <HistoryDetailSkeleton />}

          {!detailPending && scanDetail && (
            <div className="flex flex-col gap-4">
              {/* Owner-only affordances. currentUserId must be a real
                    identity: null === null would otherwise mark a signed-out
                    viewer (or a transient /me fetch failure) as the "owner" of
                    an ownerless public scan and expose edit/refresh controls.
                    The API re-checks ownership regardless, so this only gates
                    the UI. */}
              {(() => {
                const isOwner = currentUserId != null && scanOwned;
                return (
                  <>
                    {selectedIssue ? (
                      <IssueDetail
                        issue={selectedIssue}
                        onBack={() => setSelectedIssue(null)}
                        findingUrl={isOwner ? scanDetail.url : undefined}
                        recheckUrl={
                          currentUserId != null && scanCanWrite
                            ? scanDetail.url
                            : undefined
                        }
                        scanHistoryId={selectedScanId}
                        onVerdictChanged={handleVerdictChanged}
                        onRemediationChanged={handleRemediationChanged}
                      />
                    ) : (
                      <>
                        <HistoryDetailHeader
                          scanDetail={scanDetail}
                          scanId={selectedScanId}
                          isOwner={isOwner}
                          isPublic={scanIsPublic}
                          onBack={handleBackToList}
                          onDeleted={() => {
                            setSelectedScanId(null);
                            setScanDetail(null);
                            // Clear ?scan= too (same as handleBackToList). Without
                            // this the deleted id lingers in the URL and browser
                            // Back re-loads it into a 404 skeleton bounce.
                            updateUrlWithScan(null);
                            fetchHistory();
                          }}
                          onVerified={handleFindingsUpdated}
                          onSummaryGenerated={handleSummaryGenerated}
                          onPrivacyChanged={handlePrivacyChanged}
                        />

                        {scamCheck && (
                          <ScanScamCheck
                            key={selectedScanId}
                            check={scamCheck}
                            link={scanDetail.url}
                          />
                        )}
                        <ScanResultDetail
                          result={scanDetail}
                          onSelectIssue={setSelectedIssue}
                          onTargetTypeChanged={handleTargetTypeChanged}
                          canRemediate={isOwner}
                          crawlInfo={crawlInfo}
                          compareScanId={selectedScanId}
                          screenshotSrc={
                            scanDetail.screenshot
                              ? API.SCAN_SCREENSHOT(selectedScanId)
                              : undefined
                          }
                          screenshotRefreshScanId={
                            isOwner ? selectedScanId : undefined
                          }
                          onScreenshotRefreshed={(screenshot) =>
                            setScanDetail((prev) =>
                              prev ? { ...prev, screenshot } : prev,
                            )
                          }
                          refreshScanId={isOwner ? selectedScanId : undefined}
                          targetTypeScanId={
                            currentUserId != null && scanCanWrite
                              ? selectedScanId
                              : undefined
                          }
                          onDnsRefreshed={(dnsRecords) =>
                            setScanDetail((prev) =>
                              prev ? { ...prev, dnsRecords } : prev,
                            )
                          }
                          onPortRefreshed={(portScan) =>
                            setScanDetail((prev) =>
                              prev ? { ...prev, portScan } : prev,
                            )
                          }
                          subdomain={
                            <SubdomainDiscovery
                              url={scanDetail.url}
                              initialResult={scanDetail.subdomains ?? null}
                            />
                          }
                          panelFooter={
                            <>
                              <HistoryTagsCard
                                scanId={selectedScanId}
                                tags={scanDetailTags}
                                onAdd={handleAddTag}
                                onRemove={handleRemoveTag}
                                readOnly={!isOwner}
                              />
                              <HistoryNotes
                                notes={scanNotes}
                                isOwner={isOwner}
                                onSave={handleSaveNotes}
                              />
                            </>
                          }
                        />
                      </>
                    )}
                  </>
                );
              })()}
            </div>
          )}

          {!detailPending && !scanDetail && (
            <div className="flex flex-col items-center gap-4 py-16 text-center">
              <p className="text-sm text-muted-foreground">
                {detailError === "notFound"
                  ? th("detailNotFound")
                  : detailError === "loadFailed"
                    ? th("detailLoadFailed")
                    : detailError === "offline"
                      ? th("detailOffline")
                      : th("detailFallback")}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {/* A 404 will not resolve on a retry, so only the server
                      errors and the network case offer one. */}
                {canRetryDetail && (
                  <Button
                    variant="outline"
                    onClick={() => loadScanDetail(selectedScanId)}
                    className="bg-transparent"
                  >
                    {th("retry")}
                  </Button>
                )}
                <Button
                  variant="outline"
                  onClick={handleBackToList}
                  className="bg-transparent"
                >
                  {th("backToHistory")}
                </Button>
              </div>
            </div>
          )}
        </>
      ) : (
        /* List View */
        <>
          {/* Clear All has moved twice. It began as an icon button in the
                filter row, beside the search input a user touches constantly,
                which put deleting every scan on the account two clicks from
                the middle of the workflow. It was then exiled to a labelled
                danger section below the list, which buried it: with 50 scans
                and pagination in between, the only control for "get rid of
                all this" was off the bottom of the page. It sits in the page
                header now, where a page-level action belongs, and the
                type-DELETE confirmation added with the danger section is what
                keeps it from being a one-click mistake. */}
          <div className="mb-1 flex flex-col gap-3 pb-2 pt-6 sm:flex-row sm:items-start sm:justify-between sm:pt-8">
            <div aria-label={th("pageLabel")}>
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
                {th("pageTitle")}
              </h1>
              {/* The subtitle is three counts about the account, and every
                    one of them is 0 until the fetch lands. Rendering it early
                    would open the page by telling someone with 200 scans that
                    they have none, which is the same lie the listError panel
                    below exists to avoid. */}
              {loading ? (
                <SkeletonBlock className="mt-1 h-5 w-64 max-w-full" />
              ) : (
                <p className="mt-1 text-sm text-muted-foreground">
                  {/* "Showing the N most recent" only while nothing is being
                      searched. With a search on, the loaded rows are the
                      matches for it, not "the most recent", and the notice
                      below the filters says so properly. */}
                  {th("subtitle", {
                    total: totalScans,
                    capped:
                      !serverFiltering && scans.length < totalScans
                        ? "yes"
                        : "no",
                    shown: scans.length,
                    retention: !retentionKnown
                      ? "unknown"
                      : retentionDays === -1
                        ? "forever"
                        : "days",
                    days: retentionDays,
                  })}
                </p>
              )}
            </div>

            {/* Reserved while loading rather than left out: below sm this
                  button is a second row, so its arrival would move the stats,
                  the filters and the list down with it. */}
            {loading ? (
              <SkeletonBlock className="h-9 w-40 shrink-0 self-start" />
            ) : (
              hasAnyScans && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setClearConfirmText("");
                    setClearError(null);
                    setShowClearConfirm(true);
                  }}
                  disabled={clearing}
                  className="shrink-0 self-start border-destructive/40 bg-transparent text-destructive hover:bg-destructive/10 hover:text-destructive"
                >
                  <Trash2 aria-hidden className="mr-2 h-4 w-4" />
                  {clearing ? th("clearing") : th("clearAll")}
                </Button>
              )
            )}
          </div>

          {/* Under the title, matching /assets, /attack-surface and
              /public-scans. The strip used to render above the h1 here, so
              the same four-tab control sat at two different heights
              depending on which tab you were on, and put nav chrome ahead of
              the thing that names the page. It needs no data, so it is on
              the first frame either way. */}
          <HistoryViewTabs />

          {/* A failed load is never the empty state. With no rows to show,
                this replaces the list outright and says the scans are still
                there; with rows already on screen (a refetch that failed) it
                sits above them as a staleness warning instead. */}
          {loading ? (
            <HistoryDataSkeleton />
          ) : listError && scans.length === 0 ? (
            <EmptyState
              icon={AlertTriangle}
              tone="error"
              title={th("listFailed")}
              description={th("listFailedBody")}
              action={
                <Button
                  variant="outline"
                  size="sm"
                  className="bg-transparent"
                  onClick={() => {
                    setLoading(true);
                    loadList();
                  }}
                >
                  {th("retry")}
                </Button>
              }
            />
          ) : (
            <>
              {listError && (
                <InlineAlert tone="error">{th("listStale")}</InlineAlert>
              )}

              {/* Against the matched set while a search is on, since that is
                  what the loaded rows are a window onto then. */}
              {hasAnyScans && (
                <HistoryStats
                  scans={scans}
                  capped={
                    scans.length < (serverFiltering ? matchedScans : totalScans)
                  }
                />
              )}

              {hasAnyScans && (
                <HistoryFilters
                  query={query}
                  onChange={updateQuery}
                  allTags={allTags}
                  // Narrowing controls only, same threshold as /repos and
                  // /shares. Search stays up regardless: it costs one row and
                  // is still useful on a short list.
                  showDropdowns={worthFiltering(
                    Math.max(scans.length, totalScans),
                  )}
                  selecting={selection.selecting}
                  onToggleSelect={selection.toggleMode}
                />
              )}

              {/* The owner's own score history for the host the search names,
                  private scans included: the public report has nothing to show
                  for a host the owner keeps private. */}
              {trendHost && (
                <DangerScoreTrend hostname={trendHost} scope="mine" />
              )}

              {/* What the loaded rows are a window onto, and the way past it.

                Search and tag run in SQL across the whole retention window,
                so a match is a match no matter how far back it sits; the
                only thing the page can still be missing is matches beyond
                the row cap. Severity and date have no server side, so they
                really do only look at the loaded rows, and the notice says
                so while one is on.

                The button is tied to hasOlder and nothing else. It used to
                exist only inside the search notice, so an account past the
                row cap with no search on had scans no control could reach. */}
              {(hasOlder ||
                (serverFiltering && scans.length < matchedScans) ||
                (!serverFiltering &&
                  hasFilters &&
                  scans.length < totalScans)) && (
                <InlineAlert
                  tone={serverFiltering || hasFilters ? "warning" : "info"}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      {serverFiltering
                        ? th("noticeMatches", {
                            matched: matchedScans,
                            shown: scans.length,
                          })
                        : hasFilters
                          ? th("noticeFiltering", {
                              shown: scans.length,
                              total: totalScans,
                            })
                          : th("noticeRecent", {
                              shown: scans.length,
                              total: totalScans,
                            })}
                    </span>
                    {hasOlder && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 shrink-0 text-xs"
                        disabled={loadingOlder}
                        onClick={loadOlder}
                      >
                        {loadingOlder ? th("loading") : th("loadOlder")}
                      </Button>
                    )}
                  </div>
                </InlineAlert>
              )}

              <HistoryEmptyState
                hasScans={hasAnyScans}
                hasFilters={hasFilters}
                hasResults={filtered.length > 0}
                onClearFilters={() => setQuery(DEFAULT_HISTORY_QUERY)}
              />

              {paginatedScans.length > 0 && (
                <HistoryScanList
                  scans={paginatedScans}
                  onViewScan={handleViewScan}
                  onRescan={(scan) =>
                    confirm({
                      title: th("rescanConfirmTitle"),
                      description: th("rescanConfirmBody", {
                        domain: getDomain(scan.url),
                      }),
                      confirmLabel: th("rescanConfirmLabel"),
                      onConfirm: () => handleRescan(scan),
                    })
                  }
                  onAddTag={handleAddTag}
                  onRemoveTag={handleRemoveTag}
                  rescanningScanId={rescanning}
                  selectedIds={selection.selectedIds}
                  onSelectedChange={selection.setOne}
                  selectBar={
                    selection.selecting && (
                      <HistorySelectBar
                        count={selection.selected.length}
                        pageCount={paginatedScans.length}
                        busy={selection.busy}
                        onSelectAll={() => selection.selectAll(paginatedScans)}
                        onClearSelection={selection.clear}
                        onCancel={selection.cancel}
                        onExport={selection.exportSelected}
                        onAddTag={() => setBulkTagOpen(true)}
                        onRescan={() =>
                          confirm({
                            title: th("bulkRescanTitle", {
                              count: selection.selected.length,
                            }),
                            description: th("bulkRescanBody"),
                            confirmLabel: th("rescanConfirmLabel"),
                            onConfirm: selection.rescanSelected,
                          })
                        }
                        onDelete={() =>
                          confirm({
                            title: th("bulkDeleteTitle", {
                              count: selection.selected.length,
                            }),
                            description: th("bulkDeleteBody"),
                            confirmLabel: th("delete"),
                            danger: true,
                            onConfirm: selection.deleteSelected,
                          })
                        }
                      />
                    )
                  }
                />
              )}

              {filtered.length > 0 && (
                <PaginationControl
                  currentPage={effectivePage}
                  totalPages={totalPages}
                  onPageChange={handlePageChange}
                  pageSize={pageSize}
                  onPageSizeChange={(s) => {
                    setPageSize(s);
                    handlePageChange(1);
                  }}
                  totalItems={filtered.length}
                />
              )}
            </>
          )}
        </>
      )}

      {confirmDialog}

      {bulkTagOpen && (
        <HistoryBulkTagDialog
          count={selection.selected.length}
          onSave={selection.tagSelected}
          onClose={() => setBulkTagOpen(false)}
        />
      )}

      <ConfirmDialog
        open={showClearConfirm}
        danger
        busy={clearing}
        error={clearError}
        title={th("clearTitle")}
        description={th.rich("clearBody", {
          total: totalScans,
          shown: scans.length,
          b: (chunks) => (
            <span className="font-medium text-foreground">{chunks}</span>
          ),
        })}
        confirmLabel={th("clearConfirm")}
        confirmDisabled={clearConfirmText.trim().toUpperCase() !== "DELETE"}
        onCancel={() => {
          setShowClearConfirm(false);
          setClearError(null);
          setClearConfirmText("");
        }}
        onConfirm={handleClearHistory}
      >
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="clear-history-confirm"
            className="text-sm text-muted-foreground"
          >
            {th.rich("clearType", {
              word: "DELETE",
              code: (chunks) => (
                <span className="font-mono font-medium text-foreground">
                  {chunks}
                </span>
              ),
            })}
          </label>
          <Input
            id="clear-history-confirm"
            value={clearConfirmText}
            onChange={(e) => setClearConfirmText(e.target.value)}
            autoComplete="off"
            disabled={clearing}
            className="font-mono"
          />
        </div>
      </ConfirmDialog>
    </AppPageShell>
  );
}
