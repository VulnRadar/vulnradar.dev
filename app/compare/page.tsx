"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useIsomorphicLayoutEffect } from "@/lib/ui/use-isomorphic-layout-effect";
// AppPageShell, not PublicPageShell. /compare diffs two scans out of the
// caller's own history, so it has no meaning signed out and is not in
// PUBLIC_PATHS: the middleware sends an anonymous visitor to
// /login?redirect=/compare. Rendering the public marketing nav on a page only
// a signed-in account can reach put the wrong top bar on it, and disagreed
// with CompareSkeleton, which already rendered the app Header for the same
// route.
import { AppPageShell } from "@/components/shared/app-page-shell";
import { tourAnchor } from "@/lib/tour/anchors";
import { Button } from "@/components/ui/button";
import { GitCompareArrows, Loader2, ArrowLeft } from "lucide-react";
import { API } from "@/lib/config/client-constants";
import {
  clearQueryParams,
  getQueryParam,
  removeQueryParam,
  setQueryParams,
  useQuerySeededState,
  LOCATION_CHANGE_EVENT,
} from "@/lib/ui/url-state";
import { CompareDataSkeleton } from "@/components/compare/compare-skeleton";
import {
  CompareHostPicker,
  CompareHostScanPicker,
  CompareHeader,
  CompareSummaryStats,
  CompareFindingsList,
  CompareActionsMenu,
  type HostGroup,
  type DiffResult,
} from "@/components/compare";
import { isComparable } from "@/lib/history/compare-eligibility";
import { isLegacyScanId, resolveScanAccess } from "@/lib/history/scan-access";
import {
  resolveCompareRegion,
  resolveCompareUrlChange,
} from "@/components/compare/compare-view";
import { InfoHint } from "@/components/shared/info-hint";
import { InlineAlert } from "@/components/shared/inline-alert";
import { ListSearchInput } from "@/components/shared/list-filter-bar";

