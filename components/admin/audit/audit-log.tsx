"use client";

import React, {
  useEffect,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  History,
  Shield,
  Clock,
  User,
  RefreshCw,
  CalendarDays,
  Download,
  Loader2,
  X,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { InlineAlert } from "@/components/shared/inline-alert";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import { cn } from "@/lib/ui/utils";
import { downloadBlob } from "@/lib/ui/download";
import { API, APP_SLUG } from "@/lib/config/client-constants";
import { PaginationControl } from "@/components/ui/pagination-control";
import {
  AuditDrawer,
  auditDrawerReducer,
} from "@/components/admin/audit/audit-drawer";
import {
  AuditCard,
  AuditTableRow,
  focusRing,
  type AuditRowActions,
} from "@/components/admin/audit/audit-row";
import {
  SkeletonRegion,
  StatBar,
  EmptyState,
  TableScrollArea,
  DataTableSkeleton,
  StatBarSkeleton,
  AdminMobileToc,
  AdminMobileTocTrigger,
  AdminPanelHeader,
  listViewState,
  type AdminTocItem,
} from "@/components/admin/shared";
import {
  auditActorName,
  AUDIT_FILTER_CATEGORIES,
} from "@/components/admin/utils";
import type { AuditEntry, AuditStats } from "@/components/admin/types";
import { FilterChips } from "@/components/admin/shared/filter-chips";
import {
  EMPTY_AUDIT_FILTERS,
  auditExportParams,
  hasActiveAuditFilters,
  type AuditFilters,
} from "@/components/admin/audit/audit-filters";
import { ListSearchInput } from "@/components/shared/list-filter-bar";

/** Where the server stops counting and stops paging; past it the answer is to narrow the filters. */
const AUDIT_COUNT_CAP = 10_000;

interface AuditLogProps {
  auditLogs: AuditEntry[];
  auditPaging: boolean;
  auditPage: number;
  auditTotalPages: number;
  auditPageSize: number;
  setAuditPageSize: (size: number) => void;
  fetchAudit: (page?: number, pageSize?: number) => void;
  /** Totals over the whole log, from the server. Null until the first load. */
  auditStats: AuditStats | null;
  /** Rows the current filters leave, across every page. */
  auditTotal: number;
  /** The applied filters. The page owns them because it owns the fetch. */
  filters: AuditFilters;
  onFiltersChange: (next: AuditFilters) => void;
  /** Whether this role holds EXPORT_AUDIT_LOG; the Export menu is not drawn without it. */
  canExport: boolean;
  /**
   * Whether this role holds VIEW_USERS. An entry's target is only a link when
   * it does: the account page answers 403 to a role without it, so the link
   * could only end in a refusal.
   */
  canOpenUsers: boolean;
  /** Why the log is empty when a failed request is the reason; null otherwise. */
  loadError?: string | null;
  /** True when auditTotal stopped counting at the server cap: the log is longer. */
  auditTotalCapped?: boolean;
  /**
   * The filter controls. Given, they replace the built-in category chips,
   * search box and person chips; the filter-bar cluster passes its own.
   */
  filterBar?: ReactNode;
  /** The export control. Given, it replaces the built-in menu; the role gate is the slot owner's. */
  exportMenu?: ReactNode;
  /** Open this row's drawer on arrival, for an ?entry= link. */
  initialEntryId?: number | null;
  /** The open drawer's row changed, so the page can keep ?entry= in step. */
  onEntryChange?: (id: number | null) => void;
  /** Narrow the log to this IP. Absent: the drawer does not offer it. */
  onFilterIp?: (ip: string) => void;
  /** Narrow the log to this request id. Absent: the drawer does not offer it. */
  onFilterRequest?: (requestId: string) => void;
  onNotify: (message: string, type: "success" | "error") => void;
}

/**
 * Day separator label. The log is one undifferentiated reverse-chronological
 * stream, so "3d ago" on row 40 told you nothing about where yesterday ended.
 */
function formatDayLabel(date: Date): string {
  const startOfDay = new Date(date);
  startOfDay.setHours(0, 0, 0, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const daysAgo = Math.round(
    (today.getTime() - startOfDay.getTime()) / 86_400_000,
  );
  if (daysAgo === 0) return "Today";
  if (daysAgo === 1) return "Yesterday";
  return date.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(date.getFullYear() !== new Date().getFullYear()
      ? { year: "numeric" as const }
      : {}),
  });
}

