/**
 * The findings list's data rules, as plain functions.
 *
 * Pulled out of results-list.tsx like ./finding-search and ./finding-selection
 * were: the filter and the sort run over every finding on every keystroke of
 * the search box (through useDeferredValue), and the row props decide which
 * rows React can skip. Both are worth testing without rendering a list.
 */
import type { Severity, Vulnerability, Category } from "@/lib/scanner/types";
import type { FindingRemediation } from "@/lib/scanner/remediation";
import { SEVERITY_PRIORITY } from "@/lib/config/client-constants";
import { LEGACY_CONFIDENCE, confidenceLabel } from "@/lib/scanner/confidence";
import { findingMatchesQuery } from "./finding-search";

/**
 * How many rows are drawn before "Show more". A scan with a few thousand
 * findings (a crawl, a repo) used to mount every row at once; each row is a
 * dozen elements, so past a few hundred the first paint and every filter change
 * cost more than anyone reads. Search and the severity strip still reach all of
 * them, since they filter the full list first.
 */
export const FINDING_ROW_CAP = 300;

/** ?fconf=: "high" keeps high confidence only, "medium" drops the low ones. */
export type ConfidenceFilter = "all" | "high" | "medium";

/** A hand-edited ?fconf= that names nothing known means no filter, never an empty list. */
export function parseConfidenceFilter(raw: string): ConfidenceFilter {
  return raw === "high" || raw === "medium" ? raw : "all";
}

/** ?fsort=confidence puts the surest findings first. Anything else is the severity order. */
export type FindingSortBy = "severity" | "confidence";

/**
 * The confidence a row is judged by. A finding stored before the engine wrote
 * one counts at the same default the grade uses, so old scans stay quiet
 * rather than filling with "low confidence" labels.
 */
export function shownConfidence(finding: Pick<Vulnerability, "confidence">) {
  return finding.confidence ?? LEGACY_CONFIDENCE;
}

export function matchesConfidenceFilter(
  finding: Pick<Vulnerability, "confidence">,
  filter: ConfidenceFilter,
): boolean {
  if (filter === "all") return true;
  const label = confidenceLabel(shownConfidence(finding));
  return filter === "high" ? label === "high" : label !== "low";
}

export interface FindingFilters {
  severities: ReadonlySet<Severity>;
  category: Category | "all";
  query: string;
  /** Puts a check's title into the reader's language, so search finds it. */
  inWords?: (english: string) => string;
  /** Only findings whose id is in `newIds`. */
  newOnly: boolean;
  newIds: ReadonlySet<string>;
  sortAsc: boolean;
  confidence?: ConfidenceFilter;
  sortBy?: FindingSortBy;
}

/**
 * The visible findings, in display order. Pure over its inputs, so the
 * deferred search value can be passed in `query` without the caller caring
 * which render it came from.
 */