export default function ComparePage() {
  // Hosts with two or more scans that can be diffed, from the server's own
  // grouped query. Built from the first history page this used to miss any
  // host whose scans were not among the newest, and offered failed scans.
  const [hostGroups, setHostGroups] = useState<HostGroup[]>([]);
  const [selectedHost, setSelectedHost] = useState<string | null>(null);
  // Strings, not numbers: these hold scan_history.public_id. See
  // components/compare/compare-types.ts.
  const [selectedA, setSelectedA] = useState<string | null>(null);
  const [selectedB, setSelectedB] = useState<string | null>(null);
  const [diffResult, setDiffResult] = useState<DiffResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingScans, setLoadingScans] = useState(true);
  const [scansFailed, setScansFailed] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  /**
   * True only for a page ENTERED on a ?a=&b= link, and only until that first
   * comparison has settled.
   *
   * Two independent requests feed the one region here: the scan list (which
   * every picker below is drawn from) and the diff itself. They resolved into
   * the page one at a time, so opening a shared comparison ran through three
   * layouts: the host picker's placeholder, then the host's own scan picker
   * once the list landed, then the diff. The middle one is a screen the reader
   * never asked for and cannot use, assembled and thrown away.
   *
   * Seeded before paint rather than in a useState initializer: the server has
   * no window to read the URL from, and disagreeing with it on the first
   * render fails hydration and replays the route's loading.tsx. Once it is
   * cleared, a comparison the reader runs by hand from the picker is unaffected
   * and still shows its own inline pending state.
   */
  const [deepLinkPending, setDeepLinkPending] = useQuerySeededState(
    // A lone ?b= is a link to "this scan against the one before it".
    () => getQueryParam("b") !== null,
    false,
  );

  useEffect(() => {
    // A failed host load used to fall through to an empty list, which the
    // picker renders as "Nothing to compare yet". On a security product that
    // reads as "you have no scans", so a fetch failure has to look different
    // from genuinely having nothing.
    fetch(`${API.COMPARE}?hosts=1`)
      .then(async (r) => {
        if (!r.ok) {
          setScansFailed(true);
          return;
        }
        const d = await r.json();
        setHostGroups(Array.isArray(d?.hosts) ? d.hosts : []);
      })
      .catch(() => setScansFailed(true))
      .finally(() => setLoadingScans(false));
  }, []);

  // The comparison last requested, and a counter that numbers requests. A
  // response is applied only while it is still the newest: a slow answer for
  // a pair the reader has since left used to overwrite the one they asked
  // for, so the screen showed a diff that did not match the URL.
  const lastRunRef = useRef<{ a: string | null; b: string } | null>(null);
  const requestRef = useRef(0);

  const runCompare = useCallback(async (a: string | null, b: string) => {
    const ticket = ++requestRef.current;
    lastRunRef.current = { a, b };
    setLoading(true);
    setDiffResult(null);
    setCompareError(null);
    try {
      const res = await fetch(
        `${API.COMPARE}?${a ? `a=${encodeURIComponent(a)}&` : ""}b=${encodeURIComponent(b)}`,
      );
      const data = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (ticket !== requestRef.current) return;
      if (res.ok) {
        setDiffResult(data as DiffResult);
      } else {
        // Every failure used to land in exactly the same place: the spinner
        // stopped, no diff appeared, and the picker came back with Compare
        // live again. A 403 on someone else's scans, a 404 on a deleted one
        // and a 500 were indistinguishable from nothing having happened.
        setCompareError(
          data?.error ||
            (res.status === 403
              ? "You do not have access to one of those scans."
              : res.status === 404
                ? "One of those scans no longer exists."
                : "That comparison could not be run. Try again in a moment."),
        );
      }
    } catch {
      if (ticket !== requestRef.current) return;
      setCompareError(
        "Could not reach the server, so the comparison did not run. Check your connection and try again.",
      );
    }
    setLoading(false);
  }, []);

  // An old /compare?a=456&b=789 link names scans by their numeric ids. Each
  // all-digit side goes through the resolver, the address bar is rewritten to
  // the public ids, and the comparison runs on those. A side the resolver
  // refuses (gone, or somebody else's: the server answers both the same) ends
  // here with the same message a deleted scan gets, and the URL is left alone.
  const openLegacyPair = useCallback(
    async (a: string | null, b: string) => {
      const ticket = ++requestRef.current;
      lastRunRef.current = { a, b };
      setLoading(true);
      setDiffResult(null);
      setCompareError(null);
      const settle = (id: string | null) =>
        id !== null && isLegacyScanId(id) ? resolveScanAccess(id) : null;
      const [resolvedA, resolvedB] = await Promise.all([settle(a), settle(b)]);
      if (ticket !== requestRef.current) return;
      const refused = [resolvedA, resolvedB].find(
        (side) => side !== null && side.kind !== "ok",
      );
      if (refused) {
        setCompareError(
          refused.kind === "notFound"
            ? "One of those scans no longer exists."
            : "That comparison could not be run. Try again in a moment.",
        );
        setLoading(false);
        return;
      }
      const nextA = resolvedA?.kind === "ok" ? resolvedA.id : a;
      const nextB = resolvedB?.kind === "ok" ? resolvedB.id : b;
      // Named before the write: the write re-enters syncFromUrl, which must
      // see this pair as the one already requested rather than run it again.
      lastRunRef.current = { a: nextA, b: nextB };
      setQueryParams({ a: nextA, b: nextB }, { replace: true });
      runCompare(nextA, nextB);
    },
    [runCompare],
  );

  const handleCompare = useCallback(() => {
    if (!selectedA || !selectedB) return;
    runCompare(selectedA, selectedB);
  }, [selectedA, selectedB, runCompare]);

  // Whether the URL this page last read carried both a and b. A ref, not
  // state: it is only ever compared against the next read, and a render would
  // change nothing.
  const pairInUrlRef = useRef(false);
  // True until the first URL read has been handled. Reset by the effect's
  // cleanup so a development double-mount reads the entry URL as an entry
  // again instead of as a picker write.
  const enteredRef = useRef(false);

  useEffect(() => {
    const syncFromUrl = () => {
      // getQueryParam, not getQueryParamInt: these are opaque hex ids and
      // parseInt turned them into a different scan or into null.
      const a = getQueryParam("a");
      const b = getQueryParam("b");
      const change = resolveCompareUrlChange({
        a,
        b,
        pairWasInUrl: pairInUrlRef.current,
        lastRun: lastRunRef.current,
        entering: !enteredRef.current,
      });
      enteredRef.current = true;
      pairInUrlRef.current = a !== null && b !== null;
      setSelectedA(a);
      setSelectedB(b);
      if (change.run) {
        const { a: runA, b: runB } = change.run;
        if (isLegacyScanId(runB) || (runA !== null && isLegacyScanId(runA))) {
          openLegacyPair(runA, runB);
        } else {
          runCompare(runA, runB);
        }
        return;
      }
      if (change.clearResult) {
        // The URL no longer names a comparison, so one still on its way must
        // not land on a page that has moved on, and the same pair may be run
        // again later.
        requestRef.current++;
        lastRunRef.current = null;
        setLoading(false);
        setDiffResult(null);
        // The error belongs to the comparison the URL no longer names. Left
        // behind it sat over a host picker it had nothing to do with.
        setCompareError(null);
      }
      if (change.resetHost) setSelectedHost(null);
    };
    syncFromUrl();
    // Also catch Next.js soft navigations (clicking the Compare nav link while
    // a diff is open clears ?a/?b without firing popstate or remounting).
    window.addEventListener(LOCATION_CHANGE_EVENT, syncFromUrl);
    window.addEventListener("popstate", syncFromUrl);
    return () => {
      enteredRef.current = false;
      window.removeEventListener(LOCATION_CHANGE_EVENT, syncFromUrl);
      window.removeEventListener("popstate", syncFromUrl);
    };
  }, [runCompare, openLegacyPair]);

  // Releases the gate above once BOTH feeders have settled, in either order.
  // Settled, not succeeded: a refused comparison clears `loading` too, and a
  // failed history load clears `loadingScans`, so a dead endpoint drops the
  // reader on the picker with the error alert rather than on a skeleton that
  // never resolves.
  //
  // A layout effect, so the release lands in the same frame as the data that
  // caused it. As a passive effect it is one scheduler tick behind the render
  // that set `loading` false, which is a frame of placeholder over a diff that
  // had already arrived.
  useIsomorphicLayoutEffect(() => {
    if (!deepLinkPending) return;
    if (loadingScans || loading) return;
    setDeepLinkPending(false);
  }, [deepLinkPending, loadingScans, loading, setDeepLinkPending]);

  // A deep link (?a=&b=) resolves selectedA/selectedB before the host list
  // has loaded, so there is nothing yet to derive a host from. Once it
  // arrives, backfill selectedHost so a still-loading comparison lands on
  // the host's own scan list (with its visible loading state) instead of
  // sitting on the generic host picker with no feedback.
  useEffect(() => {
    if (selectedHost !== null) return;
    if (selectedA === null || selectedB === null) return;
    const match = hostGroups.find((g) =>
      g.scans.some((s) => s.id === selectedA || s.id === selectedB),
    );
    if (match) {
      // oxlint-disable-next-line react/set-state-in-effect -- one-time backfill, gated by the `selectedHost !== null` early-return above so it can't cascade once set
      setSelectedHost(match.host);
    }
  }, [hostGroups, selectedA, selectedB, selectedHost]);

  // Arriving from a scan's actions menu as /compare?host=example.com.
  // Reaching a diff of the host you were just looking at used to be six
  // interactions (back to the findings list, back to History, Compare in the
  // nav, find the host in the picker, pick two scans, press Compare) with
  // nothing preselected. Writing ?a and ?b here is enough to run it: the
  // syncFromUrl effect above is subscribed to LOCATION_CHANGE_EVENT, which
  // setQueryParams' pushState fires, so the diff starts from that one write
  // rather than from a second runCompare call racing it.
  const hostParamHandledRef = useRef(false);
  useEffect(() => {
    if (hostParamHandledRef.current) return;
    if (loadingScans) return;
    const host = getQueryParam("host");
    if (!host) return;
    hostParamHandledRef.current = true;
    const group = hostGroups.find((g) => g.host === host);
    // Finished scans only: a failed or running one has no findings to diff.
    const usable = group ? group.scans.filter(isComparable) : [];
    if (usable.length >= 2) {
      // Sorted rather than trusting the API's order, the same way
      // handleSelectHost below does: a diff reads left to right as older then
      // newer, so the older of the two most recent goes in slot A.
      const recent = [...usable]
        .sort(
          (x, y) =>
            new Date(y.scanned_at).getTime() - new Date(x.scanned_at).getTime(),
        )
        .slice(0, 2);
      const [newer, older] = recent;
      // oxlint-disable-next-line react/set-state-in-effect -- one-shot deep-link resolution, gated by hostParamHandledRef so it cannot cascade
      setSelectedHost(host);
      setQueryParams({ a: String(older.id), b: String(newer.id), host: null });
    } else {
      // Fewer than two finished scans of this host on the account, so there is
      // nothing to diff. Filter the picker to it rather than dropping the user
      // on the full list with no explanation for why they are there.
      setSearchQuery(host);
      removeQueryParam("host", { replace: true });
    }
  }, [loadingScans, hostGroups]);

  const filteredHostGroups = hostGroups.filter((g) =>
    g.host.toLowerCase().includes(searchQuery.toLowerCase()),
  );

  const selectedGroup = selectedHost
    ? (hostGroups.find((g) => g.host === selectedHost) ?? null)
    : null;
  const selectableCount = selectedGroup
    ? selectedGroup.scans.filter(isComparable).length
    : 0;

  const region = resolveCompareRegion({
    deepLinkPending,
    hasDiff: diffResult !== null,
    hasGroup: selectedGroup !== null,
  });

  function handleSelectHost(host: string) {
    setDiffResult(null);
    setCompareError(null);
    const group = hostGroups.find((g) => g.host === host);
    const usable = group ? group.scans.filter(isComparable) : [];
    if (usable.length === 2) {
      // No real choice to make with exactly two scans, so run the diff
      // immediately instead of making the user pick both manually.
      const [older, newer] = [...usable].sort(
        (x, y) =>
          new Date(x.scanned_at).getTime() - new Date(y.scanned_at).getTime(),
      );
      setSelectedA(older.id);
      setSelectedB(newer.id);
      // One atomic write, same reason as toggleHostScan. It is also what runs
      // the diff: the write re-enters syncFromUrl, so a second runCompare here
      // fetched the same pair twice.
      setQueryParams({ a: older.id, b: newer.id });
    } else {
      setSelectedA(null);
      setSelectedB(null);
      setQueryParams({ a: null, b: null });
    }
    // After the URL write, never before it. That write re-enters syncFromUrl
    // synchronously, and when a stale ?a=&b= pair is leaving the URL (a saved
    // comparison that failed to load) it resets the host. Setting the host
    // first would let that reset win and swallow the reader's pick.
    setSelectedHost(host);
  }

  function handleChangeHost() {
    setSelectedHost(null);
    setSelectedA(null);
    setSelectedB(null);
    setCompareError(null);
    setQueryParams({ a: null, b: null });
  }

  /**
   * Every branch writes BOTH slots in one setQueryParams call, deliberately.
   * url-state patches history.pushState/replaceState to emit
   * LOCATION_CHANGE_EVENT, and the effect below subscribes to it and rebuilds
   * both selections from the URL. Writing one param at a time re-entered that
   * handler while the URL still held the old value for the other slot, so
   * picking a second scan set ?a and the handler immediately cleared b: the
   * second slot could never be filled and a comparison was impossible to
   * assemble. One atomic write means the handler only ever sees a consistent
   * pair.
   */
  function toggleHostScan(id: string) {
    if (selectedA === id) {
      setSelectedA(null);
      setQueryParams({ a: null, b: selectedB });
      return;
    }
    if (selectedB === id) {
      setSelectedB(null);
      setQueryParams({ a: selectedA, b: null });
      return;
    }
    if (selectedA === null) {
      setSelectedA(id);
      setQueryParams({ a: id, b: selectedB });
      return;
    }
    if (selectedB === null) {
      setSelectedB(id);
      setQueryParams({ a: selectedA, b: id });
      return;
    }
    // Both slots already taken: swap out the first pick and keep the second,
    // so picking a third scan replaces rather than requiring a deselect first.
    setSelectedA(selectedB);
    setSelectedB(id);
    setQueryParams({ a: selectedB, b: id });
  }

  function handleReset() {
    setDiffResult(null);
    setCompareError(null);
    setSelectedHost(null);
    setSelectedA(null);
    setSelectedB(null);
    clearQueryParams();
  }

  return (
    <AppPageShell padding="py-8 sm:py-10" className="flex flex-col gap-8">
      <header className="max-w-2xl">
        <div className="flex items-center gap-2">
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
            Compare
          </h1>
          <InfoHint label="About comparing scans">
            Because finding IDs do not change between runs, the difference is
            real: what appeared, what you closed, and what has been sitting
            there the whole time.
          </InfoHint>
        </div>
        <p className="text-muted-foreground mt-2 leading-relaxed">
          Diff two scans of the same host.
        </p>
      </header>

      {compareError && <InlineAlert tone="error">{compareError}</InlineAlert>}

      {region === "skeleton" && <CompareDataSkeleton />}

      {region === "hosts" && (
        <div {...tourAnchor("compareHosts")} className="flex flex-col gap-6">
          <ListSearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Filter by host"
            label="Filter hosts by name"
            className="max-w-sm flex-none"
          />

          <CompareHostPicker
            hosts={filteredHostGroups}
            loading={loadingScans}
            loadFailed={scansFailed}
            searchActive={searchQuery.trim().length > 0}
            onSelect={handleSelectHost}
          />
        </div>
      )}

      {region === "scans" && selectedGroup && (
        <div {...tourAnchor("comparePicker")} className="flex flex-col gap-6">
          <Button
            variant="outline"
            size="sm"
            onClick={handleChangeHost}
            className="self-start gap-1.5 border-border/60 bg-muted/40 text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Change host
          </Button>

          <div>
            {/* break-all: a hostname is one unbroken token, so a long one
                  (a deep subdomain on a long registrable domain) set this
                  block's min width and pushed the page sideways on a phone. */}
            <h2 className="font-mono text-base font-semibold tracking-tight text-foreground break-all">
              {selectedHost}
            </h2>
            <p className="text-xs text-muted-foreground mt-1">
              {selectableCount === 2
                ? "Only two finished scans of this host exist, comparing them now."
                : `${selectableCount} finished scans on record. Pick two to diff, the older one becomes the base automatically.`}
            </p>
          </div>

          <CompareHostScanPicker
            scans={selectedGroup.scans}
            selectedA={selectedA}
            selectedB={selectedB}
            onToggle={toggleHostScan}
          />

          <div>
            <Button
              onClick={handleCompare}
              disabled={!selectedA || !selectedB || loading}
              size="lg"
              className="h-11 px-6 gap-2"
            >
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <GitCompareArrows className="h-4 w-4" aria-hidden="true" />
              )}
              Compare
            </Button>
          </div>
        </div>
      )}

      {region === "diff" && diffResult && (
        <div {...tourAnchor("compareDiff")} className="flex flex-col gap-6">
          <div className="flex items-center justify-between gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handleReset}
              className="gap-1.5 border-border/60 bg-muted/40 text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Pick different scans
            </Button>
            <CompareActionsMenu result={diffResult} />
          </div>

          <CompareHeader result={diffResult} />
          <CompareSummaryStats
            added={diffResult.diff.summary.added}
            removed={diffResult.diff.summary.removed}
            unchanged={diffResult.diff.summary.unchanged}
            changed={diffResult.diff.summary.changed}
          />
          <CompareFindingsList diff={diffResult.diff} />
        </div>
      )}
    </AppPageShell>
  );
}
