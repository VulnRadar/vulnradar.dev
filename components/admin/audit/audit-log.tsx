"use client";

import {
  Calendar,
  Clock,
  History,
  RefreshCw,
  UserCog,
  Users,
} from "lucide-react";
import React, { useReducer, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useActorName } from "@/components/admin/audit/use-audit-words";

import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { InlineAlert } from "@/components/shared/inline-alert";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import { cn } from "@/lib/ui/utils";
import { useAdminSeed } from "@/components/admin/admin-seed";
import { SKELETON_BLANK } from "@/components/shared/skeleton";
import { PaginationControl } from "@/components/ui/pagination-control";
import {
  AuditDrawer,
  auditDrawerReducer,
} from "@/components/admin/audit/audit-drawer";
import {
  AuditCard,
  AuditTableRow,
  type AuditRowActions,
} from "@/components/admin/audit/audit-row";
import {
  SkeletonRegion,
  StatStrip,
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
import type { AuditEntry, AuditStats } from "@/components/admin/types";
import {
  EMPTY_AUDIT_FILTERS,
  hasActiveAuditFilters,
  type AuditFilters,
} from "@/components/admin/audit/audit-filters";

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
  /** The filter controls: category, search and person filters. */
  filterBar: ReactNode;
  /** The export control. The role gate is the slot owner's. */
  exportMenu: ReactNode;
  /** Open this row's drawer on arrival, for an ?entry= link. */
  initialEntryId?: number | null;
  /** The open drawer's row changed, so the page can keep ?entry= in step. */
  onEntryChange?: (id: number | null) => void;
  /** Narrow the log to this IP. Absent: the drawer does not offer it. */
  onFilterIp?: (ip: string) => void;
  /** Narrow the log to this request id. Absent: the drawer does not offer it. */
  onFilterRequest?: (requestId: string) => void;
}

/**
 * Day separator label. The log is one undifferentiated reverse-chronological
 * stream, so "3d ago" on row 40 told you nothing about where yesterday ended.
 */
