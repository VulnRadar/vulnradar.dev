"use client";

import { useAdminSeed } from "@/components/admin/admin-seed";
import {
  Activity,
  Calendar,
  CalendarCheck,
  Eye,
  Globe,
  KeyRound,
  Lock,
  Mail,
  MailCheck,
  RefreshCw,
  RotateCcw,
  Search,
  Share2,
  UserCheck,
  UserPlus,
  UserX,
  Users,
  Webhook,
  Zap,
} from "lucide-react";
import {
  ADMIN_PANEL_SHAPES,
  statItems,
} from "@/components/admin/shared/panel-skeleton";
import { StatBarSkeleton } from "@/components/admin/shared/skeleton";
import { useId } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { PaginationControl } from "@/components/ui/pagination-control";
import { cn } from "@/lib/ui/utils";
import { useFormatters } from "@/lib/i18n/hooks";
import { useDates, useRoleLabel } from "./panel-text";
import { PLANS, getPlanById } from "@/lib/billing/catalog";
import { staffRolesByRank } from "@/lib/admin/staff-roles";
import { STAFF_ROLES, ROLE_BADGE_STYLES } from "@/lib/config/client-constants";
import {
  AdminPanelHeader,
  EmptyState,
  LOW_PRIORITY_COLUMN,
  SortableHeader,
  TableScrollArea,
  StatStrips,
  type StatStripGroup,
  StatusPill,
  UserAvatar,
  type SortDirection,
} from "@/components/admin/shared";
import type { AdminStats, AdminUser } from "@/components/admin/types";
import { FilterChips } from "@/components/admin/shared/filter-chips";
import {
  billingChipLabel,
  hasActiveUserFilters,
  EMPTY_USER_FILTERS,
  type UserBillingFilter,
  type UserListFilters,
  type UserStatusFilter,
} from "@/components/admin/users/user-filters";
import { ListSearchInput } from "@/components/shared/list-filter-bar";

const STATUS_CHIPS: readonly { id: UserStatusFilter; key: string }[] = [
  { id: "all", key: "chipAll" },
  { id: "disabled", key: "chipDisabled" },
  { id: "unverified", key: "chipUnverified" },
  { id: "no2fa", key: "chipNo2fa" },
];

/** The same recipe as the native selects in the user detail panel. */
const SELECT_CLASS =
  "h-9 rounded-md border border-input bg-background px-3 text-base text-foreground md:text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";

/** Highest rank first, which is the order the directory reads in. */
const ROLE_IDS = staffRolesByRank();

const BILLING_OPTIONS: readonly { id: UserBillingFilter; key: string }[] = [
  { id: "all", key: "anyBilling" },
  { id: "subscribed", key: "subscribed" },
  { id: "past_due", key: "pastDue" },
  { id: "canceling", key: "canceling" },
  { id: "comped", key: "comped" },
];

/** ADMIN_PANEL_SHAPES names its tiles in English; this is each one's key. */
export const STAT_KEYS: Record<string, string> = {
  Accounts: "accounts",
  Usage: "usage",
  "Signups in the last 30 days": "signups",
  "Lifecycle emails": "lifecycle",
  "Total users": "totalUsers",
  "New users (7d)": "newUsers",
  "2FA enabled": "twoFactorEnabled",
  Disabled: "disabled",
  "Google-only left": "googleOnly",
  "Total scans": "totalScans",
  "Scans (24h)": "scans24h",
  "Active API keys": "activeApiKeys",
  "Active webhooks": "activeWebhooks",
  Schedules: "schedules",
  "Shared scans": "sharedScans",
  "Signed up": "signedUp",
  "Ran a scan": "ranScan",
  "Active schedule": "activeSchedule",
  "Active webhook": "activeWebhook",
  "Back a week later": "backAWeek",
  "2FA on": "twoFactorOn",
  "Watch reminders": "watchReminders",
  "Scheduled within 7d": "scheduled7d",
  "Dormant notes": "dormantNotes",
  "Scanned within 14d": "scanned14d",
};

