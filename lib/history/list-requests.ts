/**
 * The request bookkeeping behind the History and Assets lists, as plain
 * functions so the ordering rules can be tested without rendering a page.
 *
 * Both pages fetched with an unguarded `await fetch` followed by setState, so
 * whichever response landed last won: a slow answer for "a" overwrote the
 * answer for "ab", an older "Load older" page was appended under a different
 * search, and an /assets scope switch could show the scope the user had left.
 */

import type { ScanRecord } from "@/components/history/history-types";

export interface RequestTicket {
  /** Passed to fetch so a superseded request is cancelled on the wire too. */
  signal: AbortSignal;
  /** False once any later request has started. Check it before applying. */
  isCurrent: () => boolean;
}

export interface RequestGate {
  /** Start a request. Every earlier one is aborted and stops being current. */
  begin: () => RequestTicket;
  /**
   * How many requests have started. A background refresh that must not cancel
   * a user's request records this before it starts and applies its answer
   * only if it is unchanged.
   */
  generation: () => number;
  /** Abort what is in flight, for unmount. */
  cancel: () => void;
}

export function createRequestGate(): RequestGate {
  let generation = 0;
  let controller: AbortController | null = null;
  return {
    begin() {
      controller?.abort();
      const mine = new AbortController();
      controller = mine;
      const ticket = ++generation;
      return {
        signal: mine.signal,
        isCurrent: () => ticket === generation,
      };
    },
    generation: () => generation,
    cancel() {
      controller?.abort();
      controller = null;
      generation++;
    },
  };
}

/** A fetch rejected because we aborted it, which is not an error to report. */
export function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

export interface HistoryPage {
  rows: ScanRecord[];
  truncated: boolean;
  total: number;
  matched: number;
}

/**
 * One GET /history body (v4: camelCase rows). Older responses (a cached deploy mid-rollout)
 * carry no `matched`, so it falls back to the account total rather than to 0,
 * which would render "showing N of 0" over a full list.
 */
export function parseHistoryPage(data: unknown): HistoryPage {
  const body = (data ?? {}) as Record<string, unknown>;
  const rows = Array.isArray(body.scans) ? (body.scans as ScanRecord[]) : [];
  const total = typeof body.total === "number" ? body.total : rows.length;
  return {
    rows,
    truncated: body.truncated === true,
    total,
    matched: typeof body.matched === "number" ? body.matched : total,
  };
}

/**
 * How long a row may stay pending or running before the list stops waiting for
 * it. A scan that died after its row was inserted (the scan route says so
 * itself) stays 'pending' forever, and polling for it would be a request every
 * few seconds for as long as the tab is open.
 */
export const IN_FLIGHT_GIVE_UP_MS = 30 * 60_000;

/** A scan the server is still working on: its row is not a result yet. */
export function isInFlight(
  scan: Pick<ScanRecord, "status" | "scannedAt">,
  now: number = Date.now(),
): boolean {
  if (scan.status !== "pending" && scan.status !== "running") return false;
  const at = new Date(scan.scannedAt).getTime();
  return Number.isNaN(at) || now - at < IN_FLIGHT_GIVE_UP_MS;
}

export function hasInFlightScan(
  scans: ScanRecord[],
  now: number = Date.now(),
): boolean {
  return scans.some((scan) => isInFlight(scan, now));
}

/**
 * Fold a refresh of page one into the rows already loaded. Rows the user
 * loaded with "Load older" stay, a row the refresh knows is replaced by the
 * fresh copy (that is how running becomes completed), and a row the list has
 * never seen (a rescan that started elsewhere) goes on the front.
 */
export function mergeRefreshedRows(
  prev: ScanRecord[],
  fresh: ScanRecord[],
): ScanRecord[] {
  const byId = new Map(fresh.map((row) => [row.id, row]));
  const known = new Set(prev.map((row) => row.id));
  const added = fresh.filter((row) => !known.has(row.id));
  return [...added, ...prev.map((row) => byId.get(row.id) ?? row)];
}

/** Rows from a "Load older" page, minus any the list already holds. */
export function appendOlderRows(
  prev: ScanRecord[],
  older: ScanRecord[],
): ScanRecord[] {
  const known = new Set(prev.map((row) => row.id));
  return [...prev, ...older.filter((row) => !known.has(row.id))];
}