function formatDayLabel(
  date: Date,
  locale: string,
  t: (key: "today" | "yesterday") => string,
): string {
  const startOfDay = new Date(date);
  startOfDay.setHours(0, 0, 0, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const daysAgo = Math.round(
    (today.getTime() - startOfDay.getTime()) / 86_400_000,
  );
  if (daysAgo === 0) return t("today");
  if (daysAgo === 1) return t("yesterday");
  return date.toLocaleDateString(locale === "en" ? "en-US" : locale, {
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

/** The rows, as a table and as a phone's list. */
export function AuditEntries({
  logs,
  openId,
  busy,
  actions,
}: {
  logs: AuditEntry[];
  openId: number | null;
  busy: boolean;
  actions: AuditRowActions;
}) {
  const t = useTranslations("adminActivity.log");
  const locale = useLocale();
  return (
    <>
      {/* Desktop table */}
      <div className="hidden md:block">
        <div
          className={cn(
            "transition-opacity duration-200",
            busy && "opacity-40 pointer-events-none",
          )}
        >
          <TableScrollArea maxHeight="65vh">
            <Table>
              <TableHeader className="sticky top-0 z-20 bg-muted">
                <TableRow className="border-y border-border/50 hover:bg-transparent">
                  <TableHead className="px-5 h-10 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    {t("event")}
                  </TableHead>
                  <TableHead className="px-3 h-10 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    {t("actor")}
                  </TableHead>
                  <TableHead className="px-3 h-10 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    {t("subject")}
                  </TableHead>
                  <TableHead className="px-3 h-10 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    {t("time")}
                  </TableHead>
                  <TableHead className="w-10 px-3 h-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {logs.map((log, index) => (
                  <React.Fragment key={log.id}>
                    {startsNewDay(logs, index) && (
                      <TableRow className="border-border/40 hover:bg-transparent">
                        <TableCell
                          colSpan={5}
                          className="bg-muted/30 px-5 py-1.5"
                        >
                          <span
                            suppressHydrationWarning
                            className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
                          >
                            {formatDayLabel(
                              new Date(log.created_at),
                              locale,
                              t,
                            )}
                          </span>
                        </TableCell>
                      </TableRow>
                    )}
                    <AuditTableRow
                      log={log}
                      selected={openId === log.id}
                      actions={actions}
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
            busy && "opacity-40 pointer-events-none",
          )}
        >
          {logs.map((log, index) => (
            <React.Fragment key={log.id}>
              {startsNewDay(logs, index) && (
                <div className="bg-muted/30 px-4 py-1.5">
                  <span
                    suppressHydrationWarning
                    className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
                  >
                    {formatDayLabel(new Date(log.created_at), locale, t)}
                  </span>
                </div>
              )}
              <AuditCard
                log={log}
                selected={openId === log.id}
                actions={actions}
              />
            </React.Fragment>
          ))}
        </div>
      </div>
    </>
  );
}

const NO_ACTIONS: AuditRowActions = { onOpen: () => {}, canOpenUsers: true };

/** The entries while they load: the rows the server already read, blank, or
 *  a page of plain ones. */
export function AuditEntriesBones({ rows }: { rows: number }) {
  const shape = useAdminSeed().audit;
  if (!shape?.logs.length) return <DataTableSkeleton rows={rows} />;
  return (
    <div className={SKELETON_BLANK}>
      <AuditEntries
        logs={shape.logs}
        openId={null}
        busy={false}
        actions={NO_ACTIONS}
      />
      {shape.totalPages > 1 && (
        <div className="border-t border-border/40 bg-muted/20 px-4 py-4 sm:px-5">
          <PaginationControl
            currentPage={1}
            totalPages={shape.totalPages}
            onPageChange={() => {}}
            pageSize={rows}
            onPageSizeChange={() => {}}
          />
        </div>
      )}
    </div>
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
  canOpenUsers,
  loadError = null,
  auditTotalCapped = false,
  filterBar,
  exportMenu,
  initialEntryId = null,
  onEntryChange,
  onFilterIp,
  onFilterRequest,
}: AuditLogProps) {
  const t = useTranslations("adminActivity");
  const tCommon = useTranslations("adminShell.common");
  const actorName = useActorName();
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

  const applyFilters = (patch: Partial<AuditFilters>) =>
    onFiltersChange({ ...filters, ...patch });
  const filtersActive = hasActiveAuditFilters(filters);

  const tocItems: AdminTocItem[] = [
    { id: "audit-filters", label: t("log.tocFilters") },
    { id: "audit-log-entries", label: t("log.tocEntries") },
  ];

  const auditTotalLabel = auditTotalCapped
    ? `${Math.min(auditTotal, AUDIT_COUNT_CAP).toLocaleString()}+`
    : auditTotal.toLocaleString();

  const rowActions: AuditRowActions = {
    onOpen: (id) => moveDrawer({ type: "open", id }),
    onFilterAdmin: (log) =>
      applyFilters({
        admin: { id: log.admin_id as number, label: actorName(log) },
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
        <div data-skeleton-section="stats">
          <StatStrip
            items={[
              {
                label: t("range.24h"),
                icon: Clock,
                tone: "primary",
                value: auditStats.last24h,
                onClick: () =>
                  applyFilters({
                    range: filters.range === "24h" ? "all" : "24h",
                  }),
                active: filters.range === "24h",
              },
              {
                label: t("range.7d"),
                icon: Calendar,
                tone: "primary",
                value: auditStats.last7d,
                onClick: () =>
                  applyFilters({
                    range: filters.range === "7d" ? "all" : "7d",
                  }),
                active: filters.range === "7d",
              },
              {
                label: t("stats.staffActive"),
                icon: UserCog,
                tone: "purple",
                value: auditStats.activeAdmins7d,
              },
              {
                label: t("stats.onAccounts"),
                icon: Users,
                tone: "primary",
                value: auditStats.userActions7d,
              },
            ]}
          />
        </div>
      ) : (
        <StatBarSkeleton
          items={[
            [
              t("range.24h"),
              t("range.7d"),
              t("stats.staffActive"),
              t("stats.onAccounts"),
            ].map((label) => ({ label })),
          ]}
        />
      )}

      {/* Filters */}
      <Card data-skeleton-section="filters" id="audit-filters">
        {/* border-b-0: this card is the header, so the grammar's own divider
            would draw a stray line just above the card border. */}
        <AdminPanelHeader
          icon={History}
          title={t("log.title")}
          subtitle={t("log.subtitle")}
          status={
            <Badge
              variant="secondary"
              className="text-[11px] font-medium h-5 px-2 tabular-nums"
              aria-label={t("log.matching", { total: auditTotalLabel })}
            >
              {auditTotalLabel}
            </Badge>
          }
          className="border-b-0 pb-5"
          actions={
            <>
              {exportMenu}
              <Button
                variant="outline"
                size="sm"
                className="h-9 px-3 gap-2 border-border/40"
                onClick={() => fetchAudit(1)}
                aria-label={t("log.refreshLabel")}
              >
                <RefreshCw
                  className={cn("h-4 w-4", auditPaging && "animate-spin")}
                  aria-hidden="true"
                />
                <span className="hidden sm:inline">{tCommon("refresh")}</span>
              </Button>
            </>
          }
        >
          {filterBar}
        </AdminPanelHeader>
      </Card>

      {/* Log entries */}
      <Card
        data-skeleton-section="entries"
        id="audit-log-entries"
        className="overflow-hidden"
      >
        {view === "loading" ? (
          // auditPageSize, not a literal six: this panel's page size is a
          // control, so a fixed six was wrong for every setting but one.
          <SkeletonRegion label={t("log.loading")}>
            <AuditEntriesBones rows={auditPageSize} />
          </SkeletonRegion>
        ) : view === "error" ? (
          // A log that could not be read is not a log with nothing in it, and
          // this is the one list where that difference matters most.
          <div className="p-4 sm:p-5">
            <InlineAlert tone="error" title={t("log.loadFailed")}>
              <p>{loadError}</p>
              <Button
                variant="outline"
                size="sm"
                className="mt-3 h-8 gap-1.5 text-foreground"
                onClick={() => fetchAudit(auditPage, auditPageSize)}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                {t("log.tryAgain")}
              </Button>
            </InlineAlert>
          </div>
        ) : view === "empty" ? (
          <EmptyState
            icon={History}
            title={filtersActive ? t("log.noMatches") : t("log.empty")}
            description={
              filtersActive ? t("log.noMatchesHelp") : t("log.emptyHelp")
            }
            action={
              filtersActive ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8"
                  onClick={() => onFiltersChange(EMPTY_AUDIT_FILTERS)}
                >
                  {t("filter.clear")}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <AuditEntries
              logs={auditLogs}
              openId={drawer.id}
              busy={auditPaging}
              actions={rowActions}
            />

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
                {t("log.narrow")}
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
        title={t("log.title")}
        items={tocItems}
        isOpen={tocOpen}
        onClose={() => setTocOpen(false)}
      />
    </div>
  );
}