/** Past due reads as the warning it is; leaving is information. */
function BillingChip({ user }: { user: AdminUser }) {
  const t = useTranslations("adminPeople");
  const label = billingChipLabel(user);
  if (!label) return null;
  return (
    <StatusPill tone={label === "Past due" ? "crit" : "neutral"}>
      {t(label === "Past due" ? "users.tab.pastDue" : "users.tab.leaving")}
    </StatusPill>
  );
}

/** A count with its share of the group it was drawn from, as "40%". */
function share(count: number, of: number): string | undefined {
  return count === 0 || of === 0
    ? undefined
    : `${Math.round((count / of) * 100)}%`;
}

/**
 * Admin > People > Users: the growth strip, the directory table and its
 * mobile list.
 *
 * AUDIT-014 qols-01 (partial): every other admin destination is already its
 * own component behind a code-split dynamic import, but this one was ~500
 * lines inlined in app/admin/page.tsx, which is why that file was the
 * outlier it was. Extracted verbatim; the regroup-and-route-split half of
 * that finding is a redesign and is not attempted here.
 *
 * The stat strip stays on this tab rather than the panel's landing view:
 * these are business counters and none of them can go red, which is exactly
 * why qols-02 added a separate health overview to land on.
 */
export function UsersTab({
  stats,
  statsPending,
  users,
  page,
  totalPages,
  total,
  pageSize,
  searchQuery,
  onSearchQueryChange,
  searchLoading,
  filters,
  onFiltersChange,
  sort,
  onToggleSort,
  onRefresh,
  onPageChange,
  onPageSizeChange,
  onOpenUser,
  loading,
}: {
  /** Set by UsersDirectoryBones: the rows are stand-ins. */
  loading?: boolean;
  stats: AdminStats | null;
  /** The counters have not answered yet. */
  statsPending?: boolean;
  users: AdminUser[];
  page: number;
  totalPages: number;
  /** Accounts matching the search and filters, across every page. */
  total: number | null;
  pageSize: number;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  searchLoading: boolean;
  filters: UserListFilters;
  onFiltersChange: (next: UserListFilters) => void;
  sort: { column: "name" | "joined" | null; direction: SortDirection };
  onToggleSort: (column: "name" | "joined") => void;
  onRefresh: () => void;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  onOpenUser: (userId: number) => void;
}) {
  const t = useTranslations("adminPeople");
  const tCommon = useTranslations("adminShell.common");
  const fmt = useFormatters();
  const dates = useDates();
  const roleLabel = useRoleLabel();
  const stat = (label: string) =>
    STAT_KEYS[label] ? t(`users.stats.${STAT_KEYS[label]}`) : label;
  const roleSelectId = useId();
  const planSelectId = useId();
  const billingSelectId = useId();
  const filtersActive = hasActiveUserFilters(filters);
  // An empty page past page 1 means rows exist elsewhere (this page's own rows
  // were removed), so "nobody has registered" would be false.
  const emptyDescription =
    page > 1 ? t("users.tab.emptyPage") : t("users.tab.noneRegistered");

  return (
    // space-y-4: the stat strips and the directory are siblings in a wrapper
    // with no spacing of its own, so the two panels touched.
    <div className="space-y-4">
      {/* Total clears the filters, Disabled and Google-only apply the status
          filter, so those numbers are also the way into the rows behind them. */}
      {/* Held while they load: arriving late they pushed the directory down. */}
      {!stats && statsPending && (
        <StatBarSkeleton
          items={statItems(
            (ADMIN_PANEL_SHAPES.users.statLabels ?? []).map((g) => g.map(stat)),
            (ADMIN_PANEL_SHAPES.users.statTrailing ?? []).map(stat),
          )}
          headingText={(ADMIN_PANEL_SHAPES.users.statHeadingText ?? []).map(
            stat,
          )}
        />
      )}
      {stats && (
        <div data-skeleton-section="stats">
          <StatStrips
            groups={statGroups(
              stats,
              filters,
              filtersActive,
              onFiltersChange,
              stat,
            )}
          />
        </div>
      )}

      <Card data-skeleton-section="directory" className="overflow-hidden">
        <AdminPanelHeader
          icon={Users}
          title={t("users.tab.title")}
          // The subtitle says the two things an operator gets wrong about
          // this table, rather than restating the title: search covers both
          // fields, and the sort is applied by the server across every
          // account, not just the page on screen.
          subtitle={t("users.tab.subtitle")}
          status={
            <Badge
              variant="secondary"
              className={cn(
                "text-[11px] font-medium h-5 px-2 shrink-0 tabular-nums",
                loading && "text-transparent",
              )}
            >
              {/* The rows behind the current search and filters, across every
                  page. It used to be the site-wide user count, so a filter
                  that left three accounts still badged the directory with
                  thousands. */}
              {fmt.number(total ?? Number(stats?.total_users ?? 0))}
            </Badge>
          }
          actions={
            <Button
              variant="outline"
              size="sm"
              className="h-9 px-3 gap-2 border-border/40 shrink-0"
              aria-label={t("users.tab.refreshUsers")}
              onClick={onRefresh}
            >
              <RefreshCw
                className={cn("h-4 w-4", searchLoading && "animate-spin")}
                aria-hidden="true"
              />
              <span className="hidden sm:inline">{tCommon("refresh")}</span>
            </Button>
          }
        >
          <FilterChips
            options={STATUS_CHIPS.map((c) => ({
              id: c.id,
              label: t(`users.tab.${c.key}`),
            }))}
            value={filters.status}
            onChange={(status) => onFiltersChange({ ...filters, status })}
            label={t("users.tab.filterByStatus")}
          />
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <label
                htmlFor={roleSelectId}
                className="text-xs font-medium text-muted-foreground"
              >
                {t("users.tab.role")}
              </label>
              <select
                id={roleSelectId}
                value={filters.role}
                onChange={(e) =>
                  onFiltersChange({ ...filters, role: e.target.value })
                }
                className={SELECT_CLASS}
              >
                <option value="all">{t("users.tab.anyRole")}</option>
                <option value="staff">{t("users.tab.anyStaffRole")}</option>
                {ROLE_IDS.map((role) => (
                  <option key={role} value={role}>
                    {roleLabel(role)}
                  </option>
                ))}
                <option value={STAFF_ROLES.USER}>
                  {t("users.tab.regularUsers")}
                </option>
              </select>
            </div>
            <div className="flex items-center gap-2">
              <label
                htmlFor={planSelectId}
                className="text-xs font-medium text-muted-foreground"
              >
                {t("users.tab.plan")}
              </label>
              <select
                id={planSelectId}
                value={filters.plan}
                onChange={(e) =>
                  onFiltersChange({ ...filters, plan: e.target.value })
                }
                className={SELECT_CLASS}
              >
                <option value="all">{t("users.tab.anyPlan")}</option>
                {PLANS.map((plan) => (
                  <option key={plan.id} value={plan.id}>
                    {plan.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <label
                htmlFor={billingSelectId}
                className="text-xs font-medium text-muted-foreground"
              >
                {t("users.tab.billing")}
              </label>
              <select
                id={billingSelectId}
                value={filters.billing}
                onChange={(e) =>
                  onFiltersChange({
                    ...filters,
                    billing: e.target.value as UserBillingFilter,
                  })
                }
                className={SELECT_CLASS}
              >
                {BILLING_OPTIONS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {t(`users.tab.${option.key}`)}
                  </option>
                ))}
              </select>
            </div>
            {filtersActive && (
              <Button
                variant="ghost"
                size="sm"
                className="h-8"
                onClick={() => onFiltersChange(EMPTY_USER_FILTERS)}
              >
                {t("users.tab.clearFilters")}
              </Button>
            )}
          </div>
          <ListSearchInput
            value={searchQuery}
            onChange={onSearchQueryChange}
            placeholder={t("users.tab.searchPlaceholder")}
            label={t("users.tab.searchLabel")}
          />
        </AdminPanelHeader>
        <CardContent className="p-0">
          {/* Desktop table */}
          <div className="hidden md:block">
            {users.length === 0 ? (
              <EmptyState
                icon={Search}
                title={t("users.tab.noUsers")}
                description={
                  searchQuery
                    ? t("users.tab.noResultsTry", { query: searchQuery })
                    : filtersActive
                      ? t("users.tab.noMatch")
                      : emptyDescription
                }
              />
            ) : (
              <TableScrollArea maxHeight="65vh">
                <Table>
                  <TableHeader className="sticky top-0 z-20 bg-muted">
                    <TableRow className="border-y border-border/50 hover:bg-transparent">
                      <TableHead className="px-5 h-10">
                        <SortableHeader
                          label={t("users.tab.colUser")}
                          active={sort.column === "name"}
                          direction={
                            sort.column === "name" ? sort.direction : null
                          }
                          onClick={() => onToggleSort("name")}
                        />
                      </TableHead>
                      <TableHead
                        className={cn(
                          "px-4 h-10 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground",
                          LOW_PRIORITY_COLUMN,
                        )}
                      >
                        {t("users.tab.colActivity")}
                      </TableHead>
                      <TableHead className="px-4 h-10 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                        {tCommon("status")}
                      </TableHead>
                      <TableHead className="px-4 h-10">
                        <SortableHeader
                          label={t("users.tab.colJoined")}
                          active={sort.column === "joined"}
                          direction={
                            sort.column === "joined" ? sort.direction : null
                          }
                          onClick={() => onToggleSort("joined")}
                        />
                      </TableHead>
                      <TableHead className="px-5 h-10 text-right text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                        {tCommon("actions")}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody
                    className={cn(
                      "transition-opacity duration-200",
                      searchLoading && "opacity-40 pointer-events-none",
                    )}
                  >
                    {users.map((u) => (
                      /* a11y (SC 2.1.1). Clicking the row was the only way to
                         open a user: the only other focusable control in it
                         is Delete. A <tr> is not focusable and had no key
                         handler, so opening a user was impossible with a
                         keyboard. tabIndex + Enter/Space is the fix that does
                         not cost the table its semantics; role="button" here
                         would replace role="row" and break the grid for
                         screen readers. The e.target guard stops the handler
                         firing when Enter/Space is pressed on a control
                         nested inside the row. */
                      <TableRow
                        key={u.id}
                        tabIndex={0}
                        className={cn(
                          "border-border/40 cursor-pointer group focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                          // A disabled account is the one exception this table
                          // exists to surface, and it used to be carried by a
                          // 10px badge in the third column. The row itself now
                          // says it, so it is findable by scanning the left
                          // edge instead of reading every Status cell.
                          u.disabled_at && "bg-destructive/[0.04]",
                        )}
                        onClick={() => onOpenUser(u.id)}
                        onKeyDown={(e) => {
                          if (e.target !== e.currentTarget) return;
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onOpenUser(u.id);
                          }
                        }}
                      >
                        <TableCell className="relative px-5 py-4 pl-6">
                          {u.disabled_at && (
                            <span
                              className="absolute inset-y-0 left-0 w-0.5 bg-destructive"
                              aria-hidden="true"
                            />
                          )}
                          <div className="flex items-center gap-3">
                            <UserAvatar
                              name={u.name}
                              email={u.email}
                              avatarUrl={u.avatar_url}
                            />
                            <div className="min-w-0">
                              <p
                                className={cn(
                                  "text-sm font-medium truncate",
                                  u.disabled_at && "text-muted-foreground",
                                )}
                              >
                                {u.name || t("users.unnamed")}
                              </p>
                              <p className="text-xs text-muted-foreground truncate font-mono">
                                {u.email}
                              </p>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell
                          className={cn("px-4 py-4", LOW_PRIORITY_COLUMN)}
                        >
                          <div className="flex flex-col gap-0.5">
                            <span className="text-sm font-medium font-mono tabular-nums">
                              {Number(u.scan_count)}{" "}
                              <span className="text-muted-foreground font-sans font-normal">
                                {t("users.tab.scanNoun", {
                                  count: Number(u.scan_count),
                                })}
                              </span>
                            </span>
                            <span className="text-xs text-muted-foreground">
                              <span className="font-mono tabular-nums">
                                {Number(u.api_key_count)}
                              </span>{" "}
                              {t("users.tab.apiKeyNoun", {
                                count: Number(u.api_key_count),
                              })}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell className="px-4 py-4">
                          {/* Exceptions only. An "Active" badge rendered on
                              every non-disabled row, which is every row on a
                              healthy page: an always-true badge carries no
                              information and made the one row that IS disabled
                              harder to find, not easier. Absence of a badge is
                              now the normal state. */}
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {u.disabled_at && (
                              <Badge className="bg-destructive/10 text-destructive border-destructive/20 text-[11px] px-2 py-0.5 font-medium">
                                {t("users.tab.disabled")}
                              </Badge>
                            )}
                            {u.role &&
                              u.role !== STAFF_ROLES.USER &&
                              ROLE_BADGE_STYLES[u.role] && (
                                <Badge
                                  className={cn(
                                    ROLE_BADGE_STYLES[u.role],
                                    "text-[11px] px-2 py-0.5 font-medium",
                                  )}
                                >
                                  {roleLabel(u.role)}
                                </Badge>
                              )}
                            {(() => {
                              const effectivePlan = u.gifted_plan || u.plan;
                              if (effectivePlan && effectivePlan !== "free") {
                                const planLabel =
                                  getPlanById(effectivePlan)?.badge?.text ||
                                  effectivePlan;
                                return (
                                  <Badge
                                    className={cn(
                                      "text-[11px] px-2 py-0.5 font-medium",
                                      // --warning, not amber-500. The detail
                                      // panel already paints a gifted plan
                                      // from the token; this copy was the
                                      // untokenised one, so the same fact had
                                      // two greens/ambers on adjacent screens.
                                      u.gifted_plan
                                        ? "bg-[hsl(var(--warning))]/10 text-[hsl(var(--warning))] border-[hsl(var(--warning))]/20"
                                        : "bg-primary/10 text-primary border-primary/20",
                                    )}
                                  >
                                    {u.gifted_plan
                                      ? t("users.tab.planGift", {
                                          plan: planLabel,
                                        })
                                      : planLabel}
                                  </Badge>
                                );
                              }
                              return null;
                            })()}
                            <BillingChip user={u} />
                            {u.totp_enabled && (
                              <Badge className="bg-[hsl(var(--success))]/10 text-[hsl(var(--success))] border-[hsl(var(--success))]/20 text-[11px] px-2 py-0.5 font-medium">
                                2FA
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="px-4 py-4 text-xs text-muted-foreground whitespace-nowrap font-mono tabular-nums">
                          {dates.date(u.created_at)}
                        </TableCell>
                        <TableCell className="px-5 py-4">
                          {/* Visible at rest. It used to be opacity-0 until
                              hover, so the column the header calls "Actions"
                              was blank space on every row and the table had a
                              dead right edge. It brightens on row hover
                              instead of appearing from nothing. */}
                          <div className="flex items-center justify-end">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-8 gap-1.5 text-muted-foreground group-hover:text-foreground group-focus-within:text-foreground transition-colors"
                              asChild
                              onClick={(e) => e.stopPropagation()}
                            >
                              <a
                                href={`/admin?tab=users&user=${u.id}`}
                                aria-label={t("users.tab.viewUser", {
                                  name: u.name || u.email,
                                })}
                                onClick={(e) => {
                                  if (!e.ctrlKey && !e.metaKey) {
                                    e.preventDefault();
                                    onOpenUser(u.id);
                                  }
                                }}
                              >
                                <Eye
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                                <span className="text-xs">
                                  {t("users.tab.view")}
                                </span>
                              </a>
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableScrollArea>
            )}
          </div>

          {/* Mobile list */}
          <div
            data-skeleton-varies="rows"
            className={cn(
              "md:hidden flex flex-col transition-opacity duration-200",
              searchLoading && "opacity-40 pointer-events-none",
            )}
          >
            {users.length === 0 && (
              <EmptyState
                icon={Search}
                title={t("users.tab.noUsers")}
                description={
                  searchQuery
                    ? t("users.tab.noResults", { query: searchQuery })
                    : filtersActive
                      ? t("users.tab.noMatch")
                      : emptyDescription
                }
              />
            )}
            {users.map((u) => (
              <a
                key={u.id}
                href={`/admin?tab=users&user=${u.id}`}
                onClick={(e) => {
                  if (!e.ctrlKey && !e.metaKey) {
                    e.preventDefault();
                    onOpenUser(u.id);
                  }
                }}
                className={cn(
                  "relative flex items-center gap-3 px-5 py-4 pl-6 border-b border-border/40 last:border-0 hover:bg-muted/20 transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  u.disabled_at && "bg-destructive/[0.04]",
                )}
              >
                {u.disabled_at && (
                  <span
                    className="absolute inset-y-0 left-0 w-0.5 bg-destructive"
                    aria-hidden="true"
                  />
                )}
                <UserAvatar
                  name={u.name}
                  email={u.email}
                  size="sm"
                  avatarUrl={u.avatar_url}
                />
                <div className="flex-1 min-w-0">
                  {/* Disabled and role are no longer either/or. The ternary
                      this replaces dropped the role badge the moment an
                      account was disabled, so a disabled admin read as an
                      ordinary disabled user on a phone. */}
                  <div className="flex items-center gap-1.5 mb-0.5 flex-wrap">
                    <p
                      className={cn(
                        "text-sm font-medium truncate",
                        u.disabled_at && "text-muted-foreground",
                      )}
                    >
                      {u.name || t("users.unnamed")}
                    </p>
                    {u.disabled_at && (
                      <Badge className="bg-destructive/10 text-destructive border-destructive/20 text-[11px] px-1.5 shrink-0">
                        {t("users.tab.disabled")}
                      </Badge>
                    )}
                    {u.role &&
                      u.role !== STAFF_ROLES.USER &&
                      ROLE_BADGE_STYLES[u.role] && (
                        <Badge
                          className={cn(
                            ROLE_BADGE_STYLES[u.role],
                            "text-[11px] px-1.5 shrink-0",
                          )}
                        >
                          {roleLabel(u.role)}
                        </Badge>
                      )}
                  </div>
                  <p className="text-xs text-muted-foreground truncate font-mono">
                    {u.email}
                  </p>
                  <div className="flex items-center gap-2 mt-1.5 text-[11px] text-muted-foreground">
                    <span className="font-mono tabular-nums">
                      {t("users.tab.scanCount", {
                        count: Number(u.scan_count),
                      })}
                    </span>
                    <span className="font-mono tabular-nums">
                      {dates.monthDay(u.created_at)}
                    </span>
                    {u.totp_enabled && (
                      <span className="text-[hsl(var(--success))]">2FA</span>
                    )}
                    {(() => {
                      const effectivePlan = u.gifted_plan || u.plan;
                      if (effectivePlan && effectivePlan !== "free") {
                        const label =
                          getPlanById(effectivePlan)?.badge?.text ||
                          effectivePlan;
                        return (
                          <Badge
                            className={cn(
                              "text-[11px] px-1.5 py-0",
                              u.gifted_plan
                                ? "bg-[hsl(var(--warning))]/10 text-[hsl(var(--warning))] border-[hsl(var(--warning))]/20"
                                : "bg-primary/10 text-primary border-primary/20",
                            )}
                          >
                            {label}
                          </Badge>
                        );
                      }
                      return null;
                    })()}
                    <BillingChip user={u} />
                  </div>
                </div>
                <Eye
                  className="h-4 w-4 text-muted-foreground/50 shrink-0"
                  aria-hidden="true"
                />
              </a>
            ))}
          </div>

          {/* Pagination */}
          {(users.length > 0 || page > 1) && (
            <div className="px-5 py-4 border-t border-border/40 bg-muted/20">
              <PaginationControl
                currentPage={page}
                totalPages={totalPages}
                onPageChange={onPageChange}
                pageSize={pageSize}
                onPageSizeChange={onPageSizeChange}
              />
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/**
 * Every number on the page as a tile, in four strips: accounts, usage, how far
 * the last 30 days of signups got, and what the two lifecycle emails brought
 * back.
 */
function statGroups(
  stats: AdminStats,
  filters: UserListFilters,
  filtersActive: boolean,
  onFiltersChange: (next: UserListFilters) => void,
  stat: (english: string) => string,
): StatStripGroup[] {
  const a = stats.activation;
  const cohort = a.new_accounts_30d;
  const googleOnly = filters.status === "google_removed";
  const toggleStatus = (status: UserListFilters["status"]) =>
    onFiltersChange({
      ...filters,
      status: filters.status === status ? "all" : status,
    });
  return [
    {
      heading: stat("Accounts"),
      items: [
        {
          label: stat("Total users"),
          value: Number(stats.total_users),
          icon: Users,
          tone: "primary",
          onClick: () => onFiltersChange(EMPTY_USER_FILTERS),
          active: !filtersActive,
        },
        {
          label: stat("New users (7d)"),
          value: Number(stats.new_users_7d),
          icon: UserPlus,
          tone: "success",
        },
        {
          label: stat("2FA enabled"),
          value: Number(stats.users_with_2fa),
          icon: Lock,
          tone: "success",
        },
        {
          label: stat("Disabled"),
          value: Number(stats.disabled_users),
          icon: UserX,
          tone: "destructive",
          onClick: () => toggleStatus("disabled"),
          active: filters.status === "disabled",
        },
        {
          label: stat("Google-only left"),
          value: Number(stats.google_only_users ?? 0),
          icon: Globe,
          tone: "orange",
          onClick: () => toggleStatus("google_removed"),
          active: googleOnly,
        },
      ],
    },
    {
      heading: stat("Usage"),
      items: [
        {
          label: stat("Total scans"),
          value: Number(stats.total_scans),
          icon: Activity,
          tone: "purple",
        },
        {
          label: stat("Scans (24h)"),
          value: Number(stats.scans_24h),
          icon: Zap,
          tone: "orange",
        },
        {
          label: stat("Active API keys"),
          value: Number(stats.active_api_keys),
          icon: KeyRound,
          tone: "purple",
        },
        {
          label: stat("Active webhooks"),
          value: Number(stats.active_webhooks),
          icon: Webhook,
          tone: "primary",
        },
        {
          label: stat("Schedules"),
          value: Number(stats.active_schedules),
          icon: Calendar,
          tone: "primary",
        },
        {
          label: stat("Shared scans"),
          value: Number(stats.shared_scans),
          icon: Share2,
          tone: "primary",
        },
      ],
    },
    {
      heading: stat("Signups in the last 30 days"),
      items: [
        {
          label: stat("Signed up"),
          value: cohort,
          icon: UserPlus,
          tone: "success",
        },
        {
          label: stat("Ran a scan"),
          value: a.with_completed_scan,
          sub: share(a.with_completed_scan, cohort),
          icon: Activity,
          tone: "purple",
        },
        {
          label: stat("Active schedule"),
          value: a.with_active_schedule,
          sub: share(a.with_active_schedule, cohort),
          icon: CalendarCheck,
          tone: "primary",
        },
        {
          label: stat("Active webhook"),
          value: a.with_active_webhook,
          sub: share(a.with_active_webhook, cohort),
          icon: Webhook,
          tone: "primary",
        },
        {
          label: stat("Back a week later"),
          value: a.returned_after_7d,
          sub: share(a.returned_after_7d, cohort),
          icon: RotateCcw,
          tone: "success",
        },
        {
          label: stat("2FA on"),
          value: a.with_two_factor,
          sub: share(a.with_two_factor, cohort),
          icon: Lock,
          tone: "success",
        },
      ],
    },
    {
      heading: stat("Lifecycle emails"),
      items: [
        {
          label: stat("Watch reminders"),
          value: a.watch_reminded,
          icon: Mail,
          tone: "primary",
        },
        {
          label: stat("Scheduled within 7d"),
          value: a.watch_reminded_scheduled,
          sub: share(a.watch_reminded_scheduled, a.watch_reminded),
          icon: MailCheck,
          tone: "success",
        },
        {
          label: stat("Dormant notes"),
          value: a.dormant_noted,
          icon: Mail,
          tone: "orange",
        },
        {
          label: stat("Scanned within 14d"),
          value: a.dormant_noted_returned,
          sub: share(a.dormant_noted_returned, a.dormant_noted),
          icon: UserCheck,
          tone: "success",
        },
      ],
    },
  ];
}

const STAND_IN: AdminUser = {
  id: 0,
  email: "name@example.com",
  name: "Account name",
  role: STAFF_ROLES.USER,
  avatar_url: null,
  totp_enabled: false,
  tos_accepted_at: null,
  created_at: "2000-01-01T00:00:00Z",
  disabled_at: null,
  email_verified_at: null,
  plan: "free",
  subscription_status: null,
  github_id: null,
  github_email: null,
  github_name: null,
  discord_id: null,
  discord_username: null,
  discord_email: null,
  github_login: null,
  scan_count: 0,
  api_key_count: 0,
};
const STAND_INS = Array.from({ length: 10 }, (_, id) => ({ ...STAND_IN, id }));
const noop = () => {};

/** The directory itself over stand-in rows, so the header, the filters, a row
 *  and the footer are the page's own at every width. */
export function UsersDirectoryBones() {
  const count = useAdminSeed().users ?? STAND_INS.length;
  // No live region: AdminPanelSkeleton around it already announces the load.
  return (
    <div
      aria-hidden
      inert
      className={cn(
        "[&_a_*]:text-transparent [&_a_p]:w-fit [&_a_p]:rounded [&_a_p]:bg-muted [&_tbody_*]:text-transparent [&_tbody_p]:w-fit [&_tbody_p]:rounded [&_tbody_p]:bg-muted",
        "[&_a_p]:motion-safe:animate-pulse [&_tbody_p]:motion-safe:animate-pulse",
      )}
    >
      <UsersTab
        loading
        stats={null}
        users={STAND_INS.slice(0, count)}
        page={1}
        totalPages={Math.ceil(count / 10)}
        total={0}
        pageSize={10}
        searchQuery=""
        onSearchQueryChange={noop}
        searchLoading={false}
        filters={EMPTY_USER_FILTERS}
        onFiltersChange={noop}
        sort={{ column: null, direction: null }}
        onToggleSort={noop}
        onRefresh={noop}
        onPageChange={noop}
        onPageSizeChange={noop}
        onOpenUser={noop}
      />
    </div>
  );
}
