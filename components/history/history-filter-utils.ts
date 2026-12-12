import {
  scanRowState,
  type ScanRecord,
} from "@/components/history/history-types";
import {
  TARGET_TYPES,
  isTargetType,
  rowTypeKey,
  type RowWithType,
  type TargetType,
} from "@/components/scanner/target-type";

/**
 * Filtering and ordering for the history list.
 *
 * Split out of history-filters.tsx as plain .ts so it is importable from a
 * test: tsconfig sets "jsx": "preserve" for Next's own pipeline, which
 * vitest's transform cannot parse, so a .tsx module with real JSX in it
 * cannot be imported from a test at all. Same split as
 * components/host/danger-score-trend-utils.ts.
 *
 * These run over the rows the page already loaded, which the API caps.
 *
 * Search and tag are no longer only here: GET /api/v3/history takes `q` and
 * `tag` and applies both in SQL across the whole retention window
 * (AUDIT-014#qolf-01), so the page refetches on a debounce and this pass is
 * the instant local narrowing that happens while that request is in flight.
 * Keeping it means the two agree: it must stay a case-insensitive substring
 * match on the URL, which is what `url ILIKE '%q%'` does server-side.
 *
 * Severity, date and sort have no server side and really do only see the
 * loaded rows. The page says so above the list.
 */

export type HistorySeverityFilter = "any" | "critical" | "high" | "clean";
export type HistoryDateFilter = "any" | "7d" | "30d";
/** One known target type, "unclassified" (no type stored), or no filter. */
export type HistoryTypeFilter = "any" | "unclassified" | TargetType;
/** The filter's options in menu order. */
export const HISTORY_TYPE_FILTERS: readonly HistoryTypeFilter[] = [
  "any",
  ...TARGET_TYPES,
  "unclassified",
];
export type HistorySort =
  "newest" | "oldest" | "severity" | "findings" | "host";

export interface HistoryQuery {
  search: string;
  tag: string | null;
  severity: HistorySeverityFilter;
  date: HistoryDateFilter;
  type: HistoryTypeFilter;
  sort: HistorySort;
}

export const DEFAULT_HISTORY_QUERY: HistoryQuery = {
  search: "",
  tag: null,
  severity: "any",
  date: "any",
  type: "any",
  sort: "newest",
};

/**
 * Which `history` message names each option, written out so a search for the
 * key finds its user. The words are translated where the menus are drawn
 * (history-filters.tsx); these tables also say which URL values are valid.
 */
export const SEVERITY_FILTER_LABELS = {
  any: "severityFilterAny",
  critical: "severityFilterCritical",
  high: "severityFilterHigh",
  clean: "severityFilterClean",
} as const satisfies Record<HistorySeverityFilter, string>;

export const DATE_FILTER_LABELS = {
  any: "dateFilterAny",
  "7d": "dateFilter7d",
  "30d": "dateFilter30d",
} as const satisfies Record<HistoryDateFilter, string>;

export const SORT_LABELS = {
  newest: "sortNewest",
  oldest: "sortOldest",
  severity: "sortSeverity",
  findings: "sortFindings",
  host: "sortHost",
} as const satisfies Record<HistorySort, string>;

/**
 * The URL form of a history query. Only non-default values are written, so a
 * plain /history stays plain. `q` matches the API's own search parameter.
 *
 * The page number was already in the URL and these were not, so a reload, a
 * bookmark or a shared link kept ?page=2 and dropped the filters that page
 * belonged to: page 2 of the unfiltered list, with nothing saying so.
 */
export const HISTORY_QUERY_PARAMS = [
  "q",
  "tag",
  "severity",
  "date",
  "type",
  "sort",
] as const;

const MAX_SEARCH_CHARS = 200;

function oneOf<T extends string>(
  value: string | null,
  allowed: Record<T, string>,
  fallback: T,
): T {
  return value !== null && Object.hasOwn(allowed, value)
    ? (value as T)
    : fallback;
}

function readTypeFilter(value: string | null): HistoryTypeFilter {
  return value === "unclassified" || isTargetType(value) ? value : "any";
}

/** A query read from URL parameters; anything unrecognised is the default. */
export function historyQueryFromParams(
  get: (name: string) => string | null,
): HistoryQuery {
  return {
    search: (get("q") ?? "").slice(0, MAX_SEARCH_CHARS),
    tag: get("tag") || null,
    severity: oneOf(get("severity"), SEVERITY_FILTER_LABELS, "any"),
    date: oneOf(get("date"), DATE_FILTER_LABELS, "any"),
    type: readTypeFilter(get("type")),
    sort: oneOf(get("sort"), SORT_LABELS, "newest"),
  };
}

