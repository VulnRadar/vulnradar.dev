"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUpDown, Calendar, Check, Filter, Layers } from "lucide-react";
import { useTranslations } from "next-intl";
import { LevelBarsIcon } from "@/components/history/level-bars-icon";
import { Button } from "@/components/ui/button";
import { tourAnchor } from "@/lib/tour/anchors";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  FilterDropdown,
  filterTriggerClass,
  ListFilterBar,
  ListSearchInput,
} from "@/components/shared/list-filter-bar";
import {
  createDebouncedWriter,
  type DebouncedWriter,
} from "@/lib/history/url-writes";
import { useTargetTypeName } from "@/components/scanner/use-target-type-name";
import {
  DATE_FILTER_LABELS,
  HISTORY_TYPE_FILTERS,
  SEVERITY_FILTER_LABELS,
  SORT_LABELS,
  type HistoryQuery,
  type HistoryTypeFilter,
} from "@/components/history/history-filter-utils";

interface HistoryFiltersProps {
  query: HistoryQuery;
  onChange: (patch: Partial<HistoryQuery>) => void;
  allTags: string[];
  /** Narrowing controls only. The search field is always rendered. */
  showDropdowns?: boolean;
  /** Select mode. Without a toggle handler the row has no Select button. */
  selecting?: boolean;
  onToggleSelect?: () => void;
}

/**
 * The history filter row.
 *
 * Used to be a search box, a tag dropdown and Clear All. No user-facing list
 * in the product had a sort control and history had no severity or date filter
 * at all, despite every row already rendering per-severity counts. "Show me
 * every scan that turned up a critical" and "show me last week" are the two
 * questions a security team asks of a scan history, so they are the two
 * filters here.
 *
 * Built on the shared list-filter-bar recipe (ListFilterBar / ListSearchInput
 * / FilterDropdown) rather than its own hand-rolled search box and trigger
 * geometry, the same shape /repos and /shares already use. The tag filter
 * stays a plain DropdownMenu because its options are account data, not a
 * fixed enum FilterDropdown's `labels` table can express.
 *
 * Clear All is deliberately gone from this row: it deleted every scan on the
 * account from a button sitting immediately beside the search input, which is
 * the control a user touches constantly. It lives in the page header now,
 * behind a type-DELETE confirmation, rather than beside a search box.
 */
