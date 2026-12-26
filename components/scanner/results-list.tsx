"use client";

import {
  memo,
  useState,
  useMemo,
  useEffect,
  useCallback,
  useDeferredValue,
  useId,
  useRef,
} from "react";
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  Search,
  X,
  Rows3,
  List,
  ListChecks,
  BotMessageSquare,
  Check,
  CircleHelp,
  FileCode2,
} from "lucide-react";
import { jumpTo } from "@/lib/hooks/use-view-scroll";
import { useSeverityLabel } from "@/lib/i18n/severity-hooks";
import {
  SEVERITY_ORDER,
  SEVERITY_TONE,
} from "@/components/scanner/severity-badge";
import type { Severity, Vulnerability, Category } from "@/lib/scanner/types";
import {
  REMEDIATION_BADGE,
  REMEDIATION_STATUSES,
  type RemediationStatus,
  type FindingRemediation,
} from "@/lib/scanner/remediation";
import { findingLocationLabel } from "@/lib/scanner/finding-display";
import { confidenceLabel } from "@/lib/scanner/confidence";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/ui/utils";
import { tourAnchor } from "@/lib/tour/anchors";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/empty-state";
import { API } from "@/lib/config/client-constants";
import { useCategoryLabel } from "./use-category-label";
import { useRemediationLabel } from "./issue-detail";
import { pruneSelectionToVisible } from "./finding-selection";
import {
  FINDING_ROW_CAP,
  capGroups,
  filterFindings,
  findingRowData,
  matchesConfidenceFilter,
  parseConfidenceFilter,
  shownConfidence,
  type ConfidenceFilter,
  type FindingRowData,
} from "./finding-list";
import { ConfidenceChip } from "./confidence-reasons";
import { InstanceCheckLabel } from "./instance-check-label";
import {
  findingJustClosed,
  focusFindingRow,
  rememberOpenedFinding,
  takeFindingToRefocus,
} from "./finding-focus";
import {
  getQueryParam,
  setQueryParam,
  useQueryParam,
  QUERY_CHANGE_EVENT,
  LOCATION_CHANGE_EVENT,
} from "@/lib/ui/url-state";
import { InlineAlert } from "@/components/shared/inline-alert";
import { EditDialog } from "@/components/shared/edit-dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { useTeammates, type Teammate } from "./use-teammates";
import { useCheckText } from "@/components/scanner/use-check-text";

/** Query param that mirrors the selected finding, e.g. ?finding=missing-csp-header. */
const FINDING_QUERY_PARAM = "finding";

/**
 * Filter state, mirrored into the URL so Back and a shared link both work.
 *
 * Every name carries an f prefix. They were q, sev, cat, sort and group, and
 * the History page lists scans with its own ?q= beside ?scan=, so opening a
 * scan from a searched history filtered the findings by the scan search and
 * showed an empty list. A page that shares the URL with this list must not be
 * able to name one of its params.
 */
export const FINDINGS_PARAMS = {
  severity: "fsev",
  category: "fcat",
  sort: "fsort",
  group: "fgroup",
  search: "fq",
  newOnly: "fnew",
  confidence: "fconf",
} as const;
const SEV_QUERY_PARAM = FINDINGS_PARAMS.severity;
const CAT_QUERY_PARAM = FINDINGS_PARAMS.category;
const SORT_QUERY_PARAM = FINDINGS_PARAMS.sort;
const GROUP_QUERY_PARAM = FINDINGS_PARAMS.group;
const SEARCH_QUERY_PARAM = FINDINGS_PARAMS.search;
const NEW_QUERY_PARAM = FINDINGS_PARAMS.newOnly;
const CONFIDENCE_QUERY_PARAM = FINDINGS_PARAMS.confidence;

/**
 * Where the list was scrolled to when a finding was opened. IssueDetail
 * scrolls to its own top on open (a separate, correct fix), but coming
 * back should land where you left off in the list rather than snapping to
 * its top every time -- this is what makes that possible across the
 * unmount/remount the dashboard and history pages do when swapping list
 * and detail views.
 *
 * Module-level (not component state) because it has to survive the
 * unmount, which also means it outlives any single scan's ResultsList
 * instance -- this same module is shared by every scan the tab ever
 * renders. savedListKey guards against restoring a scroll position saved
 * against a *different* scan's (or a different filtered view's) findings:
 * without it, opening a finding once and then looking at a shorter,
 * unrelated scan's results later would replay that old pixel offset,
 * clamp to the new page's max scroll, and land the new list at the
 * bottom instead of the top.
 */
let savedListScrollY = 0;
let savedListKey: string | null = null;

function listKey(findings: Vulnerability[]): string {
  return `${findings.length}:${findings[0]?.id ?? ""}`;
}

const AI_VERDICT: Record<
  NonNullable<Vulnerability["aiVerdict"]>,
  { labelKey: string; chip: string; icon: typeof Check }
> = {
  confirmed: {
    labelKey: "rlAiConfirmed",
    chip: "bg-primary/10 text-primary border-primary/20",
    icon: Check,
  },
  possible_fp: {
    labelKey: "rlAiPossibleFp",
    chip: "bg-muted text-muted-foreground border-border",
    icon: CircleHelp,
  },
  uncertain: {
    labelKey: "rlAiUnverified",
    chip: "bg-muted text-muted-foreground border-border",
    icon: CircleHelp,
  },
};

/** The `result` message for each non-open status's compact list badge. */
const BADGE_LABEL_KEY = {
  in_progress: "remInProgress",
  fixed: "remFixed",
  accepted_risk: "rlBadgeAccepted",
  wont_fix: "remWontFix",
} as const;

const FOCUS_RING =
  "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";

/** What the bulk dialog sets on every selected finding. */
export interface BulkRemediationDraft {
  status: RemediationStatus;
  assignee: string;
  dueAt: string;
}

export const BULK_DEFAULT_STATUS: RemediationStatus = "in_progress";

/** The bulk POST body for the given finding ids. */
export function bulkRemediationBody(
  ids: string[],
  scanUrl: string,
  draft: BulkRemediationDraft,
) {
  const body: {
    items: { findingId: string; findingUrl: string }[];
    status: RemediationStatus;
    assignee?: string;
    dueAt?: string;
  } = {
    items: ids.map((id) => ({ findingId: id, findingUrl: scanUrl })),
    status: draft.status,
  };
  // Only send assignee/dueAt when actually set, so the bulk change leaves
  // per-finding values it wasn't meant to touch alone (the server treats an
  // absent field as "keep existing"). Open has neither field: it clears both.
  if (draft.status !== "open") {
    if (draft.assignee.trim()) body.assignee = draft.assignee.trim();
    if (draft.dueAt) body.dueAt = draft.dueAt;
  }
  return body;
}