export function filterFindings(
  findings: readonly Vulnerability[],
  filters: FindingFilters,
): Vulnerability[] {
  let result = findings.filter((f) => filters.severities.has(f.severity));
  if (filters.category !== "all") {
    result = result.filter((f) => f.category === filters.category);
  }
  if (filters.newOnly) {
    result = result.filter((f) => filters.newIds.has(f.id));
  }
  if (filters.confidence && filters.confidence !== "all") {
    const wanted = filters.confidence;
    result = result.filter((f) => matchesConfidenceFilter(f, wanted));
  }
  if (filters.query.trim()) {
    // The predicate (title, description, check id, category key and label)
    // lives in ./finding-search so it can be tested without a DOM.
    result = result.filter((f) =>
      findingMatchesQuery(f, filters.query, filters.inWords),
    );
  }
  const { sortAsc } = filters;
  const byConfidence = filters.sortBy === "confidence";
  return [...result].sort((a, b) => {
    // A finding the owner marked a false positive is already excluded from
    // the summary counts and the danger score server-side
    // (lib/scanner/recompute-scan-score.ts), so leaving it ranked among the
    // live findings made the card and this list contradict each other. It
    // sorts last instead of being hidden: the verdict is triage, not a
    // delete, and a finding that vanished would leave no way to undo it.
    if (Boolean(a.suppressed) !== Boolean(b.suppressed)) {
      return a.suppressed ? 1 : -1;
    }
    if (byConfidence) {
      const gap = shownConfidence(b) - shownConfidence(a);
      if (gap !== 0) return gap;
    }
    const orderA = SEVERITY_PRIORITY[a.severity] ?? 0;
    const orderB = SEVERITY_PRIORITY[b.severity] ?? 0;
    if (orderA !== orderB) return sortAsc ? orderA - orderB : orderB - orderA;

    // Within a severity band, rank by how exploitable the issue actually
    // is. The scanner already computes all three of these signals and the
    // list previously ignored every one of them, falling straight through
    // to an alphabetical tie-break: a CVE under active exploitation sorted
    // no higher than a theoretical one with a similar title. A security
    // report's job is to say what to fix first, so order by:
    //   1. presence in CISA KEV (known exploited in the wild)
    //   2. EPSS (probability of exploitation in the next 30 days)
    //   3. CVSS base score
    // and only then by title, so the order stays stable when nothing
    // distinguishes two findings.
    const kevA = a.inKev ? 1 : 0;
    const kevB = b.inKev ? 1 : 0;
    if (kevA !== kevB) return kevB - kevA;

    const epssA = a.epssScore ?? -1;
    const epssB = b.epssScore ?? -1;
    if (epssA !== epssB) return epssB - epssA;

    const cvssA = a.cvssScore ?? -1;
    const cvssB = b.cvssScore ?? -1;
    if (cvssA !== cvssB) return cvssB - cvssA;

    return a.title.localeCompare(b.title);
  });
}

export interface FindingGroup {
  severity: Severity | null;
  items: Vulnerability[];
}

export interface CappedGroup extends FindingGroup {
  /** How many findings the group holds, drawn or not. */
  total: number;
}

/**
 * The groups cut down to the first `limit` rows in display order. `hidden` is
 * how many the cut left out, for the "Show more" button.
 */
export function capGroups(
  groups: readonly FindingGroup[],
  limit: number,
): { groups: CappedGroup[]; hidden: number } {
  let left = limit;
  let hidden = 0;
  const kept: CappedGroup[] = [];
  for (const group of groups) {
    const total = group.items.length;
    if (left <= 0) {
      hidden += total;
      continue;
    }
    if (total <= left) {
      kept.push({ ...group, total });
      left -= total;
      continue;
    }
    kept.push({ ...group, items: group.items.slice(0, left), total });
    hidden += group.items.length - left;
    left = 0;
  }
  return { groups: kept, hidden };
}

/** What one row is given. Every field is a primitive or a reference that only
 *  changes when this row's own data does, which is what lets React.memo skip
 *  the rest of the list when one row is selected. */
export interface FindingRowData {
  issue: Vulnerability;
  showSeverity: boolean;
  selectable: boolean;
  selected: boolean | undefined;
  remediation: FindingRemediation | null;
  isNew: boolean;
}

export interface FindingRowContext {
  showSeverity: boolean;
  /** Bulk-select mode is on (owner scan, "Select" pressed). */
  selectMode: boolean;
  selected: ReadonlySet<string>;
  /** Remediation set by a bulk change in this session; a null value is "open". */
  overlay: ReadonlyMap<string, FindingRemediation | null>;
  newIds: ReadonlySet<string>;
}

/**
 * The data for one row. `selected` is passed per row (a boolean) rather than
 * the whole set, so toggling one finding changes one row's props.
 */
export function findingRowData(
  issue: Vulnerability,
  ctx: FindingRowContext,
): FindingRowData {
  return {
    issue,
    showSeverity: ctx.showSeverity,
    selectable: ctx.selectMode,
    selected: ctx.selectMode ? ctx.selected.has(issue.id) : undefined,
    // The remediation a row should show: a local bulk overlay wins over the
    // server-attached value so badges update the instant a bulk change applies.
    remediation: ctx.overlay.has(issue.id)
      ? (ctx.overlay.get(issue.id) ?? null)
      : (issue.remediation ?? null),
    isNew: ctx.newIds.has(issue.id),
  };
}
