"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ScanRecord } from "@/components/history/history-types";
import { API } from "@/lib/config/client-constants";
import { useVisibleInterval } from "@/lib/hooks/use-visible-interval";
import {
  appendOlderRows,
  createRequestGate,
  hasInFlightScan,
  isAbort,
  mergeRefreshedRows,
  parseHistoryPage,
} from "@/lib/history/list-requests";

/** How often a list holding a pending or running scan asks for it again. */
export const HISTORY_POLL_MS = 4000;

function listUrl(
  search: string,
  tag: string | null,
  type: string | null,
  offset?: number,
) {
  // Search and tag run in SQL over the whole retention window. They used to
  // run in the browser over the capped page this endpoint returns, so a scan
  // still inside retention could not be found once it had scrolled past that
  // page. ref: AUDIT-014#qolf-01
  const params = new URLSearchParams();
  if (search) params.set("q", search);
  if (tag) params.set("tag", tag);
  if (type) params.set("type", type);
  if (offset !== undefined) params.set("offset", String(offset));
  const qs = params.toString();
  return qs ? `${API.HISTORY}?${qs}` : API.HISTORY;
}

interface UseHistoryListOptions {
  /** The trimmed search sent to the server. */
  search: string;
  tag: string | null;
  /** A target type or "unclassified", or null for every type. */
  type: string | null;
  /** True while a scan is open instead of the list: nothing to keep fresh. */
  paused: boolean;
  onUnauthorized: () => void;
}

/**
 * The History list's data: the rows, the counts beside them, and every way
 * they get refreshed.
 *
 * Three kinds of request reach the same state, and they must not trample each
 * other. A replace (first load, a search or tag change, after a delete) and a
 * "Load older" append each take a ticket from the gate, so the newest wins and
 * the rest are aborted and ignored: a slow answer for "a" never lands over the
 * answer for "ab", and an older page fetched under one search is never
 * appended under another. The background refresh is different. It exists to
 * pick up a scan finishing while the user reads the list, so it must not
 * cancel what they just asked for; it only applies its answer if no replace or
 * append started after it did.
 */
export function useHistoryList({
  search,
  tag,
  type,
  paused,
  onUnauthorized,
}: UseHistoryListOptions) {
  const [scans, setScans] = useState<ScanRecord[]>([]);
  // The list endpoint caps rows at HISTORY_LIST_MAX_ROWS, so scans.length is a
  // page size. totalScans is the real account total and is what every
  // user-facing count must use, above all the delete-everything confirmation.
  const [totalScans, setTotalScans] = useState(0);
  // How many scans the search and tag filter matched across the whole
  // retention window. Equal to totalScans when neither is set.
  const [matchedScans, setMatchedScans] = useState(0);
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  // "The list failed to load" and "you have no scans" are different facts and
  // used to render as the same empty state.
  const [listError, setListError] = useState<string | null>(null);
  const [gate] = useState(createRequestGate);
  const refreshPending = useRef(false);

  useEffect(() => () => gate.cancel(), [gate]);

  const fetchHistory = useCallback(
    async (appendFrom?: number) => {
      const ticket = gate.begin();
      try {
        const res = await fetch(listUrl(search, tag, type, appendFrom), {
          signal: ticket.signal,
        });
        if (!ticket.isCurrent()) return;
        if (!res.ok) {
          if (res.status === 401 || res.status === 403) {
            onUnauthorized();
            return;
          }
          setListError("Couldn't load your history.");
          return;
        }
        const page = parseHistoryPage(await res.json());
        if (!ticket.isCurrent()) return;
        setListError(null);
        // Appending rather than replacing keeps every client-side filter
        // working the way it already does: severity and date have no server
        // side and read whatever is loaded, so growing that set is what makes
        // them able to see an older scan at all.
        setScans((prev) =>
          appendFrom === undefined
            ? page.rows
            : appendOlderRows(prev, page.rows),
        );
        setHasOlder(page.truncated);
        setTotalScans(page.total);
        setMatchedScans(page.matched);
      } catch (error) {
        if (isAbort(error) || !ticket.isCurrent()) return;
        setListError("Couldn't reach the server to load your history.");
      }
    },
    [gate, search, tag, type, onUnauthorized],
  );

  const loadOlder = useCallback(async () => {
    setLoadingOlder(true);
    try {
      await fetchHistory(scans.length);
    } finally {
      setLoadingOlder(false);
    }
  }, [fetchHistory, scans.length]);

  // Silent on purpose: no error banner, no skeleton, no loading flag. The rows
  // on screen are still true, and the next tick asks again.
  const refresh = useCallback(async () => {
    if (refreshPending.current) return;
    refreshPending.current = true;
    const startedAt = gate.generation();
    try {
      const res = await fetch(listUrl(search, tag, type));
      if (res.status === 401 || res.status === 403) {
        onUnauthorized();
        return;
      }
      if (!res.ok) return;
      const page = parseHistoryPage(await res.json());
      if (gate.generation() !== startedAt) return;
      setScans((prev) => mergeRefreshedRows(prev, page.rows));
      setTotalScans(page.total);
      setMatchedScans(page.matched);
    } catch {
      // The next tick retries.
    } finally {
      refreshPending.current = false;
    }
  }, [gate, search, tag, type, onUnauthorized]);

  // The hook also fires once when the tab becomes visible again, so a scan that
  // finished while the user was elsewhere is on screen when they are back.
  useVisibleInterval(
    refresh,
    !paused && hasInFlightScan(scans) ? HISTORY_POLL_MS : null,
  );

  return {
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
  };
}