/** True when the server took the change. A dropped connection is a failure
 *  like any other, so the dialog stays open with the choice still in it. */
export async function postBulkRemediation(
  ids: string[],
  scanUrl: string,
  draft: BulkRemediationDraft,
): Promise<boolean> {
  try {
    const res = await fetch(API.SCAN_REMEDIATION_BULK, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(bulkRemediationBody(ids, scanUrl, draft)),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function bulkDraftDirty(draft: BulkRemediationDraft): boolean {
  return (
    draft.status !== BULK_DEFAULT_STATUS ||
    draft.assignee.trim() !== "" ||
    draft.dueAt !== ""
  );
}

interface ResultsListProps {
  findings: Vulnerability[];
  /** Ids of findings that were not in the previous scan of this site
   *  (result_meta.diffAgainst.newIds). Draws a New pill on those rows and offers
   *  "Show only new". Omitted on views with no previous scan to compare to. */
  newIds?: readonly string[];
  onSelectIssue: (issue: Vulnerability) => void;
  /** The scanned URL. When provided (the owner's own scan view) it turns on
   *  the multi-select bulk remediation bar; omitted on demo / public / repo
   *  views, which have no per-user remediation to set. */
  scanUrl?: string;
  /**
   * "none" leaves the severity tiles out: the verdict card above already shows
   * the counts and filters through the same ?fsev= param, and showing them a
   * second time is the duplication the result refresh removed. The default
   * keeps the tiles for a list that has no verdict card over it (a repo scan).
   */
  severityFilter?: "tiles" | "none";
}

/**
 * The search box and everything that changes on a keystroke. It owns the typed
 * text, so a keystroke re-renders this input and nothing else: the list around
 * it only hears about the query when the debounced write lands in the URL.
 * While the state lived in ResultsList, every character re-rendered every row.
 */
function FindingSearchBox({
  query,
  onQueryChange,
}: {
  /** The query as the URL has it. */
  query: string;
  /** Writes the query to the URL; null removes the param. */
  onQueryChange: (value: string | null) => void;
}) {
  const t = useTranslations("result");
  // The box types into local state and lands in the URL on a short delay.
  // Writing the param per keystroke would be one history.replaceState per
  // character, which Safari rate-limits (roughly 100 calls per 30 seconds) and
  // then starts dropping, so a fast typist would lose the tail of their query
  // from the URL. Filtering still reads the param, so this only affects when
  // the URL catches up, not what the list shows.
  const [searchInput, setSearchInput] = useState(query);
  // Mirrors searchInput for the param-sync effect below, which has to run when
  // the URL changes and not on every keystroke. Written in an effect that is
  // declared before that one, so it is current by the time that one reads it.
  const searchInputRef = useRef(searchInput);
  useEffect(() => {
    searchInputRef.current = searchInput;
  }, [searchInput]);

  // Debounced write of the typed query. Clearing the box or restoring a
  // filter from history goes through the clear button and the param sync
  // below instead, so this only ever runs behind live typing.
  useEffect(() => {
    if (searchInput === query) return;
    const timer = setTimeout(() => onQueryChange(searchInput || null), 250);
    return () => clearTimeout(timer);
  }, [searchInput, query, onQueryChange]);

  // A Back/Forward, a shared link or "Reset filters" changes the param without
  // going through the box: mirror it back so the input never disagrees with
  // what is filtered.
  useEffect(() => {
    if (query !== searchInputRef.current) {
      setSearchInput(query);
    }
  }, [query]);

  return (
    <div className="relative min-w-0 basis-full sm:flex-1 sm:basis-48">
      <Search
        aria-hidden
        className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none"
      />
      <input
        {...tourAnchor("findingSearch")}
        type="search"
        placeholder={t("rlSearchPlaceholder")}
        value={searchInput}
        onChange={(e) => setSearchInput(e.target.value)}
        aria-label={t("rlSearchAria")}
        className={cn(
          "w-full h-9 pl-9 pr-9 rounded-md border border-border bg-card text-base sm:text-sm text-foreground text-ellipsis placeholder:text-muted-foreground",
          "focus-visible:outline-hidden focus-visible:border-foreground/35",
        )}
      />
      {searchInput && (
        <button
          type="button"
          onClick={() => {
            setSearchInput("");
            onQueryChange(null);
          }}
          aria-label={t("rlClearFilter")}
          className={cn(
            // Same trick as components/scanner/inline-auth-form.tsx: the
            // after: overlay widens the tap area to 44px without growing
            // the 24px icon box, which has to stay inside the h-9 field.
            "absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors after:absolute after:-inset-2.5 hover:bg-muted hover:text-foreground",
            FOCUS_RING,
          )}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

export function ResultsList({
  findings,
  newIds: newIdList,
  onSelectIssue,
  scanUrl,
  severityFilter = "tiles",
}: ResultsListProps) {
  const t = useTranslations("result");
  const checkText = useCheckText();
  const severityLabel = useSeverityLabel();
  const categoryLabel = useCategoryLabel();
  // Every filter is URL-backed. They used to be plain useState, and selecting
  // a finding swaps this whole list out for IssueDetail on both host pages, so
  // pressing Back remounted ResultsList with every filter reset to its default
  // while the scroll position was faithfully restored: you landed at an
  // arbitrary offset in a longer list, on every single finding. Params are
  // written with { replace: true } so changing a filter does not pile up
  // history entries; only the ?finding= param pushes, which is what makes Back
  // mean "close this finding". Each param is omitted at its default value, so
  // a clean scan URL stays clean and a filtered view is linkable.
  const [sevParam] = useQueryParam(SEV_QUERY_PARAM, "");
  const [catParam] = useQueryParam(CAT_QUERY_PARAM, "all");
  const [sortParam] = useQueryParam<string>(SORT_QUERY_PARAM, "");
  const [groupParam] = useQueryParam<string>(GROUP_QUERY_PARAM, "");
  const [searchQuery] = useQueryParam<string>(SEARCH_QUERY_PARAM, "");
  const [newOnlyParam] = useQueryParam<string>(NEW_QUERY_PARAM, "");
  const [confParam] = useQueryParam<string>(CONFIDENCE_QUERY_PARAM, "");
  // Filtering reads the deferred value: the URL is updated once the typist
  // pauses, and React then renders the new filter at low priority, so a long
  // list never holds the input up.
  const deferredQuery = useDeferredValue(searchQuery);

  const activeSeverities = useMemo(() => {
    const wanted = sevParam
      .split(",")
      .map((s) => s.trim())
      .filter((s): s is Severity =>
        (SEVERITY_ORDER as readonly string[]).includes(s),
      );
    // An empty or unparseable value means "everything", never "nothing":
    // a hand-edited URL must not be able to hide the whole report.
    return wanted.length > 0 ? new Set(wanted) : new Set(SEVERITY_ORDER);
  }, [sevParam]);
  const activeCategory = catParam as Category | "all";
  const sortAsc = sortParam === "asc";
  const sortBy = sortParam === "confidence" ? "confidence" : "severity";
  const confidence = parseConfidenceFilter(confParam);
  const grouped = groupParam !== "flat";

  const setFilterParam = useCallback((name: string, value: string | null) => {
    setQueryParam(name, value, { replace: true });
  }, []);
  const setSearchQuery = useCallback(
    (value: string | null) => setFilterParam(SEARCH_QUERY_PARAM, value),
    [setFilterParam],
  );
  const setActiveCategory = useCallback(
    (value: Category | "all") =>
      setFilterParam(CAT_QUERY_PARAM, value === "all" ? null : value),
    [setFilterParam],
  );
  const setActiveSeverities = useCallback(
    (next: Set<Severity>) =>
      setFilterParam(
        SEV_QUERY_PARAM,
        next.size === SEVERITY_ORDER.length
          ? null
          : SEVERITY_ORDER.filter((s) => next.has(s)).join(","),
      ),
    [setFilterParam],
  );
  const setSortAsc = useCallback(
    (asc: boolean) => setFilterParam(SORT_QUERY_PARAM, asc ? "asc" : null),
    [setFilterParam],
  );
  const setSortBy = useCallback(
    (by: "severity" | "confidence") =>
      setFilterParam(
        SORT_QUERY_PARAM,
        by === "confidence" ? "confidence" : null,
      ),
    [setFilterParam],
  );
  const setConfidence = useCallback(
    (value: ConfidenceFilter) =>
      setFilterParam(CONFIDENCE_QUERY_PARAM, value === "all" ? null : value),
    [setFilterParam],
  );
  const setGrouped = useCallback(
    (on: boolean) => setFilterParam(GROUP_QUERY_PARAM, on ? null : "flat"),
    [setFilterParam],
  );
  const newIds = useMemo(() => new Set(newIdList ?? []), [newIdList]);
  const newCount = useMemo(
    () => findings.filter((f) => newIds.has(f.id)).length,
    [findings, newIds],
  );
  // Only on when there is something to narrow to: a hand-edited ?fnew=1 on a
  // scan with no previous scan must not blank the list.
  const newOnly = newOnlyParam === "1" && newCount > 0;
  const setNewOnly = useCallback(
    (on: boolean) => setFilterParam(NEW_QUERY_PARAM, on ? "1" : null),
    [setFilterParam],
  );
  // How many rows are drawn. Grows by a page each "Show more".
  const [rowLimit, setRowLimit] = useState(FINDING_ROW_CAP);

  // Bulk remediation (owner scan only). `selected` holds finding ids; `overlay`
  // lets a bulk change repaint row badges immediately without a parent refetch
  // (effective remediation = overlay value if present, else the finding's
  // server-attached one; a null overlay value means "cleared to open").
  const selectable = Boolean(scanUrl);
  // Selection is opt-in: the list stays clean (no checkboxes) until the owner
  // turns on "Select". Only then do row checkboxes and the bulk bar appear.
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [overlay, setOverlay] = useState<
    Map<string, FindingRemediation | null>
  >(new Map());
  const [bulkOpen, setBulkOpen] = useState(false);
  const teammates = useTeammates();
  // The bar unmounts when a bulk change clears the selection, taking the
  // "Set status" button that opened the dialog with it, so focus goes back to
  // the Select toggle instead of being dropped on <body>.
  const selectToggleRef = useRef<HTMLButtonElement>(null);
  const showCheckboxes = selectable && selectMode;

  function exitSelectMode() {
    setSelectMode(false);
    clearSelection();
  }

  // Stable, because it is every row's onSelect in select mode and a changing
  // function would re-render every row on each toggle.
  const toggleSelectIssue = useCallback((issue: Vulnerability) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(issue.id)) next.delete(issue.id);
      else next.add(issue.id);
      return next;
    });
  }, []);

  function clearSelection() {
    setSelected(new Set());
  }

  async function applyBulk(
    draft: BulkRemediationDraft,
  ): Promise<string | null> {
    if (!scanUrl || visibleSelected.size === 0) return t("rlBulkFailed");
    const ids = [...visibleSelected];
    if (!(await postBulkRemediation(ids, scanUrl, draft))) {
      return t("rlBulkFailed");
    }
    const assignee = draft.assignee.trim();

    // Repaint the affected rows locally (no parent refetch needed).
    setOverlay((prev) => {
      const next = new Map(prev);
      for (const id of ids) {
        if (draft.status === "open") {
          next.set(id, null);
        } else {
          const base = next.has(id)
            ? next.get(id)
            : findings.find((f) => f.id === id)?.remediation;
          next.set(id, {
            status: draft.status,
            note: base?.note ?? null,
            assignee: assignee || base?.assignee || null,
            dueAt: draft.dueAt || base?.dueAt || null,
          });
        }
      }
      return next;
    });
    clearSelection();
    return null;
  }

  // The newest findings and handler, read by callbacks that must keep one
  // identity for the life of the list (see handleSelectIssue).
  const latest = useRef({ findings, onSelectIssue });
  useEffect(() => {
    latest.current = { findings, onSelectIssue };
  }, [findings, onSelectIssue]);

  // Deep-linkable selection: the list itself is only ever mounted while no
  // finding is selected (the dashboard and history pages both swap it out
  // for IssueDetail once onSelectIssue fires), so this is the one place
  // that can notice a ?finding=<id> already in the URL - on first mount
  // (page load or refresh) and on every later change (back/forward, or
  // another tab writing the same URL) - and re-select it without either
  // page needing its own copy of this lookup.
  const selectFromUrl = useCallback(() => {
    const id = getQueryParam(FINDING_QUERY_PARAM);
    if (!id) return;
    const match = findings.find((f) => f.id === id);
    if (match) onSelectIssue(match);
  }, [findings, onSelectIssue]);

  useEffect(() => {
    selectFromUrl();
    const onQueryChange = (e: Event) => {
      const detail = (e as CustomEvent<{ key: string }>).detail;
      if (detail.key === FINDING_QUERY_PARAM) selectFromUrl();
    };
    window.addEventListener(QUERY_CHANGE_EVENT, onQueryChange);
    window.addEventListener(LOCATION_CHANGE_EVENT, selectFromUrl);
    window.addEventListener("popstate", selectFromUrl);
    return () => {
      window.removeEventListener(QUERY_CHANGE_EVENT, onQueryChange);
      window.removeEventListener(LOCATION_CHANGE_EVENT, selectFromUrl);
      window.removeEventListener("popstate", selectFromUrl);
    };
  }, [selectFromUrl]);

  // Restores the scroll position saved in handleSelectIssue below, the
  // moment this list reappears after IssueDetail's onBack unmounts it --
  // but only when it's the same findings list that scroll was saved
  // against (see savedListKey's comment above). A list that mounts for any
  // other reason starts where its page does: the same scan opened again, or a
  // crawl that finished, is a new visit.
  useEffect(() => {
    const sameList = savedListKey === listKey(findings);
    if (savedListScrollY > 0 && sameList && findingJustClosed()) {
      jumpTo(savedListScrollY);
    }
    // And focus, which went to <body> when the opened row unmounted. Only when
    // this list is replacing a finding that just closed, so a list that mounts
    // for any other reason keeps the focus it was given. The row can be gone
    // if a filter hid it, and then there is nothing to put focus on.
    const reopened = takeFindingToRefocus();
    if (reopened && sameList) focusFindingRow(document, reopened);
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // One identity for the life of the list: it is every row's onSelect, and a
  // new function per render would defeat the memo on FindingRow.
  const handleSelectIssue = useCallback((issue: Vulnerability) => {
    const current = latest.current;
    savedListScrollY = window.scrollY;
    savedListKey = listKey(current.findings);
    rememberOpenedFinding(issue.id);
    setQueryParam(FINDING_QUERY_PARAM, issue.id);
    current.onSelectIssue(issue);
  }, []);

  const severityCounts = useMemo(() => {
    const counts = {
      critical: 0,
      high: 0,
      medium: 0,
      low: 0,
      info: 0,
    } as Record<Severity, number>;
    for (const f of findings)
      counts[f.severity] = (counts[f.severity] || 0) + 1;
    return counts;
  }, [findings]);

  const categoryCounts = useMemo(() => {
    const counts = new Map<Category, number>();
    for (const f of findings)
      counts.set(f.category, (counts.get(f.category) || 0) + 1);
    return counts;
  }, [findings]);

  // The confidence control only appears when a finding is not high confidence:
  // with nothing to separate, a filter and a sort would be two dead buttons.
  const confidenceCounts = useMemo(() => {
    let high = 0;
    for (const f of findings) {
      if (matchesConfidenceFilter(f, "high")) high++;
    }
    return {
      high,
      medium: findings.filter((f) => matchesConfidenceFilter(f, "medium"))
        .length,
    };
  }, [findings]);
  const hasConfidenceSpread = confidenceCounts.high < findings.length;
  const showSeverityTiles = severityFilter === "tiles";
  const confidenceBarShown =
    hasConfidenceSpread || confidence !== "all" || sortBy === "confidence";

  const aiCounts = useMemo(() => {
    let verified = 0;
    let falsePositive = 0;
    for (const f of findings) {
      if (f.aiVerdict) verified++;
      if (f.aiVerdict === "possible_fp") falsePositive++;
    }
    return { verified, falsePositive };
  }, [findings]);

  function toggleSeverity(severity: Severity) {
    const next = new Set(activeSeverities);
    if (next.has(severity)) {
      // Never let the last severity be turned off: an empty filter set is a
      // blank report with no obvious way back.
      if (next.size > 1) next.delete(severity);
    } else {
      next.add(severity);
    }
    setActiveSeverities(next);
  }

  const filtered = useMemo(
    () =>
      filterFindings(findings, {
        severities: activeSeverities,
        category: activeCategory,
        query: deferredQuery,
        newOnly,
        newIds,
        sortAsc,
        confidence,
        sortBy,
        inWords: checkText,
      }),
    [
      findings,
      activeSeverities,
      activeCategory,
      deferredQuery,
      newOnly,
      newIds,
      sortAsc,
      confidence,
      sortBy,
      checkText,
    ],
  );

  const groups = useMemo(() => {
    // Severity groups would put a sure Low under every unsure Critical, so
    // "most confident first" is one flat list.
    if (!grouped || sortBy === "confidence")
      return [{ severity: null as Severity | null, items: filtered }];
    const order = sortAsc ? [...SEVERITY_ORDER].reverse() : SEVERITY_ORDER;
    return order
      .map((severity) => ({
        severity,
        items: filtered.filter((f) => f.severity === severity),
      }))
      .filter((g) => g.items.length > 0);
  }, [filtered, grouped, sortAsc, sortBy]);
  const { groups: shownGroups, hidden: hiddenCount } = useMemo(
    () => capGroups(groups, rowLimit),
    [groups, rowLimit],
  );

  // What the bulk bar counts and what Apply writes to: the selection narrowed
  // to the findings currently on screen. `selected` used to be used directly,
  // and it ignored the filters, so narrowing to Critical left the High picks
  // in it: the bar still counted them and Apply changed findings the reader
  // could no longer see or review. Derived rather than pruned in an effect so
  // widening a filter brings a pick back instead of having silently destroyed
  // it, and so the count can never lag a render behind the list.
  // Plain, not useMemo: pruneSelectionToVisible returns its input when nothing
  // was hidden, and the compiler checks lint runs (oxlint react) refuse to
  // preserve a manual memo whose result can be one of its inputs. It is one Set
  // walk over at most a few hundred ids, and rows are given a boolean from it,
  // so a new Set per render costs no row a re-render.
  const visibleSelected = pruneSelectionToVisible(
    selected,
    filtered.map((f) => f.id),
  );

  const categories = useMemo(
    () => Array.from(categoryCounts.keys()),
    [categoryCounts],
  );
  const isFiltered =
    filtered.length !== findings.length ||
    activeCategory !== "all" ||
    newOnly ||
    confidence !== "all" ||
    searchQuery.trim().length > 0;

  return (
    <section
      // overflow-clip, not -hidden: the bulk bar at the end is sticky, and a
      // hidden overflow would make this panel its scroll container.
      className="overflow-clip rounded-xl border border-border bg-card"
      aria-label={t("rlListAria")}
    >
      {/* Search + view controls */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
        <FindingSearchBox query={searchQuery} onQueryChange={setSearchQuery} />

        {/* flex-wrap, and none of the three buttons is shrink-0. The labels
            add up to roughly 390px, wider than the ~343px of content width a
            375px phone has, and with shrink-0 on every child the row pushed
            straight out of the card and scrolled the whole document
            sideways. Wrapping to a second line costs nothing and is the only
            thing that keeps the page from scrolling horizontally. */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSortAsc(!sortAsc)}
            className={cn(
              "inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-md border border-border bg-card text-xs font-medium text-muted-foreground hover:text-foreground transition-colors",
              FOCUS_RING,
            )}
          >
            {sortAsc ? (
              <ArrowUpNarrowWide className="h-3.5 w-3.5" />
            ) : (
              <ArrowDownWideNarrow className="h-3.5 w-3.5" />
            )}
            {/* No aria-label: it named the action ("most severe first")
                while the button shows the state ("Least severe first"), so a
                screen reader said the opposite of the screen and a voice user
                saying the visible words matched nothing (SC 2.5.3). The
                visible text is the name; the prefix says what it controls. */}
            <span className="sr-only">{t("rlSortPrefix")} </span>
            {sortAsc ? t("rlSortLeast") : t("rlSortMost")}
          </button>

          <button
            type="button"
            onClick={() => setGrouped(!grouped)}
            aria-label={grouped ? t("rlGroupedAria") : t("rlFlatAria")}
            className={cn(
              "inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-md border text-xs font-medium transition-colors",
              grouped
                ? "border-primary/20 bg-primary/10 text-primary"
                : "border-border bg-card text-muted-foreground hover:text-foreground",
              FOCUS_RING,
            )}
          >
            {grouped ? (
              <Rows3 className="h-3.5 w-3.5" />
            ) : (
              <List className="h-3.5 w-3.5" />
            )}
            {/* The label names the view you are in, not an action you might
                take. Grouping is the default (see `grouped` above: it is on
                unless ?group=flat says otherwise), so a button permanently
                reading "Group by severity" described something already true
                and read as an option you had to switch on. The pressed tint
                said otherwise, and the two disagreed. aria-label carries the
                state and the action, which is what a screen reader needs from
                a control whose visible text is a state, and it replaces
                aria-pressed: both at once announced "Flat list. Group by
                severity, not pressed". */}
            {grouped ? t("rlGrouped") : t("rlFlat")}
          </button>

          {selectable && (
            <button
              ref={selectToggleRef}
              type="button"
              onClick={() =>
                selectMode ? exitSelectMode() : setSelectMode(true)
              }
              aria-pressed={selectMode}
              className={cn(
                "inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-md border text-xs font-medium transition-colors",
                selectMode
                  ? "border-primary/20 bg-primary/10 text-primary"
                  : "border-border bg-card text-muted-foreground hover:text-foreground",
                FOCUS_RING,
              )}
            >
              <ListChecks className="h-3.5 w-3.5" />
              {selectMode ? t("done") : t("rlSelect")}
            </button>
          )}
        </div>
      </div>

      {/* Severity filter. Doubles as the legend: colour, name and count together. */}
      {showSeverityTiles && (
        <div
          {...tourAnchor("scanSeverity")}
          className="flex overflow-x-auto border-b border-border divide-x divide-border"
        >
          {SEVERITY_ORDER.map((sev) => {
            const count = severityCounts[sev] || 0;
            const active = activeSeverities.has(sev);
            const tone = SEVERITY_TONE[sev];
            return (
              <button
                key={sev}
                type="button"
                onClick={() => toggleSeverity(sev)}
                aria-pressed={active}
                className={cn(
                  // 64px wide below sm rather than 76px. Five severities at
                  // 76px need 380px, against roughly 358px of usable width on
                  // a 390px phone, so the primary triage control started the
                  // page already scrolled sideways and "Critical" was the cell
                  // that fell off the edge. 5 x 64 fits, and the label still
                  // has room at text-[11px].
                  "group relative flex-1 min-w-[64px] px-2 py-2 text-left transition-colors sm:min-w-[76px] sm:px-3",
                  active ? "bg-transparent" : "bg-muted/40",
                  "hover:bg-muted/60",
                  FOCUS_RING,
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "absolute inset-x-0 top-0 h-0.5 transition-opacity",
                    tone.solid,
                    active && count > 0 ? "opacity-100" : "opacity-25",
                  )}
                />
                <span
                  className={cn(
                    "block text-lg font-semibold tabular-nums leading-none",
                    count > 0 && active ? tone.text : "text-muted-foreground",
                  )}
                >
                  {count}
                </span>
                <span className="mt-1 block text-[11px] text-muted-foreground">
                  {severityLabel(sev)}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Category filter, with the "new since last scan" narrowing in front of
          it: both are one tap away from the same strip of chips. */}
      {(categories.length > 1 || newCount > 0) && (
        <div className="flex items-center gap-1.5 overflow-x-auto border-b border-border px-3 py-2.5">
          {newCount > 0 && (
            <button
              type="button"
              onClick={() => setNewOnly(!newOnly)}
              aria-pressed={newOnly}
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 h-9 sm:h-7 rounded-md border px-3 sm:px-2.5 text-xs font-medium transition-colors",
                newOnly
                  ? "border-primary/20 bg-primary/10 text-primary"
                  : "border-border bg-card text-muted-foreground hover:text-foreground",
                FOCUS_RING,
              )}
            >
              {t("rlShowOnlyNew")}
              <span className="tabular-nums">{newCount}</span>
            </button>
          )}
          {categories.length > 1 && (
            <>
              <button
                type="button"
                onClick={() => setActiveCategory("all")}
                aria-pressed={activeCategory === "all"}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1.5 h-9 sm:h-7 rounded-md border px-3 sm:px-2.5 text-xs font-medium transition-colors",
                  activeCategory === "all"
                    ? "border-primary/20 bg-primary/10 text-primary"
                    : "border-border bg-card text-muted-foreground hover:text-foreground",
                  FOCUS_RING,
                )}
              >
                {t("rlAllCategories")}
                <span className="tabular-nums">{findings.length}</span>
              </button>
              {categories.map((cat) => {
                const isActive = activeCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setActiveCategory(isActive ? "all" : cat)}
                    aria-pressed={isActive}
                    className={cn(
                      "inline-flex shrink-0 items-center gap-1.5 h-9 sm:h-7 rounded-md border px-3 sm:px-2.5 text-xs font-medium transition-colors",
                      isActive
                        ? "border-primary/20 bg-primary/10 text-primary"
                        : "border-border bg-card text-muted-foreground hover:text-foreground",
                      FOCUS_RING,
                    )}
                  >
                    {categoryLabel(cat)}
                    <span className="tabular-nums">
                      {categoryCounts.get(cat)}
                    </span>
                  </button>
                );
              })}
            </>
          )}
        </div>
      )}

      {confidenceBarShown && (
        <ConfidenceBar
          confidence={confidence}
          onConfidence={setConfidence}
          sortBy={sortBy}
          onSortBy={setSortBy}
          counts={confidenceCounts}
        />
      )}

      {/* The live region is mounted unconditionally and the visible line is
          not: a region inserted at the same moment as its first text is not
          reliably announced, so filtering would silently change the list for a
          screen reader. sr-only is position:absolute, so it is not a flex item
          and costs no gap. */}
      <p className="sr-only" aria-live="polite">
        {isFiltered
          ? t("rlShowingLive", {
              shown: filtered.length,
              total: findings.length,
            })
          : ""}
      </p>

      {/* This line is the filter's readout, so it speaks only while a filter is
          narrowing the set. It used to print the unfiltered total too, which
          the "Findings" section header states already: the same number landed
          on screen twice with nothing between them but the pill row. */}
      {(isFiltered || aiCounts.verified > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border px-4 py-2 text-xs">
          {isFiltered && (
            <p className="text-muted-foreground">
              {t.rich("rlShowing", {
                shown: filtered.length,
                total: findings.length,
                b: (chunks) => (
                  <span className="font-semibold text-foreground tabular-nums">
                    {chunks}
                  </span>
                ),
                n: (chunks) => <span className="tabular-nums">{chunks}</span>,
              })}
            </p>
          )}
          {aiCounts.verified > 0 && (
            <p className="inline-flex items-center gap-1.5 text-muted-foreground">
              <BotMessageSquare
                aria-hidden
                className="h-3.5 w-3.5 text-primary"
              />
              {t.rich(
                aiCounts.falsePositive > 0 ? "rlAiCheckedMay" : "rlAiChecked",
                {
                  verified: aiCounts.verified,
                  fp: aiCounts.falsePositive,
                  b: (chunks) => (
                    <span className="font-medium text-foreground tabular-nums">
                      {chunks}
                    </span>
                  ),
                },
              )}
            </p>
          )}
        </div>
      )}

      {/* Findings */}
      {filtered.length === 0 ? (
        <div className="p-3">
          <EmptyState
            icon={Search}
            size="sm"
            title={t("rlNoMatchTitle")}
            description={t("rlNoMatchBody", { count: findings.length })}
            action={
              <Button
                variant="outline"
                size="sm"
                className="h-8 bg-transparent text-xs"
                onClick={() => {
                  setSearchQuery(null);
                  setActiveCategory("all");
                  setNewOnly(false);
                  setConfidence("all");
                  setActiveSeverities(new Set(SEVERITY_ORDER));
                }}
              >
                {t("rlReset")}
              </Button>
            }
          />
        </div>
      ) : (
        <div
          data-skeleton-varies="rows"
          className="flex flex-col [&>div+div]:border-t [&>div+div]:border-border"
        >
          {shownGroups.map((group) => (
            <div key={group.severity ?? "all"} data-skeleton-group>
              {group.severity && (
                <div className="flex items-center gap-2 px-4 pb-1.5 pt-3.5">
                  <span
                    aria-hidden
                    className={cn(
                      "h-2.5 w-2.5 rounded-full shrink-0",
                      SEVERITY_TONE[group.severity].solid,
                    )}
                  />
                  <h3 className="text-[13px] font-semibold text-foreground">
                    {severityLabel(group.severity)}
                  </h3>
                  <span className="text-[13px] tabular-nums text-muted-foreground">
                    {group.total}
                  </span>
                </div>
              )}
              <ul
                data-skeleton-group
                className="divide-y divide-border border-t border-border first:border-t-0"
              >
                {/* The checkbox is drawn inside the row, not beside it. It
                    used to be a bare <input> in a sibling div, so in select
                    mode every row grew a floating square in the left margin,
                    outside the row's own hover/selected surface and pushing
                    the severity rail off the card edge. The row is one control
                    either way: a link out to the finding normally, a checkbox
                    in select mode. */}
                {group.items.map((issue) => (
                  <li key={issue.id}>
                    <FindingRow
                      {...findingRowData(issue, {
                        showSeverity: !group.severity,
                        selectMode: showCheckboxes,
                        selected: visibleSelected,
                        overlay,
                        newIds,
                      })}
                      // In select mode the row toggles selection instead of
                      // opening the finding. It used to navigate: opening a
                      // finding unmounts this whole list (see the docblock on
                      // handleSelectIssue's scroll save), and `selected` is
                      // local state with nowhere to persist, so one mis-tap on
                      // a long list silently threw the whole selection away.
                      // "Done" is the way out of select mode and back to
                      // opening findings.
                      onSelect={
                        showCheckboxes ? toggleSelectIssue : handleSelectIssue
                      }
                    />
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {hiddenCount > 0 && (
            <Button
              variant="outline"
              className="m-3 self-center bg-transparent"
              onClick={() => setRowLimit((n) => n + FINDING_ROW_CAP)}
            >
              {t("rlShowMore", {
                shown: Math.min(hiddenCount, FINDING_ROW_CAP),
                hidden: hiddenCount,
              })}
            </Button>
          )}
        </div>
      )}

      {showCheckboxes && visibleSelected.size > 0 && (
        <div
          // The sticky offset adds --vr-cookie-h: the cookie notice is fixed
          // at the bottom, z-60 against this bar's z-20, and roughly 125px
          // tall on a phone, so a first-time visitor doing bulk triage had
          // the whole bar parked behind it. A sticky bottom offset is
          // measured from the viewport edge, same as a fixed one, so the
          // variable works here.
          className="sticky bottom-[calc(0.75rem+var(--vr-cookie-h,0px))] z-20 max-sm:bottom-[calc(0.75rem+var(--vr-tab-bar-h,0px)+env(safe-area-inset-bottom)+var(--vr-cookie-h,0px))] m-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-border bg-card px-4 py-3 shadow-lg backdrop-blur-xs transition-[bottom] duration-300"
        >
          {/* Icon tile plus a text-sm label, matching the unsaved-changes bar
              in components/admin/features/system-settings-manager.tsx. Both
              are the same kind of object, a floating bar that appears when you
              have pending work and offers to commit or discard it, and they
              looked nothing like each other: this one opened with a bare
              text-xs count and ran straight into a native select. */}
          <span className="flex items-center gap-3">
            <span className="rounded-lg bg-primary/10 p-1.5">
              <ListChecks
                className="h-3.5 w-3.5 text-primary"
                aria-hidden="true"
              />
            </span>
            <span className="text-sm font-medium text-foreground">
              {t("rlSelected", { count: visibleSelected.size })}
            </span>
          </span>
          {/* The actions sit right, after an auto margin, so the bar reads
              count on the left and commit/dismiss on the right. The status,
              assignee and due date are in BulkRemediationDialog: the bar used
              to carry all three plus a confirm, a form strung along a sticky
              strip with its Apply asking a second time. */}
          <span className="ms-auto flex items-center gap-2">
            <Button
              size="sm"
              onClick={() => setBulkOpen(true)}
              className="h-8 gap-1.5"
            >
              {t("rlSetStatus")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={clearSelection}
              aria-label={t("rlClearSelection")}
              className="h-8 gap-1.5"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
              <span className="hidden sm:inline">{t("cancel")}</span>
            </Button>
          </span>
        </div>
      )}
      {bulkOpen && showCheckboxes && visibleSelected.size > 0 && (
        <BulkRemediationDialog
          count={visibleSelected.size}
          teammates={teammates}
          onApply={applyBulk}
          onClose={() => setBulkOpen(false)}
          returnFocusRef={selectToggleRef}
        />
      )}
    </section>
  );
}

const CONFIDENCE_CHIPS = [
  { value: "all", key: "confidenceFilterAll" },
  { value: "medium", key: "confidenceFilterMedium" },
  { value: "high", key: "confidenceFilterHigh" },
] as const;

/**
 * Confidence filter and sort, in the same chip grammar as the category row.
 * Both live in the URL (?fconf=, ?fsort=confidence) through the callbacks.
 * The severity counts above are not touched by either: they count the whole
 * scan.
 */
function ConfidenceBar({
  confidence,
  onConfidence,
  sortBy,
  onSortBy,
  counts,
}: {
  confidence: ConfidenceFilter;
  onConfidence: (value: ConfidenceFilter) => void;
  sortBy: "severity" | "confidence";
  onSortBy: (by: "severity" | "confidence") => void;
  counts: { high: number; medium: number };
}) {
  const t = useTranslations("result");
  return (
    <div
      role="group"
      aria-label={t("confidenceFilterLabel")}
      className="flex items-center gap-1.5 overflow-x-auto border-b border-border px-3 py-2.5"
    >
      <span className="shrink-0 pr-1 text-xs text-muted-foreground">
        {t("confidenceFilterLabel")}
      </span>
      {CONFIDENCE_CHIPS.map(({ value, key }) => (
        <ChipButton
          key={value}
          pressed={confidence === value}
          onClick={() => onConfidence(value)}
        >
          {t(key)}
          {value !== "all" ? (
            <span className="tabular-nums">{counts[value]}</span>
          ) : null}
        </ChipButton>
      ))}
      <ChipButton
        pressed={sortBy === "confidence"}
        onClick={() =>
          onSortBy(sortBy === "confidence" ? "severity" : "confidence")
        }
        className="ml-auto"
      >
        {t("confidenceSortLabel")}
      </ChipButton>
    </div>
  );
}

function ChipButton({
  pressed,
  onClick,
  className,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 h-9 sm:h-7 rounded-md border px-3 sm:px-2.5 text-xs font-medium transition-colors",
        pressed
          ? "border-primary/20 bg-primary/10 text-primary"
          : "border-border bg-card text-muted-foreground hover:text-foreground",
        FOCUS_RING,
        className,
      )}
    >
      {children}
    </button>
  );
}

/**
 * One finding row. Memoised, and its props are chosen so that React can use it:
 * `onSelect` is one function for the whole list, and `selected` is this row's
 * own boolean rather than the selection set, so toggling a finding re-renders
 * that finding and no other.
 */
export const FindingRow = memo(function FindingRow({
  issue,
  showSeverity,
  onSelect,
  selectable,
  selected,
  remediation,
  isNew,
}: FindingRowData & {
  onSelect: (issue: Vulnerability) => void;
}) {
  const t = useTranslations("result");
  const checkText = useCheckText();
  const severityLabel = useSeverityLabel();
  const categoryLabel = useCategoryLabel();
  const tone = SEVERITY_TONE[issue.severity] ?? SEVERITY_TONE.info;
  const verdict = issue.aiVerdict ? AI_VERDICT[issue.aiVerdict] : null;
  const VerdictIcon = verdict?.icon;
  const badgeStatus =
    remediation && remediation.status !== "open" ? remediation.status : null;
  const remediationBadge = badgeStatus ? REMEDIATION_BADGE[badgeStatus] : null;
  // Findings the user has closed out (fixed / accepted / won't fix) dim
  // slightly so the still-open work stands out, but stay fully visible and
  // clickable. In-progress is active work, so it is not dimmed.
  const resolved =
    remediation?.status === "fixed" ||
    remediation?.status === "accepted_risk" ||
    remediation?.status === "wont_fix";
  const demoted = issue.aiVerdict === "possible_fp" || resolved;
  const locationLabel = findingLocationLabel(issue.location);
  const confidenceTag = confidenceLabel(shownConfidence(issue));
  const isLowerConfidence = confidenceTag !== "high";

  return (
    <button
      type="button"
      onClick={() => onSelect(issue)}
      // Every row carries the anchor, not just the first: the tour resolves an
      // anchor to the first copy with a real box, so this works whichever rows
      // a severity filter has left on screen.
      {...tourAnchor("findingRow")}
      // How focus finds this row again after the finding it opened is closed
      // (see finding-focus.ts).
      data-finding-id={issue.id}
      // role="checkbox" only in select mode: the row really is a checkbox
      // there, and aria-pressed (what this used to send) describes a toggle
      // button, which is not what a screen reader should announce for a row
      // whose state a bulk action is about to act on.
      role={selectable ? "checkbox" : undefined}
      aria-checked={selectable ? !!selected : undefined}
      className={cn(
        "group relative flex w-full items-start gap-3 py-3 pl-4 pr-3 text-left transition-colors",
        "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        // The hover tint is picked here rather than layered, because two
        // hover:bg-* utilities on one element resolve by stylesheet order,
        // not by the order they are written in.
        selected
          ? "bg-primary/10 ring-1 ring-inset ring-primary/30 hover:bg-primary/15"
          : "hover:bg-muted/40 focus-visible:bg-muted/40",
        demoted && "opacity-70 hover:opacity-100 focus-visible:opacity-100",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "absolute inset-y-0 left-0 w-[3px]",
          tone.solid,
          tone.emphasis === "quiet" && "opacity-40",
        )}
      />

      {selectable && (
        <span
          aria-hidden
          className={cn(
            "mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-md border transition-colors",
            selected
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border bg-background group-hover:border-primary/60",
          )}
        >
          {selected && <Check className="h-3 w-3" strokeWidth={3} />}
        </span>
      )}

      {/* Two columns from sm up: the title and one line of description on the
          left, the tags on the right, so a long title is never the thing that
          gets squeezed. On a phone the tags drop under the description. */}
      <div className="grid min-w-0 flex-1 grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {showSeverity && (
              <span
                className={cn(
                  "text-[11px] font-semibold uppercase tracking-wide",
                  tone.text,
                )}
              >
                {severityLabel(issue.severity)}
              </span>
            )}
            <span
              className={cn(
                "text-sm leading-snug text-foreground line-clamp-2 transition-colors group-hover:text-primary",
                tone.emphasis === "loud" && "font-semibold",
                tone.emphasis === "normal" && "font-medium",
                tone.emphasis === "quiet" &&
                  "font-normal text-muted-foreground",
              )}
            >
              {checkText(issue.title)}
            </span>
          </div>

          <span className="text-xs leading-relaxed text-muted-foreground line-clamp-1">
            {checkText(issue.description)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:max-w-[22rem] sm:justify-end">
          {isNew && (
            <span className="inline-flex items-center rounded-md border border-primary/20 bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">
              {t("rlNew")}
            </span>
          )}
          <InstanceCheckLabel findingId={issue.id} />
          {isLowerConfidence && <ConfidenceChip label={confidenceTag} />}
          {remediationBadge && (
            <span
              className={cn(
                "inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-medium",
                remediationBadge.className,
              )}
            >
              {badgeStatus && t(BADGE_LABEL_KEY[badgeStatus])}
            </span>
          )}
          {verdict && VerdictIcon && (
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium",
                verdict.chip,
              )}
              title={issue.aiReason}
            >
              <VerdictIcon aria-hidden className="h-2.5 w-2.5" />
              {t("rlAiTag", { label: t(verdict.labelKey) })}
            </span>
          )}
          <span className="inline-flex items-center rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
            {categoryLabel(issue.category)}
          </span>
          {/* Repo-scan findings carry the file (and often the line) they came
              from. Only the CSV and SARIF exports ever read it, so a repo scan
              listed "Hardcoded API key" eight times with nothing to tell the
              eight apart. Last chip in the row, and only present on findings
              that have a location at all, so a URL scan looks unchanged. */}
          {locationLabel && (
            <span
              className="inline-flex min-w-0 items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground"
              title={locationLabel}
            >
              <FileCode2 aria-hidden className="h-2.5 w-2.5 shrink-0" />
              <span className="truncate">{locationLabel}</span>
            </span>
          )}
        </div>
      </div>
    </button>
  );
});

/**
 * The bulk status change for the findings selected and still visible. Its
 * Save is the explicit step, so there is no confirm after it: the old bar's
 * Apply opened a second dialog to ask what this one already shows.
 */
export function BulkRemediationDialog({
  count,
  teammates,
  onApply,
  onClose,
  returnFocusRef,
}: {
  count: number;
  teammates: Teammate[];
  onApply: (draft: BulkRemediationDraft) => Promise<string | null>;
  onClose: () => void;
  returnFocusRef?: React.RefObject<HTMLElement | null>;
}) {
  const t = useTranslations("result");
  const remediationLabel = useRemediationLabel();
  const [status, setStatus] = useState<RemediationStatus>(BULK_DEFAULT_STATUS);
  const [assignee, setAssignee] = useState("");
  const [dueAt, setDueAt] = useState("");
  const statusFieldId = useId();
  const assigneeFieldId = useId();
  const dueFieldId = useId();
  const assigneeListId = useId();
  const draft = { status, assignee, dueAt };
  const clearing = status === "open";

  return (
    <EditDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("rlBulkTitle", { count })}
      description={t("rlBulkDesc")}
      saveLabel={t("rlBulkApply", { count })}
      size="md"
      destructive={clearing}
      dirty={bulkDraftDirty(draft)}
      onSave={() => onApply(draft)}
      returnFocusRef={returnFocusRef}
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={statusFieldId}>{t("rlBulkStatus")}</Label>
          <select
            id={statusFieldId}
            value={status}
            onChange={(e) => setStatus(e.target.value as RemediationStatus)}
            autoFocus
            className={cn(
              "h-10 w-full rounded-md border border-input bg-background px-3 text-base text-foreground md:text-sm",
              FOCUS_RING,
            )}
          >
            {REMEDIATION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {remediationLabel(s)}
              </option>
            ))}
          </select>
        </div>
        {clearing ? (
          <InlineAlert tone="warning" live="polite">
            {t("rlBulkClearWarn")}
          </InlineAlert>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={assigneeFieldId}>{t("remAssigneeLabel")}</Label>
                <Input
                  id={assigneeFieldId}
                  list={teammates.length > 0 ? assigneeListId : undefined}
                  value={assignee}
                  onChange={(e) => setAssignee(e.target.value)}
                  maxLength={120}
                  autoComplete="off"
                  placeholder={
                    teammates.length > 0
                      ? t("remAssigneePick")
                      : t("remAssigneeType")
                  }
                />
                {teammates.length > 0 && (
                  <datalist id={assigneeListId}>
                    {teammates.map((mate) => (
                      // A datalist option's value is the text it shows.
                      // oxlint-disable-next-line jsx-a11y/control-has-associated-label
                      <option key={mate.id} value={mate.name || mate.email} />
                    ))}
                  </datalist>
                )}
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={dueFieldId}>{t("remDueLabel")}</Label>
                <Input
                  id={dueFieldId}
                  type="date"
                  value={dueAt}
                  onChange={(e) => setDueAt(e.target.value)}
                />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">{t("rlBulkKeep")}</p>
          </>
        )}
      </div>
    </EditDialog>
  );
}