/** True when this entry is the first of its calendar day in the rendered list. */
function startsNewDay(logs: AuditEntry[], index: number): boolean {
  const current = new Date(logs[index].created_at);
  if (index === 0) return true;
  const previous = new Date(logs[index - 1].created_at);
  return current.toDateString() !== previous.toDateString();
}

function PersonFilterChip({
  prefix,
  label,
  onClear,
}: {
  prefix: string;
  label: string;
  onClear: () => void;
}) {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-primary/25 bg-primary/10 py-1 pl-3 pr-1 text-xs font-medium text-primary">
      <span className="text-primary/70">{prefix}</span>
      <span className="truncate">{label}</span>
      <button
        type="button"
        onClick={onClear}
        aria-label={`Clear the ${prefix.toLowerCase()} ${label} filter`}
        className={cn(
          "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full hover:bg-primary/15",
          focusRing,
        )}
      >
        <X className="h-3 w-3" aria-hidden="true" />
      </button>
    </span>
  );
}

export function AuditLog({
  auditLogs,
  auditPaging,
  auditPage,
  auditTotalPages,
  auditPageSize,
  setAuditPageSize,
  fetchAudit,
  auditStats,
  auditTotal,
  filters,
  onFiltersChange,
  canExport,
  canOpenUsers,
  loadError = null,
  auditTotalCapped = false,
  filterBar,
  exportMenu,
  initialEntryId = null,
  onEntryChange,
  onFilterIp,
  onFilterRequest,
  onNotify,
}: AuditLogProps) {
  const [drawer, dispatchDrawer] = useReducer(auditDrawerReducer, {
    id: initialEntryId,
  });
  const rowIds = auditLogs.map((l) => l.id);
  const openLog = auditLogs.find((l) => l.id === drawer.id) ?? null;
  const openAt = openLog ? rowIds.indexOf(openLog.id) : -1;
  // One entry point for every drawer change, so the page hears about each.
  const moveDrawer = (action: Parameters<typeof dispatchDrawer>[0]) => {
    dispatchDrawer(action);
    const next = auditDrawerReducer(drawer, action).id;
    if (next !== drawer.id) onEntryChange?.(next);
  };
  const [tocOpen, setTocOpen] = useState(false);

  // The search box types into local state and reaches the server a beat
  // later: a request per keystroke would be a query per keystroke against the
  // whole log. Everything else (a chip, a tile, an avatar) applies at once.
  const [searchInput, setSearchInput] = useState(filters.q);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    },
    [],
  );
  // Clearing the filters from outside (the empty state's button, a chip) has
  // to clear the box too. Adjusted during render, which is the sanctioned way
  // to derive state from a prop, rather than in an effect.
  const [appliedQ, setAppliedQ] = useState(filters.q);
  if (filters.q !== appliedQ) {
    setAppliedQ(filters.q);
    setSearchInput(filters.q);
  }

  const onSearchChange = (value: string) => {
    setSearchInput(value);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      onFiltersChange({ ...filters, q: value });
    }, 300);
  };
  // A pending search is applied with whatever else changed, so clicking a chip
  // a moment after typing does not throw the typed text away.
  const applyFilters = (patch: Partial<AuditFilters>) => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    onFiltersChange({ ...filters, q: searchInput, ...patch });
  };
  const filtersActive = hasActiveAuditFilters(filters);
  const [exportingFormat, setExportingFormat] = useState<"csv" | "json" | null>(
    null,
  );

  // AUDIT-010 admin-feature-gap: exports the FULL admin_audit_log table
  // (not just the current page in `auditLogs`) via the server route, then
  // triggers the browser download -- same fetch-blob-then-<a download>
  // pattern used by ProfilePrivacyTab's data export and
  // SystemSettingsManager's settings export. With a filter on, the file holds
  // the rows that filter matches; with none, the route refuses unless it is
  // asked for everything, so the menu says which of the two it is sending.
  const handleExport = async (format: "csv" | "json") => {
    setExportingFormat(format);
    try {
      const res = await fetch(
        `${API.ADMIN}/audit-log/export?${auditExportParams(filters, format)}`,
      );
      if (!res.ok) {
        // Said out loud. This returned silently, so a click that the server
        // refused did nothing and explained nothing.
        const body = await res.json().catch(() => null);
        onNotify(
          body?.error ||
            (res.status === 403
              ? "Your role cannot export the audit log."
              : "Couldn't export the audit log."),
          "error",
        );
        return;
      }
      const blob = await res.blob();
      downloadBlob(
        blob,
        `${APP_SLUG}-audit-log-${new Date().toISOString().split("T")[0]}.${format}`,
      );
    } catch {
      onNotify("Couldn't export the audit log.", "error");
    } finally {
      setExportingFormat(null);
    }
  };

  const tocItems: AdminTocItem[] = [
    { id: "audit-filters", label: "Filters" },
    { id: "audit-log-entries", label: "Log Entries" },
  ];

  const auditTotalLabel = auditTotalCapped
    ? `${Math.min(auditTotal, AUDIT_COUNT_CAP).toLocaleString()}+`
    : auditTotal.toLocaleString();

  const rowActions: AuditRowActions = {
    onOpen: (id) => moveDrawer({ type: "open", id }),
    onFilterAdmin: (log) =>
      applyFilters({
        admin: { id: log.admin_id as number, label: auditActorName(log) },
      }),
    onFilterTarget: (log) =>
      applyFilters({
        target: {
          id: log.target_user_id as number,
          label: log.target_name || (log.target_email as string),
        },
      }),
    canOpenUsers,
  };

  const isInitialLoad = auditPaging && !auditLogs.length;
  const view = listViewState({
    loading: isInitialLoad,
    error: loadError,
    count: auditLogs.length,
  });

  return (
    <div className="space-y-4">
      {/* Stats */}
      {/* Totals over the whole log, counted by the server. These used to be
          computed from the ten rows on the page and labelled "Today", "This
          Week" and "Active Admins", which they were not. The first two are
          also the time filter, so the number on the tile is the number of rows
          the filter leaves. */}
      {auditStats && !isInitialLoad ? (
        <StatBar
          items={[
            {
              label: "Last 24 hours",
              value: auditStats.last24h,
              icon: Clock,
              tone: "muted",
              onClick: () =>
                applyFilters({
                  range: filters.range === "24h" ? "all" : "24h",
                }),
              active: filters.range === "24h",
            },
            {
              label: "Last 7 days",
              value: auditStats.last7d,
              icon: CalendarDays,
              tone: "muted",
              onClick: () =>
                applyFilters({ range: filters.range === "7d" ? "all" : "7d" }),
              active: filters.range === "7d",
            },
            {
              label: "Staff active (7d)",
              value: auditStats.activeAdmins7d,
              icon: Shield,
              tone: "primary",
            },
            {
              label: "On accounts (7d)",
              value: auditStats.userActions7d,
              icon: User,
              tone: "purple",
            },
          ]}
        />
      ) : (
        <StatBarSkeleton segments={4} />
      )}

      {/* Filters */}
      <Card id="audit-filters" className="border-border/50 bg-card/50">
        {/* border-b-0: this card is the header, so the grammar's own divider
            would draw a stray line just above the card border. */}
        <AdminPanelHeader
          icon={History}
          title="Audit Log"
          subtitle="Staff actions, account security and system events"
          status={
            <Badge
              variant="secondary"
              className="text-[11px] font-medium h-5 px-2 tabular-nums"
              aria-label={`${auditTotalLabel} matching entries`}
            >
              {auditTotalLabel}
            </Badge>
          }
          className="border-b-0 pb-5"
          actions={
            <>
              {/* One export control, not two. Below sm the CSV and JSON
                  buttons collapsed to two identical download icons sitting
                  next to each other, which is a coin flip rather than a
                  choice. Not drawn at all for a role without
                  EXPORT_AUDIT_LOG: moderator and security_analyst can read
                  the log and used to get a menu whose every item was a
                  silent 403. */}
              {exportMenu ??
                (canExport && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-9 px-3 gap-2 border-border/40"
                        disabled={exportingFormat !== null}
                        aria-label={
                          filtersActive
                            ? "Export the filtered audit log"
                            : "Export the full audit log"
                        }
                      >
                        {exportingFormat !== null ? (
                          <Loader2
                            className="h-4 w-4 animate-spin"
                            aria-hidden="true"
                          />
                        ) : (
                          <Download className="h-4 w-4" aria-hidden="true" />
                        )}
                        <span className="hidden sm:inline">Export</span>
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-52">
                      <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                        {filtersActive ? "This view" : "Full log, every page"}
                      </DropdownMenuLabel>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => handleExport("csv")}>
                        CSV, for a spreadsheet
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => handleExport("json")}>
                        JSON, for a script
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ))}
              <Button
                variant="outline"
                size="sm"
                className="h-9 px-3 gap-2 border-border/40"
                onClick={() => fetchAudit(1)}
                aria-label="Refresh audit log"
              >
                <RefreshCw
                  className={cn("h-4 w-4", auditPaging && "animate-spin")}
                  aria-hidden="true"
                />
                <span className="hidden sm:inline">Refresh</span>
              </Button>
            </>
          }
        >
          {filterBar ?? (
            <>
              {/* Category filters. Wraps rather than scrolling: the old
              overflow-x-auto + scrollbar-hide strip hid seven of the ten
              filters on a phone with no cue that more existed. Matches
              components/admin/features/email-logs-manager.tsx. */}
              <FilterChips
                options={AUDIT_FILTER_CATEGORIES.map((cat) => ({
                  id: cat.id,
                  label: cat.label,
                  icon: cat.icon,
                }))}
                value={filters.category}
                onChange={(category) => applyFilters({ category })}
                label="Filter the audit log by category"
              />

              {/* Search. Sent to the server, which matches the whole log across
              details, action, IP and both people's name and email. */}
              <ListSearchInput
                value={searchInput}
                onChange={onSearchChange}
                placeholder="Search details, action, IP, admin or user"
                label="Search the whole audit log by details, action, IP, admin or user"
              />

              {/* Who the log is narrowed to. A person chip is the answer to "what
              has staff done to this account" and "what did this admin do". */}
              {(filters.admin || filters.target) && (
                <div className="flex flex-wrap items-center gap-2">
                  {filters.admin && (
                    <PersonFilterChip
                      prefix="By"
                      label={filters.admin.label}
                      onClear={() => applyFilters({ admin: null })}
                    />
                  )}
                  {filters.target && (
                    <PersonFilterChip
                      prefix="On"
                      label={filters.target.label}
                      onClear={() => applyFilters({ target: null })}
                    />
                  )}
                </div>
              )}
            </>
          )}
        </AdminPanelHeader>
      </Card>

      {/* Log entries */}
      <Card
        id="audit-log-entries"
        className="border-border/50 bg-card/50 overflow-hidden"
      >
        {view === "loading" ? (
          // auditPageSize, not a literal six: this panel's page size is a
          // control, so a fixed six was wrong for every setting but one.
          <SkeletonRegion label="Loading audit log">
            <DataTableSkeleton rows={auditPageSize} />
          </SkeletonRegion>
        ) : view === "error" ? (
          // A log that could not be read is not a log with nothing in it, and
          // this is the one list where that difference matters most.
          <div className="p-4 sm:p-5">
            <InlineAlert tone="error" title="Could not load the audit log">
              <p>{loadError}</p>
              <Button
                variant="outline"
                size="sm"
                className="mt-3 h-8 gap-1.5 text-foreground"
                onClick={() => fetchAudit(auditPage, auditPageSize)}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Try again
              </Button>
            </InlineAlert>
          </div>
        ) : view === "empty" ? (
          <EmptyState
            icon={History}
            title={
              filtersActive ? "No matching logs found" : "No audit logs yet"
            }
            description={
              filtersActive
                ? "Nothing in the whole log matches these filters."
                : "Staff actions and system events will appear here."
            }
            action={
              filtersActive ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8"
                  onClick={() => onFiltersChange(EMPTY_AUDIT_FILTERS)}
                >
                  Clear filters
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden md:block">
              <div
                className={cn(
                  "transition-opacity duration-200",
                  auditPaging && "opacity-40 pointer-events-none",
                )}
              >
                <TableScrollArea maxHeight="65vh">
                  <Table>
                    <TableHeader className="sticky top-0 z-20 bg-muted">
                      <TableRow className="border-y border-border/50 hover:bg-transparent">
                        <TableHead className="px-5 h-10 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                          Event
                        </TableHead>
                        <TableHead className="px-3 h-10 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                          Actor
                        </TableHead>
                        <TableHead className="px-3 h-10 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                          Subject
                        </TableHead>
                        <TableHead className="px-3 h-10 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                          Time
                        </TableHead>
                        <TableHead className="w-10 px-3 h-10" />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {auditLogs.map((log, index) => (
                        <React.Fragment key={log.id}>
                          {startsNewDay(auditLogs, index) && (
                            <TableRow className="border-border/40 hover:bg-transparent">
                              <TableCell
                                colSpan={5}
                                className="bg-muted/30 px-5 py-1.5"
                              >
                                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                                  {formatDayLabel(new Date(log.created_at))}
                                </span>
                              </TableCell>
                            </TableRow>
                          )}
                          <AuditTableRow
                            log={log}
                            selected={drawer.id === log.id}
                            actions={rowActions}
                          />
                        </React.Fragment>
                      ))}
                    </TableBody>
                  </Table>
                </TableScrollArea>
              </div>
            </div>

            {/* Mobile view */}
            <div className="md:hidden">
              <div
                className={cn(
                  "divide-y divide-border/40 transition-opacity duration-200",
                  auditPaging && "opacity-40 pointer-events-none",
                )}
              >
                {auditLogs.map((log, index) => (
                  <React.Fragment key={log.id}>
                    {startsNewDay(auditLogs, index) && (
                      <div className="bg-muted/30 px-4 py-1.5">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                          {formatDayLabel(new Date(log.created_at))}
                        </span>
                      </div>
                    )}
                    <AuditCard
                      log={log}
                      selected={drawer.id === log.id}
                      actions={rowActions}
                    />
                  </React.Fragment>
                ))}
              </div>
            </div>

            {auditTotalPages > 1 && (
              <div className="px-4 sm:px-5 py-4 border-t border-border/40 bg-muted/20">
                <PaginationControl
                  currentPage={auditPage}
                  totalPages={auditTotalPages}
                  onPageChange={(p) => fetchAudit(p)}
                  pageSize={auditPageSize}
                  onPageSizeChange={(s) => {
                    setAuditPageSize(s);
                    fetchAudit(1, s);
                  }}
                />
              </div>
            )}
            {auditTotalCapped && auditPage >= auditTotalPages && (
              <p className="border-t border-border/40 px-4 py-3 text-xs text-muted-foreground sm:px-5">
                Narrow the filters to read further back.
              </p>
            )}
          </>
        )}
      </Card>

      <AuditDrawer
        log={openLog}
        hasPrev={openAt > 0}
        hasNext={openAt !== -1 && openAt < rowIds.length - 1}
        onPrev={() => moveDrawer({ type: "prev", ids: rowIds })}
        onNext={() => moveDrawer({ type: "next", ids: rowIds })}
        onClose={() => moveDrawer({ type: "close" })}
        canOpenUsers={canOpenUsers}
        onFilterIp={
          onFilterIp
            ? (ip) => {
                moveDrawer({ type: "close" });
                onFilterIp(ip);
              }
            : undefined
        }
        onFilterRequest={
          onFilterRequest
            ? (id) => {
                moveDrawer({ type: "close" });
                onFilterRequest(id);
              }
            : undefined
        }
      />

      {/* Mobile "on this page" nav: filters + log entries are two distinct
          scroll regions once there are enough log entries to need it. */}
      <AdminMobileTocTrigger
        isOpen={tocOpen}
        onToggle={() => setTocOpen((o) => !o)}
      />
      <AdminMobileToc
        title="Audit Log"
        items={tocItems}
        isOpen={tocOpen}
        onClose={() => setTocOpen(false)}
      />
    </div>
  );
}