export function HistoryFilters({
  query,
  onChange,
  allTags,
  showDropdowns = true,
  selecting = false,
  onToggleSelect,
}: HistoryFiltersProps) {
  const th = useTranslations("history");
  const typeName = useTargetTypeName();
  const labelled = <K extends string>(keys: Record<K, string>) =>
    Object.fromEntries(
      Object.entries<string>(keys).map(([value, key]) => [value, th(key)]),
    ) as Record<K, string>;
  const allTagsLabel = th("tagFilterAll");
  const typeLabels = Object.fromEntries(
    HISTORY_TYPE_FILTERS.map((key) => [
      key,
      key === "any"
        ? th("typeFilterAny")
        : key === "unclassified"
          ? th("typeFilterUnclassified")
          : typeName(key),
    ]),
  ) as Record<HistoryTypeFilter, string>;
  // The box keeps what is typed and tells the page after a pause. query.search
  // drives the filter pass, the request and the URL write, so handing it every
  // keystroke re-rendered the whole page (and wrote the address bar twice) per
  // character; now only this input re-renders while someone types.
  const [draft, setDraft] = useState(query.search);
  // The last value this box sent up. A query.search that is not it came from
  // somewhere else (Clear filters, the back button) and replaces the draft.
  const [sent, setSent] = useState(query.search);
  const [seen, setSeen] = useState(query.search);
  const [replaced, setReplaced] = useState(0);
  // Built in an effect, so the timer never closes over a render-time value,
  // and rebuilt (dropping anything waiting) if the page hands in a new onChange.
  const writer = useRef<DebouncedWriter<string> | null>(null);
  useEffect(() => {
    const next = createDebouncedWriter<string>((search) => {
      setSent(search);
      onChange({ search });
    });
    writer.current = next;
    return next.cancel;
  }, [onChange]);
  if (query.search !== seen) {
    setSeen(query.search);
    if (query.search !== sent) {
      setDraft(query.search);
      setSent(query.search);
      setReplaced((n) => n + 1);
    }
  }
  // A write still waiting would put the text that was just replaced back.
  useEffect(() => () => writer.current?.cancel(), [replaced]);

  return (
    <div data-skeleton-section="filters">
      <ListFilterBar>
        {/* The wrapping div, not ListSearchInput itself, carries the tour
          anchor: the shared component's props are closed and do not accept a
          passthrough data-tour attribute. flex-1 here is what min-w-[12rem]
          flex-1 was doing directly on the search box before. */}
        <div {...tourAnchor("historySearch")} className="min-w-[12rem] flex-1">
          <ListSearchInput
            value={draft}
            onChange={(search) => {
              setDraft(search);
              writer.current?.call(search);
            }}
            placeholder={th("searchPlaceholder")}
            label={th("searchLabel")}
          />
        </div>

        {showDropdowns && (
          <div className="flex flex-wrap items-center gap-2">
            {allTags.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  {/* Same recipe as FilterDropdown: the name is the hidden
                    "what" plus the visible value, never an aria-label that
                    replaces the value. */}
                  <Button
                    variant="outline"
                    size="sm"
                    className={filterTriggerClass(!!query.tag)}
                  >
                    <Filter aria-hidden className="h-4 w-4" />
                    <span className="sr-only">{th("tagFilterLabel")} </span>
                    <span>{query.tag || allTagsLabel}</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {/* "" stands for no tag: a real tag is never empty, so it
                    cannot collide with one. */}
                  <DropdownMenuRadioGroup
                    value={query.tag ?? ""}
                    onValueChange={(tag) => onChange({ tag: tag || null })}
                  >
                    <DropdownMenuRadioItem value="">
                      {allTagsLabel}
                    </DropdownMenuRadioItem>
                    {allTags.map((tag) => (
                      <DropdownMenuRadioItem key={tag} value={tag}>
                        {tag}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            )}

            <FilterDropdown
              icon={LevelBarsIcon}
              label={th("severityFilterLabel")}
              value={query.severity}
              labels={labelled(SEVERITY_FILTER_LABELS)}
              active={query.severity !== "any"}
              onChange={(severity) => onChange({ severity })}
            />

            <FilterDropdown
              icon={Calendar}
              label={th("dateFilterLabel")}
              value={query.date}
              labels={labelled(DATE_FILTER_LABELS)}
              active={query.date !== "any"}
              onChange={(date) => onChange({ date })}
            />

            <FilterDropdown
              icon={Layers}
              label={th("typeFilterLabel")}
              value={query.type}
              labels={typeLabels}
              active={query.type !== "any"}
              onChange={(type) => onChange({ type })}
            />

            <FilterDropdown
              icon={ArrowUpDown}
              label={th("sortLabel")}
              value={query.sort}
              labels={labelled(SORT_LABELS)}
              active={query.sort !== "newest"}
              onChange={(sort) => onChange({ sort })}
            />
          </div>
        )}

        {onToggleSelect && (
          <Button
            variant="outline"
            size="sm"
            aria-pressed={selecting}
            onClick={onToggleSelect}
            className={filterTriggerClass(selecting)}
          >
            <span
              aria-hidden
              className={
                selecting
                  ? "flex h-4 w-4 items-center justify-center rounded-md border border-primary bg-primary text-primary-foreground"
                  : "h-4 w-4 rounded-md border border-input"
              }
            >
              {selecting && <Check className="h-3 w-3" />}
            </span>
            {th("selectMode")}
          </Button>
        )}
      </ListFilterBar>
    </div>
  );
}