/** URL parameters for a query: null removes a parameter at its default. */
export function historyQueryToParams(
  query: HistoryQuery,
): Record<(typeof HISTORY_QUERY_PARAMS)[number], string | null> {
  return {
    q: query.search.trim() || null,
    tag: query.tag,
    severity: query.severity === "any" ? null : query.severity,
    date: query.date === "any" ? null : query.date,
    type: query.type === "any" ? null : query.type,
    sort: query.sort === "newest" ? null : query.sort,
  };
}

/** Equal for two queries that filter and order the same way. */
export function historyQueryKey(query: HistoryQuery): string {
  return JSON.stringify(historyQueryToParams(query));
}

const DAY_MS = 86_400_000;

function counts(scan: ScanRecord) {
  const s = scan.summary ?? {};
  return {
    critical: s.critical ?? 0,
    high: s.high ?? 0,
    medium: s.medium ?? 0,
    low: s.low ?? 0,
    info: s.info ?? 0,
  };
}

/**
 * A single number that orders scans worst-first without ever letting a pile of
 * lows outrank one critical: each severity gets its own decimal band, capped
 * at 999 so a run with a thousand info findings cannot bleed into the band
 * above it.
 */
export function severityRank(scan: ScanRecord): number {
  const c = counts(scan);
  const cap = (n: number) => Math.min(n, 999);
  return (
    cap(c.critical) * 1e12 +
    cap(c.high) * 1e9 +
    cap(c.medium) * 1e6 +
    cap(c.low) * 1e3 +
    cap(c.info)
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function matchesSeverity(
  scan: ScanRecord,
  severity: HistorySeverityFilter,
): boolean {
  if (severity === "any") return true;
  const c = counts(scan);
  if (severity === "critical") return c.critical > 0;
  if (severity === "high") return c.critical > 0 || c.high > 0;
  // "Clean" means nothing actionable came back. Info findings are
  // observations, not problems, so a scan with only those still counts.
  // A scan that is running, failed, was cancelled or only partly checked has
  // nothing in its summary either, and used to land under Clean for it.
  const state = scanRowState(scan);
  if (state !== "clean" && state !== "findings") return false;
  if (scan.incomplete) return false;
  return c.critical === 0 && c.high === 0 && c.medium === 0 && c.low === 0;
}

function matchesType(scan: ScanRecord & RowWithType, type: HistoryTypeFilter) {
  if (type === "any") return true;
  const key = rowTypeKey(scan);
  return type === "unclassified" ? key === null : key === type;
}

function matchesDate(
  scan: ScanRecord,
  date: HistoryDateFilter,
  now: number,
): boolean {
  if (date === "any") return true;
  const at = new Date(scan.scannedAt).getTime();
  // An unparseable timestamp is kept rather than silently dropped: hiding a
  // row because its date could not be read is the failure mode that makes a
  // user think a scan was deleted.
  if (Number.isNaN(at)) return true;
  const windowDays = date === "7d" ? 7 : 30;
  return now - at <= windowDays * DAY_MS;
}

export function filterHistory(
  scans: ScanRecord[],
  query: HistoryQuery,
  now: number = Date.now(),
): ScanRecord[] {
  const search = query.search.trim().toLowerCase();
  const filtered = scans.filter((scan) => {
    if (search && !scan.url.toLowerCase().includes(search)) return false;
    if (query.tag && !(scan.tags?.some((t) => t.tag === query.tag) ?? false)) {
      return false;
    }
    if (!matchesSeverity(scan, query.severity)) return false;
    if (!matchesDate(scan, query.date, now)) return false;
    if (!matchesType(scan, query.type)) return false;
    return true;
  });

  // Copied before sorting: the array handed in is the page's own state and
  // sorting in place would mutate it.
  const sorted = [...filtered];
  switch (query.sort) {
    case "oldest":
      sorted.sort(
        (a, b) =>
          new Date(a.scannedAt).getTime() - new Date(b.scannedAt).getTime(),
      );
      break;
    case "severity":
      sorted.sort((a, b) => severityRank(b) - severityRank(a));
      break;
    case "findings":
      sorted.sort((a, b) => (b.findingsCount ?? 0) - (a.findingsCount ?? 0));
      break;
    case "host":
      sorted.sort((a, b) =>
        hostOf(a.url).localeCompare(hostOf(b.url), undefined, {
          sensitivity: "base",
        }),
      );
      break;
    default:
      sorted.sort(
        (a, b) =>
          new Date(b.scannedAt).getTime() - new Date(a.scannedAt).getTime(),
      );
  }
  return sorted;
}

/** How many non-default filters are on, for the mobile trigger's badge. */
export function activeFilterCount(query: HistoryQuery): number {
  let n = 0;
  if (query.search.trim()) n++;
  if (query.tag) n++;
  if (query.severity !== "any") n++;
  if (query.date !== "any") n++;
  if (query.type !== "any") n++;
  return n;
}
