"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import {
  Users,
  ShieldOff,
  RefreshCw,
  KeyRound,
  Loader2,
  ServerCrash,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppPageShell } from "@/components/shared/app-page-shell";
import { cn } from "@/lib/ui/utils";
import { API, ROUTES } from "@/lib/config/client-constants";
import {
  ADMIN_NAV_GROUPS,
  VALID_TABS,
  canSeeAdminNavItem,
  type AdminNavItem,
  type AdminTabKey,
} from "@/components/admin/nav";
import { resolveAdminTab } from "@/components/admin/tab-aliases";
import {
  getAllQueryParams,
  setQueryParam,
  setQueryParams,
} from "@/lib/ui/url-state";
import {
  AdminPanelSkeleton,
  AdminMobileToc,
  AdminMobileSectionTrigger,
  type AdminTocItem,
  type SortDirection,
} from "@/components/admin/shared";
import { NotificationsSkeleton } from "@/components/admin/panel-skeletons";
import { InlineAlert } from "@/components/shared/inline-alert";
// Static: the audit placeholder already draws it, and arriving after its card
// it pushed the whole log down.
import { AuditFilterBar } from "@/components/admin/audit/audit-filter-bar";
import { UserDetailFallback } from "@/components/admin/users/user-detail-fallback";
import {
  AdminDataSkeleton,
  useAdminTabFromUrl,
} from "@/components/admin/admin-skeleton";
import { useLinkedAccount } from "@/components/admin/hooks/use-linked-account";
import { useUpdateAvailable } from "@/components/admin/hooks/use-update-available";
import { useAdminScroll } from "@/components/admin/hooks/use-admin-scroll";
import { actionSuccessMessage } from "@/components/admin/config";
import {
  hasStaffPermission,
  isStaffRole,
  STAFF_PERMISSIONS,
} from "@/lib/auth/permissions-client";
import {
  EMPTY_AUDIT_FILTERS,
  auditFilterParams,
  type AuditFilters,
} from "@/components/admin/audit/audit-filters";
import {
  AUDIT_URL_CLEARED,
  auditFiltersEqual,
  auditFiltersFromQuery,
  auditFiltersToQuery,
} from "@/components/admin/audit/audit-url-state";
import {
  EMPTY_USER_FILTERS,
  userFilterParams,
  type UserListFilters,
} from "@/components/admin/users/user-filters";
import { useAuth } from "@/components/providers/auth-provider";
import { tourAnchor } from "@/lib/tour/anchors";
import { meHasPassword } from "@/components/admin/shared/admin-reauth-dialog";
import { useVisibleInterval } from "@/lib/hooks/use-visible-interval";
import {
  resolveAdminGate,
  tabNeedsUserList,
  usersFailureView,
} from "@/lib/admin/admin-gate";
import {
  buildHealthRows,
  worseState,
  worstHealthState,
  type HealthMetrics,
  type HealthState,
} from "@/components/admin/features/health-overview-utils";

// Matches queue-status-manager.tsx's own poll interval.
const HEALTH_POLL_INTERVAL_MS = 45_000;

// Import from new admin architecture
import type {
  AdminStats,
  AdminUser,
  UserDetail,
  AuditEntry,
  AuditStats,
  ActiveAdmin,
  BadgeDef,
  Team,
  TeamMember,
} from "@/components/admin/types";
import {
  Toast as AdminToast,
  AdminNavProvider,
} from "@/components/admin/shared";
// Response envelopes for the admin API. Annotating each fetcher's
// res.json() with these turns a route that renames or drops an envelope key
// into a compile error instead of a runtime undefined.
import {
  isTeamDetailResponse,
  type AdminUsersResponse,
  type AdminStatsResponse,
  type AdminAuditResponse,
  type AdminStaffResponse,
  type AdminTeamsResponse,
  type AdminTeamDetailResponse,
  type AdminBadgesResponse,
  type AdminActionResponse,
  type TeamRenameResponse,
  type TeamDeleteResponse,
} from "@/components/admin/types.responses";
import { pageAfterEmpty } from "@/components/admin/users/paging";
import { useViewScroll } from "@/lib/hooks/use-view-scroll";
import {
  canOpenUserRecords,
  loadUserDetail,
} from "@/components/admin/users/user-detail-fetch";
import { useTranslations } from "next-intl";

// Every tab panel is code-split. All of them used to be static imports, so
// one /admin visit downloaded and parsed ~1.3 MB of JavaScript (the second
// heaviest route in the build) to render exactly one panel; user-detail-panel
// alone is 2,900 lines, staff-list 1,200, notifications-manager 1,100. Only
// one panel renders at a time behind its `activeTab === ...` guard, so the
// rest are fetched on demand. ssr:false because this whole page is a client
// component behind an auth gate: there is nothing to server-render.
//
// The `loading` fallback is what actually renders on every visit to a tab, so
// it matters more than app/admin/loading.tsx. It used to be one hardcoded
// shape for all seventeen tabs: a four-cell stat strip over an avatar table,
// with no panel header, inside a second border the panel does not have. Nine
// tabs have no stat strip at all (the strip simply vanished), five have a
// different cell count, and the five that own a purpose-built skeleton showed
// three different shapes on the way to their content. Each panel now names its
// own shape.
// The shape each fallback draws comes from ADMIN_PANEL_SHAPES
// (components/admin/shared/panel-skeleton.tsx), keyed by the same AdminTabKey
// this file switches on, so the fallback, app/admin/loading.tsx and the panel's
// own pre-fetch state cannot describe one tab three different ways. Passing the
// key here rather than a shape object is what makes that true.
//
// The four panels that draw their own loading picture (Backups, Updater,
// Revenue, Site Notifications) get it through AdminPanelSkeleton, which looks
// them up in OWN_PANEL_SKELETONS first, so the fallback and the panel's own
// pre-fetch state are one component and the sequence does not change shape
// between them.
const panel = (
  tab: AdminTabKey,
  load: () => Promise<{ default: React.ComponentType }>,
): React.ComponentType =>
  dynamic(load, {
    ssr: false,
    loading: () => <AdminPanelSkeleton tab={tab} />,
  });

const IPRulesManager = panel("access-rules", () =>
  import("@/components/admin/features/ip-rules-manager").then((m) => ({
    default: m.IPRulesManager,
  })),
);
const BlockedDataManager = panel("blocked-data", () =>
  import("@/components/admin/features/blocked-data-manager").then((m) => ({
    default: m.BlockedDataManager,
  })),
);
const ContentManager = panel("content", () =>
  import("@/components/admin/features/content-manager").then((m) => ({
    default: m.ContentManager,
  })),
);
const ScamReportsManager = panel("scam-reports", () =>
  import("@/components/admin/features/scam-reports-manager").then((m) => ({
    default: m.ScamReportsManager,
  })),
);
const SecurityAlertsManager = panel("security-alerts", () =>
  import("@/components/admin/features/security-alerts-manager").then((m) => ({
    default: m.SecurityAlertsManager,
  })),
);
const SystemSettingsManager = panel("settings", () =>
  import("@/components/admin/features/system-settings-manager").then((m) => ({
    default: m.SystemSettingsManager,
  })),
);
const MassEmailManager = panel("broadcast", () =>
  import("@/components/admin/features/mass-email-manager").then((m) => ({
    default: m.MassEmailManager,
  })),
);
const AIChatsManager = panel("ai-chats", () =>
  import("@/components/admin/features/ai-chats-manager").then((m) => ({
    default: m.AIChatsManager,
  })),
);
const SupportInbox = panel("support-tickets", () =>
  import("@/components/admin/features/support-inbox").then((m) => ({
    default: m.SupportInbox,
  })),
);
// Updater and Backups open with a fact grid; their fallback is their own
// loading picture (OWN_PANEL_SKELETONS), not a stat strip over a table.
const UpdaterManager = panel("updater", () =>
  import("@/components/admin/features/updater-manager").then((m) => ({
    default: m.UpdaterManager,
  })),
);
const BackupManager = panel("backup", () =>
  import("@/components/admin/features/backup-manager").then((m) => ({
    default: m.BackupManager,
  })),
);
const ErrorLogsManager = panel("error-logs", () =>
  import("@/components/admin/features/error-logs-manager").then((m) => ({
    default: m.ErrorLogsManager,
  })),
);
const EmailLogsManager = panel("email-logs", () =>
  import("@/components/admin/features/email-logs-manager").then((m) => ({
    default: m.EmailLogsManager,
  })),
);
const EngineFeedbackManager = panel("engine-feedback", () =>
  import("@/components/admin/features/engine-feedback-manager").then((m) => ({
    default: m.EngineFeedbackManager,
  })),
);
const CheckResearchManager = panel("check-research", () =>
  import("@/components/admin/features/check-research/check-research-manager").then(
    (m) => ({ default: m.CheckResearchManager }),
  ),
);
const QueueStatusManager = panel("queue-status", () =>
  import("@/components/admin/features/queue-status-manager").then((m) => ({
    default: m.QueueStatusManager,
  })),
);
const BillingOverviewManager = panel("billing-overview", () =>
  import("@/components/admin/features/billing-overview-manager").then((m) => ({
    default: m.BillingOverviewManager,
  })),
);
const ReferralsManager = panel("referrals", () =>
  import("@/components/admin/features/referrals/referrals-manager").then(
    (m) => ({ default: m.ReferralsManager }),
  ),
);
const ApiKeyVersionsManager = panel("api-key-versions", () =>
  import("@/components/admin/features/api-key-versions").then((m) => ({
    default: m.ApiKeyVersionsManager,
  })),
);
const HealthOverview = dynamic(
  () =>
    import("@/components/admin/features/health-overview").then((m) => ({
      default: m.HealthOverview,
    })),
  { ssr: false, loading: () => <AdminPanelSkeleton tab="overview" /> },
);

// These six take props, so they keep their own typed dynamic() calls rather
// than going through the prop-less `panel` helper above. The shape still comes
// from the same table.
const NotificationsManager = dynamic(
  () =>
    import("@/components/admin/notifications").then((m) => ({
      default: m.NotificationsManager,
    })),
  { ssr: false, loading: () => <NotificationsSkeleton /> },
);
const UserDetailPanel = dynamic(
  () =>
    import("@/components/admin/users").then((m) => ({
      default: m.UserDetailPanel,
    })),
  {
    ssr: false,
    loading: () => <UserDetailFallback />,
  },
);
// Imported from its own path rather than the components/admin/users barrel:
// the barrel would pull the 2,900-line user-detail-panel into the same chunk
// as the directory table, which is the opposite of what code-splitting these
// panels was for.
const UsersTab = dynamic(
  () =>
    import("@/components/admin/users/users-tab").then((m) => ({
      default: m.UsersTab,
    })),
  { ssr: false, loading: () => <AdminPanelSkeleton tab="users" /> },
);
// The slots the audit log fills: loaded with it, not with the page.
const AuditExportMenu = dynamic(
  () =>
    import("@/components/admin/audit/audit-export-menu").then((m) => ({
      default: m.AuditExportMenu,
    })),
  { ssr: false },
);
const AuditLog = dynamic(
  () =>
    import("@/components/admin/audit").then((m) => ({ default: m.AuditLog })),
  { ssr: false, loading: () => <AdminPanelSkeleton tab="audit" /> },
);
const StaffList = dynamic(
  () =>
    import("@/components/admin/staff").then((m) => ({ default: m.StaffList })),
  { ssr: false, loading: () => <AdminPanelSkeleton tab="admins" /> },
);
const TeamsList = dynamic(
  () =>
    import("@/components/admin/teams").then((m) => ({ default: m.TeamsList })),
  { ssr: false, loading: () => <AdminPanelSkeleton tab="teams" /> },
);

// Derived from VALID_TABS in components/admin/nav.ts rather than hand-
// maintained: it used to be a 21-member union repeating that tuple verbatim,
// so the two could disagree about which destinations exist.
type ActiveTab = AdminTabKey;

type TeamMembersState = {
  team: Team;
  members: TeamMember[];
};

export default function AdminPage() {
  return <AdminContent />;
}

/** The message key for a nav group, from its English label in nav.ts. */
const groupKey = (label: string) => `navGroup.${label.replace(/\W/g, "")}`;

function AdminContent() {
  const t = useTranslations("adminShell");
  // Full paths: the i18n key checks match a template by its static start.
  const tAll = useTranslations();
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [twoFactorLockout, setTwoFactorLockout] = useState(false);
  // Terminal state for a server fault, kept separate from `forbidden` so a
  // 500 or a dropped connection never renders as "Access Denied". 0 means the
  // request never completed (network error / non-JSON body).
  const [loadFailedStatus, setLoadFailedStatus] = useState<number | null>(null);
  // Client-side auth (cached role) so an obvious non-staff visitor is denied
  // before the admin data request would flash the skeleton. The server's 403
  // stays authoritative on top; see resolveAdminGate.
  const { me, isLoading: authLoading } = useAuth();
  const viewerIsStaff = isStaffRole(me?.role);
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [statsPending, setStatsPending] = useState(true);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  // Accounts matching the current search and filters, across every page. Null
  // until the first list answers, so the badge falls back to the site total
  // rather than claiming zero.
  const [usersTotal, setUsersTotal] = useState<number | null>(null);
  const [usersPageSize, setUsersPageSize] = useState(10);
  const [searchQuery, setSearchQuery] = useState("");
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    message: string;
    type: "success" | "error";
  } | null>(null);
  // Lands on the health overview, not the user directory. AUDIT-014
  // qols-02: "is anything wrong right now" used to cost six clicks through
  // six panels, so it was the check that got skipped.
  // Seeded from the URL so the server HTML is already this section's skeleton.
  const [activeTab, setActiveTab] = useState<ActiveTab>(useAdminTabFromUrl());
  const [openingLinked, linkedSettled] = useLinkedAccount(
    useSearchParams()?.get("user"),
  );
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [selectedUser, setSelectedUser] = useState<UserDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  // The detail panel mounts ABOVE the directory it was opened from. On a phone
  // you scroll a long way down the list to find someone, tap them, and the
  // browser holds your scroll offset: the panel is now entirely above the
  // fold and the screen you land on is the bottom of the user list, which
  // reads as the page opening at the bottom. Bringing the panel into view is
  // the whole fix; "start" rather than "nearest" because the panel is taller
  // than a phone viewport, so its top is the only part worth landing on.
  const userDetailRef = useRef<HTMLDivElement | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditEntry[]>([]);
  const [auditPage, setAuditPage] = useState(1);
  const [auditTotalPages, setAuditTotalPages] = useState(1);
  const [auditPageSize, setAuditPageSize] = useState(10);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditTotalCapped, setAuditTotalCapped] = useState(false);
  const [auditStats, setAuditStats] = useState<AuditStats | null>(null);
  // ?entry= from the audit drawer's Copy link. Read once: the drawer owns the
  // open row after that and reports changes back through onEntryChange.
  const [initialAuditEntry] = useState(
    () => Number(getAllQueryParams().entry) || null,
  );
  // The applied filters live here because this page owns the fetch. The ref
  // is what fetchAudit reads, so a page change or a refresh keeps them without
  // every caller passing them along.
  const [auditFilters, setAuditFilters] =
    useState<AuditFilters>(EMPTY_AUDIT_FILTERS);
  const auditFiltersRef = useRef<AuditFilters>(EMPTY_AUDIT_FILTERS);
  // The newest audit request. Typing in the search box and clicking a chip
  // each start one, and an older answer landing late would show the rows of a
  // filter that is no longer on screen.
  const auditRequestRef = useRef(0);
  const [teams, setTeams] = useState<
    {
      id: number;
      name: string;
      slug: string;
      created_at: string;
      owner_id: number;
      owner_email: string;
      owner_name: string | null;
      owner_avatar_url: string | null;
      member_count: number;
    }[]
  >([]);
  const [teamsLoading, setTeamsLoading] = useState(false);
  /**
   * Why the list is empty, when it is empty for a reason.
   *
   * The tab opens for moderator and above; the route needs VIEW_ALL_TEAMS,
   * which moderators do not hold. The 403 was swallowed and the panel said
   * "No teams yet", which is a claim about the product rather than about the
   * request.
   */
  const [teamsError, setTeamsError] = useState<string | null>(null);
  const [teamsPage, setTeamsPage] = useState(1);
  const [teamsTotalPages, setTeamsTotalPages] = useState(1);
  // Teams matching the search, across every page; the directory badge reads
  // it. Null until the first list answers.
  const [teamsTotal, setTeamsTotal] = useState<number | null>(null);
  const [teamsPageSize, setTeamsPageSize] = useState(10);
  const [teamsSearch, setTeamsSearch] = useState("");
  const [teamMembers, setTeamMembers] = useState<TeamMembersState | null>(null);
  const [teamMembersLoading, setTeamMembersLoading] = useState(false);
  // Why the member list is empty, when it is empty for a reason: a failed
  // request is not "This team has no members".
  const [teamMembersError, setTeamMembersError] = useState<string | null>(null);
  const [activeAdmins, setActiveAdmins] = useState<ActiveAdmin[]>([]);
  const [adminsLoading, setAdminsLoading] = useState(false);
  const [adminsError, setAdminsError] = useState<string | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  // The role the users request reported. Until it answers, the signed-in
  // session's own role stands in, so every tab but Users can render without
  // waiting on that request; the server's verdict still wins once it lands.
  const [serverRole, setServerRole] = useState<string | null>(null);
  const callerRole = serverRole ?? me?.role ?? "user";
  // A debounced search that failed: the rows are the previous query's, so they
  // are shown as stale rather than passed off as this search's results.
  const [searchFailed, setSearchFailed] = useState(false);
  const [auditLoadError, setAuditLoadError] = useState<string | null>(null);
  // True until the first answer: false drew the empty log for a frame.
  const [auditPaging, setAuditPaging] = useState(true);
  const [allBadges, setAllBadges] = useState<BadgeDef[]>([]);
  const [userSort, setUserSort] = useState<{
    column: "name" | "joined" | null;
    direction: SortDirection;
  }>({ column: null, direction: null });
  const updateAvailable = useUpdateAvailable();
  // Health lives at the page level rather than inside the overview panel so
  // the worst state can be mirrored onto the nav item as a coloured dot: an
  // operator sitting on any other tab still sees that something went red.
  const [health, setHealth] = useState<HealthMetrics | null>(null);
  const [healthLoading, setHealthLoading] = useState(true);
  const [healthRefreshing, setHealthRefreshing] = useState(false);
  const [healthFailed, setHealthFailed] = useState(false);
  // Read at fire time by fetchData, which is a stable useCallback with no
  // deps: without the ref, paging or searching would drop the active sort.
  const userSortRef = useRef<{
    column: "name" | "joined" | null;
    direction: SortDirection;
  }>({ column: null, direction: null });
  const [userFilters, setUserFilters] =
    useState<UserListFilters>(EMPTY_USER_FILTERS);
  // Read at fire time for the same reason userSortRef is: fetchData is a
  // stable callback, and paging or searching must not drop the filters.
  const userFiltersRef = useRef<UserListFilters>(EMPTY_USER_FILTERS);
  const teamsSearchInitRef = useRef(false);
  const fetchTeamsRef = useRef<
    ((p?: number, search?: string, limit?: number) => Promise<void>) | null
  >(null);

  const showToast = useCallback(
    (message: string, type: "success" | "error") => {
      setToast({ message, type });
    },
    [setToast],
  );

  // Sync user/tab selection with URL query params
  const updateUrlWithUser = useCallback(
    (userId: number | null, tab?: string, replace = true) => {
      const updates: Record<string, string | null> = {};
      if (tab) updates.tab = tab;
      else updates.tab = null;
      // admin: bare user id is unambiguous in this scope (the only
      // param set when on the users tab is the user id), so we just
      // use the number directly. Reads back as `parseInt(user, 10)`.
      updates.user = userId ? String(userId) : null;
      const opts = { replace } as { replace: boolean };
      const keys = Object.keys(updates);
      if (keys.length === 0) return;
      if (keys.length === 1) {
        setQueryParam(keys[0], updates[keys[0]], opts);
      } else {
        setQueryParams(updates, opts);
      }
    },
    [],
  );

  // FETCH FUNCTIONS - must be defined before handleHashChange
  // The newest list request. A search keystroke, a page click and a refresh
  // each start one, and an older answer landing after a newer one used to
  // overwrite it, so the table showed the results of the previous query.
  const usersRequestRef = useRef(0);

  // One transient failure after the page is up (a refetch after a write, a
  // page change, a sort) used to replace every tab with the full-page error.
  // Only the first load has nothing on screen to keep.
  const failUsersLoad = useCallback(
    (isInitial: boolean, status: number) => {
      if (usersFailureView(isInitial) === "page") {
        setLoadFailedStatus(status);
      } else {
        setToast({
          message: t("errors.usersStale"),
          type: "error",
        });
      }
      setLoading(false);
      setSearchLoading(false);
    },
    [t],
  );

  const fetchData = useCallback(
    async function loadUsers(
      p: number,
      search: string,
      isInitial: boolean,
      limit: number,
      sort?: { column: "name" | "joined" | null; direction: SortDirection },
    ): Promise<void> {
      const requestId = ++usersRequestRef.current;
      if (isInitial) setLoading(true);
      else setSearchLoading(true);
      try {
        const params = new URLSearchParams({
          page: String(p),
          limit: String(limit),
        });
        if (search.trim()) params.set("search", search.trim());
        for (const [key, value] of userFilterParams(userFiltersRef.current)) {
          params.set(key, value);
        }
        // Sort is applied by the server across the whole table. Passed as an
        // argument rather than read from state so the header control can
        // refetch with its new value before the state update commits.
        const activeSort = sort ?? userSortRef.current;
        if (activeSort.column && activeSort.direction) {
          params.set("sort", activeSort.column);
          params.set("dir", activeSort.direction);
        }
        const res = await fetch(`${API.ADMIN}?${params}`);
        if (requestId !== usersRequestRef.current) return;
        if (res.status === 403) {
          const data = await res.json().catch(() => null);
          if (data?.code === "2fa_required") setTwoFactorLockout(true);
          setForbidden(true);
          setLoading(false);
          setSearchLoading(false);
          return;
        }
        // Anything else that is not ok is a server fault, not an
        // authorization one. It used to fall through to res.json() and land
        // in the catch below, which called setForbidden(true) and told the
        // operator their account lacked permission during an outage: the
        // wrong debugging path, with no retry and no status code anywhere.
        if (!res.ok) {
          failUsersLoad(isInitial, res.status);
          return;
        }
        const data: AdminUsersResponse | null = await res
          .json()
          .catch(() => null);
        if (requestId !== usersRequestRef.current) return;
        if (!data) {
          failUsersLoad(isInitial, res.status);
          return;
        }
        // The page the operator was on no longer exists: its last row was
        // deleted, or another admin removed accounts. An empty page past the
        // end read as "No users have registered yet" with no pagination to
        // get back, so ask for the last page that has rows instead.
        const lastPage = pageAfterEmpty(
          p,
          data.users.length,
          data.total,
          data.totalPages,
        );
        if (lastPage !== null) {
          return loadUsers(lastPage, search, isInitial, limit, sort);
        }
        setLoadFailedStatus(null);
        setSearchFailed(false);
        setUsers(data.users);
        setPage(data.page);
        setTotalPages(data.totalPages);
        setUsersTotal(data.total);
        if (data.callerRole) setServerRole(data.callerRole);
      } catch (error) {
        if (requestId !== usersRequestRef.current) return;
        console.error("Failed to fetch admin data", error);
        failUsersLoad(isInitial, 0);
        return;
      }
      setLoading(false);
      setSearchLoading(false);
    },
    [failUsersLoad],
  );

  // The aggregate counters, apart from the list. Fetched on mount and after a
  // mutation, and not on paging, searching or sorting: those used to recompute
  // ten COUNT subqueries per request and discard the answer.
  const fetchStats = useCallback(async () => {
    try {
      const res = await fetch(`${API.ADMIN}?section=stats`);
      if (!res.ok) return;
      const data: AdminStatsResponse = await res.json();
      setStats(data.stats);
    } catch (error) {
      console.error("Failed to fetch admin stats", error);
    } finally {
      setStatsPending(false);
    }
  }, []);

  const fetchAudit = useCallback(
    async (
      p = 1,
      limit = auditPageSize,
      filters: AuditFilters = auditFiltersRef.current,
    ) => {
      const requestId = ++auditRequestRef.current;
      setAuditPaging(true);
      setAuditLoadError(null);
      try {
        // The filters run on the server, over the whole log. They used to be
        // applied to the ten rows already on screen.
        const params = auditFilterParams(filters);
        params.set("page", String(p));
        params.set("limit", String(limit));
        const res = await fetch(`${API.ADMIN}/audit-log?${params}`);
        const data: AdminAuditResponse = await res
          .json()
          .catch(() => ({}) as AdminAuditResponse);
        if (requestId !== auditRequestRef.current) return;
        // res.ok, and an array check on what came back.
        //
        // Without them an error body (403, 500) left data.logs undefined,
        // which the AuditEntry[] type let through unchallenged, and the audit
        // component then called .filter on it during render. That throws a
        // TypeError to the route error boundary, so the WHOLE admin panel
        // went down, not the tab: one endpoint returning an error body took
        // out users, teams, settings and everything else with it.
        if (!res.ok || !Array.isArray(data.logs)) {
          setAuditLogs([]);
          setAuditTotal(0);
          setAuditTotalCapped(false);
          setAuditLoadError(
            res.status === 403
              ? t("errors.auditForbidden")
              : t("errors.auditFailed"),
          );
          return;
        }
        setAuditLogs(data.logs);
        setAuditPage(data.page);
        setAuditTotalPages(data.totalPages);
        setAuditTotal(data.total);
        setAuditTotalCapped(data.totalCapped === true);
        setAuditStats(data.stats ?? null);
      } catch (error) {
        if (requestId !== auditRequestRef.current) return;
        console.error("Failed to fetch audit logs", error);
        setAuditLogs([]);
        setAuditTotal(0);
        setAuditTotalCapped(false);
        setAuditLoadError(t("errors.auditFailed"));
      } finally {
        // In finally: the rejected-response early return above skipped it, so
        // a failed load left the table dimmed and unclickable for good. Only
        // the newest request clears it: an older one finishing first must not
        // un-dim a table still waiting on the newer answer.
        if (requestId === auditRequestRef.current) setAuditPaging(false);
      }
    },
    [auditPageSize, t],
  );

  const applyAuditFilters = useCallback(
    (next: AuditFilters) => {
      auditFiltersRef.current = next;
      setAuditFilters(next);
      // The address bar follows the filters, so the view is a link. A filter
      // change replaces the entry rather than pushing one per click. Without
      // this, handleQueryChange (which re-runs whenever fetchAudit changes
      // identity, e.g. on a page-size change) would read a stale param back
      // and put a cleared chip on again.
      setQueryParams(auditFiltersToQuery(next), { replace: true });
      void fetchAudit(1, auditPageSize, next);
    },
    [fetchAudit, auditPageSize],
  );

  const fetchActiveAdmins = useCallback(async () => {
    setAdminsLoading(true);
    try {
      const res = await fetch(`${API.ADMIN}?section=active-admins`);
      const data: AdminStaffResponse = await res.json();
      // `|| []` on its own turns a permission denial into the confident claim
      // that this deployment has no staff. Distinguishing them is the point:
      // an empty list means there is nobody, a failure means we could not
      // ask. It said so here and then set [] anyway, and the early return
      // skipped setAdminsLoading(false), so a failure left the skeleton up.
      if (!res.ok) {
        setActiveAdmins([]);
        setAdminsError(
          res.status === 403
            ? t("errors.staffForbidden")
            : t("errors.staffFailed"),
        );
        return;
      }
      setAdminsError(null);
      setActiveAdmins(Array.isArray(data.admins) ? data.admins : []);
    } catch {
      setAdminsError(t("errors.staffFailed"));
    } finally {
      setAdminsLoading(false);
    }
  }, [t]);

  // The newest teams request. Searching fires one per keystroke after the
  // debounce, and an older answer landing late replaced the newer one.
  const teamsRequestRef = useRef(0);

  const fetchTeams = useCallback(
    async function loadTeams(
      p = 1,
      search?: string,
      limit = teamsPageSize,
    ): Promise<void> {
      const requestId = ++teamsRequestRef.current;
      setTeamsLoading(true);
      try {
        // limit follows the page-size selector. It used to be hardcoded to
        // "10", so picking 50 highlighted the button and still returned 10.
        // Taken as an argument as well as from state so the selector can
        // pass its new value before the state update has committed.
        const params = new URLSearchParams({
          page: String(p),
          limit: String(limit),
        });
        const searchTerm = search !== undefined ? search : teamsSearch;
        if (searchTerm.trim()) params.set("search", searchTerm.trim());
        // A res.ok branch.
        //
        // The tab is opened by anyone at moderator or above, and the route
        // needs VIEW_ALL_TEAMS, which moderators do not hold. The 403 was
        // discarded by `|| []`, so every moderator who opened Teams was told
        // "No teams yet: teams created by users will appear here", which is a
        // confident factual claim about the product manufactured out of a
        // permission denial.
        const res = await fetch(`${API.ADMIN}/teams?${params}`);
        const data: AdminTeamsResponse = await res.json();
        if (requestId !== teamsRequestRef.current) return;
        if (!res.ok) {
          setTeams([]);
          setTeamsError(
            res.status === 403
              ? t("errors.teamsForbidden")
              : t("errors.teamsFailed"),
          );
          return;
        }
        const rows = Array.isArray(data.teams) ? data.teams : [];
        // The page the operator was on is gone (its last team was deleted):
        // go to the last page that has rows rather than showing an empty one
        // with no pagination to get back.
        const lastPage = pageAfterEmpty(
          p,
          rows.length,
          data.total,
          data.totalPages,
        );
        if (lastPage !== null) return loadTeams(lastPage, search, limit);
        setTeamsError(null);
        setTeams(rows);
        setTeamsPage(data.page || 1);
        setTeamsTotalPages(data.totalPages || 1);
        setTeamsTotal(typeof data.total === "number" ? data.total : null);
      } catch {
        if (requestId !== teamsRequestRef.current) return;
        setTeamsError(t("errors.teamsFailed"));
      } finally {
        // In finally: the early return above skipped this, so the 403 a
        // moderator gets kept the skeleton up and teamsError never showed.
        // Only the newest request clears it, or an answer that was dropped as
        // stale would drop the skeleton under the one still loading.
        if (requestId === teamsRequestRef.current) setTeamsLoading(false);
      }
    },
    [teamsSearch, teamsPageSize, t],
  );

  // Keep ref in sync with latest fetchTeams so debounced effect can call it
  // without re-running on every callback recreation.
  useEffect(() => {
    fetchTeamsRef.current = fetchTeams;
  }, [fetchTeams]);

  // Which open of the detail panel the answer in flight belongs to. Opening
  // account 7 and then 9 before 7 answers must not leave 7 on screen.
  const detailRequestRef = useRef(0);

  const fetchUserDetail = useCallback(
    async (userId: number, skipUrlUpdate = false, refresh = false) => {
      const requestId = ++detailRequestRef.current;
      setDetailLoading(true);
      // A reload after the operator's own write (refresh) is not logged by the
      // route as a view of the account.
      const outcome = await loadUserDetail(userId, refresh);
      linkedSettled();
      if (requestId !== detailRequestRef.current) return;
      if (outcome.ok) {
        setSelectedUser(outcome.detail);
        if (!skipUrlUpdate) updateUrlWithUser(userId, activeTab, false);
      } else {
        // An error body used to be stored as the selected user, and the panel
        // then read `.user.id` off it during render: a 404 from a stale link
        // took the whole admin panel to the route error boundary. Say why,
        // show the list, and take the dead id out of the address bar so a
        // reload does not do it again. A failed reload keeps the record on
        // screen, which is still the last true thing known about it.
        //
        // Only the user parameter is removed, and the tab is left as the
        // address bar has it: this callback can be the one created before
        // ?tab=users was applied, and its activeTab would rewrite the tab
        // back to the overview.
        showToast(
          outcome.status === 403
            ? t("userDetail.forbidden")
            : outcome.status === 404
              ? t("userDetail.gone")
              : t("userDetail.failed"),
          "error",
        );
        if (!refresh) {
          setSelectedUser(null);
          setQueryParam("user", null, { replace: true });
        }
      }
      setDetailLoading(false);
    },
    [activeTab, updateUrlWithUser, showToast, linkedSettled, t],
  );

  const fetchHealth = useCallback(async (isInitial = false) => {
    if (isInitial) setHealthLoading(true);
    else setHealthRefreshing(true);
    try {
      const res = await fetch(`${API.ADMIN}/health`);
      if (res.ok) {
        setHealth((await res.json()) as HealthMetrics);
        setHealthFailed(false);
      } else {
        setHealthFailed(true);
      }
    } catch {
      setHealthFailed(true);
    }
    setHealthLoading(false);
    setHealthRefreshing(false);
  }, []);

  const badgesLoadedRef = useRef(false);
  const fetchAllBadges = useCallback(async () => {
    try {
      const res = await fetch(`${API.ADMIN}?section=badges`);
      if (res.ok) {
        const data: AdminBadgesResponse = await res.json();
        setAllBadges(data.badges || []);
        badgesLoadedRef.current = true;
      }
    } catch {
      /* ignore */
    }
  }, []);

  // Parse query params and load corresponding data
  const handleQueryChange = useCallback(() => {
    if (typeof window === "undefined") return;
    const params = getAllQueryParams();
    const tab = resolveAdminTab(params.tab);
    const user = params.user;
    if (tab && tab !== params.tab) {
      // An old id from a link in mail already sent (?tab=support). Rewriting
      // the address bar means a bookmark or a share made from here carries the
      // id the panel routes on; the other parameters (?view=contact) stay.
      setQueryParam("tab", tab, { replace: true });
    }
    if (!tab && !user) {
      setQueryParam("tab", "overview", { replace: true });
      setSelectedUser(null);
      return;
    }

    let foundUser = false;
    if (tab && VALID_TABS.includes(tab as (typeof VALID_TABS)[number])) {
      setActiveTab(tab as typeof activeTab);
      if (tab === "audit") {
        // The address bar is the filters: ?who=system&sev=warning is a link,
        // and ?targetUserId=N is the one the user panel's Account history
        // card still ends in.
        const fromUrl = auditFiltersFromQuery(params);
        if (auditFiltersEqual(fromUrl, auditFiltersRef.current)) {
          fetchAudit();
        } else {
          applyAuditFilters(fromUrl);
        }
      }
      if (tab === "admins") fetchActiveAdmins();
      if (tab === "teams") fetchTeams();
    }
    if (user && user !== "") {
      const id = parseInt(user, 10);
      if (!isNaN(id) && id > 0) {
        fetchUserDetail(id, true);
        foundUser = true;
      }
    }
    if (!foundUser) setSelectedUser(null);
  }, [
    fetchAudit,
    applyAuditFilters,
    fetchActiveAdmins,
    fetchTeams,
    fetchUserDetail,
  ]);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- reads the URL's query string (an external system) to seed tab/filter state, then subscribes to popstate for back/forward navigation
    handleQueryChange();
    window.addEventListener("popstate", handleQueryChange);
    return () => window.removeEventListener("popstate", handleQueryChange);
  }, [handleQueryChange]);

  // What AdminLink calls: write the destination into history, then read the
  // tab and user back out of it, which is all a popstate would have done. The
  // page does not listen for pushState itself, so a bare next/link here would
  // change the address bar and leave the tab as it was.
  const navigateAdmin = useCallback(
    (href: string) => {
      window.history.pushState(null, "", href);
      handleQueryChange();
    },
    [handleQueryChange],
  );

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-tab-change: setState only fires after the request resolves, not synchronously in this effect
    if (activeTab === "audit") fetchAudit();
    if (activeTab === "admins") fetchActiveAdmins();
  }, [activeTab, fetchActiveAdmins, fetchAudit]);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-mount: setState only fires after the request resolves, not synchronously in this effect
    fetchData(1, "", true, 10);
    fetchHealth(true);
  }, [fetchData, fetchHealth]);

  // The counters feed only the Users tab (ten sub-selects, three of them over
  // scan_history), so they load when that tab first shows, not on every visit
  // to Revenue or the audit log. Writes on the tab refresh them themselves.
  const statsRequestedRef = useRef(false);
  useEffect(() => {
    if (!viewerIsStaff || activeTab !== "users" || statsRequestedRef.current) {
      return;
    }
    statsRequestedRef.current = true;
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-first-show: setState only fires after the request resolves, not synchronously in this effect
    void fetchStats();
  }, [viewerIsStaff, activeTab, fetchStats]);

  // The badge catalogue is only read by the open user record, so it loads when
  // one opens, and again only if the first try failed.
  const openUserId = selectedUser?.user?.id;
  useEffect(() => {
    if (openUserId === undefined || badgesLoadedRef.current) return;
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-open: setState only fires after the request resolves, not synchronously in this effect
    void fetchAllBadges();
  }, [openUserId, fetchAllBadges]);

  // Same cadence as queue-status-manager's own poll. Cheap: seven bounded
  // aggregates in one request, and it is what keeps the nav dot honest while
  // the operator is sitting on another tab. Not started for a visitor the
  // server already refused: the deny screen has no dot to keep honest, and
  // polling a 403 every 45 seconds for as long as that tab stays open is
  // pure noise in the rate limiter and the logs.
  //
  // Visible tabs only. This was a raw setInterval, and each tick runs six
  // aggregates plus a readdir and stat of every backup file, so an /admin tab
  // forgotten in the background cost about eight queries and a directory scan
  // every 45 seconds for as long as the browser stayed open. A null delay is
  // "not polling", which is what the forbidden screen wants.
  useVisibleInterval(
    () => fetchHealth(false),
    forbidden ? null : HEALTH_POLL_INTERVAL_MS,
  );

  // The team whose members the modal is waiting on. Closing the modal and
  // opening another team before the first answers must not paint the first
  // team's people under the second team's name.
  const teamMembersRequestRef = useRef(0);

  async function fetchTeamMembers(teamId: number) {
    const requestId = ++teamMembersRequestRef.current;
    setTeamMembersLoading(true);
    setTeamMembersError(null);
    try {
      const res = await fetch(API.ADMIN_TEAM(teamId));
      const data: AdminTeamDetailResponse | null = await res
        .json()
        .catch(() => null);
      if (requestId !== teamMembersRequestRef.current) return;
      if (!res.ok || !isTeamDetailResponse(data) || data.team.id !== teamId) {
        setTeamMembers(null);
        setTeamMembersError(
          res.status === 403
            ? t("errors.membersForbidden")
            : res.status === 404
              ? t("errors.teamGone")
              : t("errors.membersFailed"),
        );
        return;
      }
      setTeamMembers(data);
    } catch {
      if (requestId !== teamMembersRequestRef.current) return;
      setTeamMembers(null);
      setTeamMembersError(t("errors.membersFailed"));
    } finally {
      if (requestId === teamMembersRequestRef.current) {
        setTeamMembersLoading(false);
      }
    }
  }

  // A refusal is returned rather than toasted: the rename dialog shows it in
  // place and stays open with the name as typed. A toast sat under the
  // dialog's scrim, and the inline editor this replaced had already closed.
  async function handleTeamRename(
    teamId: number,
    newName: string,
  ): Promise<{ ok: boolean; error?: string }> {
    setActionLoading(`team-rename-${teamId}`);
    try {
      const res = await fetch(`${API.ADMIN}/teams`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ teamId, name: newName }),
      });
      if (res.ok) {
        showToast(t("toast.teamRenamed"), "success");
        fetchTeams(teamsPage);
        return { ok: true };
      }
      const data: TeamRenameResponse = await res.json();
      return { ok: false, error: data.error || t("errors.teamRenameFailed") };
    } catch {
      return { ok: false, error: t("errors.teamRenameFailed") };
    } finally {
      setActionLoading(null);
    }
  }

  async function handleTeamDelete(teamId: number) {
    setActionLoading(`team-delete-${teamId}`);
    try {
      const res = await fetch(`${API.ADMIN}/teams`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ teamId }),
      });
      if (res.ok) {
        showToast(t("toast.teamDeleted"), "success");
        fetchTeams(teamsPage);
      } else {
        const data: TeamDeleteResponse = await res.json();
        showToast(data.error || t("errors.teamDeleteFailed"), "error");
      }
    } catch {
      showToast(t("errors.teamDeleteFailed"), "error");
    }
    setActionLoading(null);
  }

  // The list, the counters and the open record, once, after the operator's
  // own write. The record is fetched with the refresh flag so it is not
  // logged as a fresh view of the account.
  async function refreshAfterWrite(userId: number) {
    await Promise.all([
      fetchData(page, searchQuery, false, usersPageSize),
      fetchStats(),
    ]);
    if (selectedUser && selectedUser.user?.id === userId) {
      await fetchUserDetail(userId, true, true);
    }
  }

  async function handleAction(
    userId: number,
    action: string,
    extra?: Record<string, unknown>,
    // `toast` lets a batched caller collapse N per-item toasts into one
    // summary: the badge multi-select in user-detail-panel commits up to a
    // dozen award/revoke PATCHes in one save and used to fire a separate
    // "Badge awarded." for each, which stacked and told the operator nothing
    // about the batch as a whole. Pass a string to override the label, or
    // false to stay silent. Not part of `extra`, which is sent as request body.
    //
    // `refetch: false` leaves the list, stats and open record as they are. A
    // save that makes several writes passes it on each and calls
    // refreshAfterWrite once at the end: every reload of the record is a
    // round trip, and each used to write its own "viewed this account" row.
    options?: { toast?: string | false; refetch?: boolean },
  ): Promise<{
    ok: boolean;
    error?: string;
    change?: { field: string; oldValue: string; newValue: string };
    secondFactor?: unknown;
    stepUp?: boolean;
  }> {
    setActionLoading(`${userId}-${action}`);
    let result: {
      ok: boolean;
      error?: string;
      change?: { field: string; oldValue: string; newValue: string };
      secondFactor?: unknown;
      stepUp?: boolean;
    };
    try {
      const res = await fetch(API.ADMIN, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, action, ...extra }),
      });
      const data: AdminActionResponse = await res.json();
      if (res.ok) {
        if (action === "create_badge" || action === "delete_badge") {
          fetchAllBadges();
        }
        if (options?.toast !== false) {
          // A message the server wrote beats the generic label: it says what
          // actually happened, which is not always what was asked for (a
          // credit removal that took only what was left, a force logout that
          // left the API keys alone).
          showToast(
            options?.toast ||
              actionSuccessMessage(action, data, (key) => t(`toast.${key}`)),
            "success",
          );
        }
        // Skip refetch for badge award/revoke - onBadgesChanged handles optimistic UI update
        if (
          options?.refetch !== false &&
          action !== "award_badge" &&
          action !== "revoke_badge"
        ) {
          if (action === "delete") {
            await Promise.all([
              fetchData(page, searchQuery, false, usersPageSize),
              fetchStats(),
            ]);
            if (selectedUser && selectedUser.user?.id === userId) {
              setSelectedUser(null);
              updateUrlWithUser(null, activeTab);
            }
          } else {
            await refreshAfterWrite(userId);
          }
        }
        result = { ok: true, change: data.change };
      } else {
        // The delete's 409 is a code for the Data tab, not a sentence. Here it
        // means a member joined one of the user's teams after this record loaded.
        const error =
          data.error === "team_ownership" ? t("errors.ownsTeam") : data.error;
        showToast(error || t("errors.actionFailed"), "error");
        result = {
          ok: false,
          error,
          ...(data.secondFactor !== undefined
            ? { secondFactor: data.secondFactor }
            : {}),
          // The mailed first-factor step-up the server found missing or run
          // out (lib/auth/reauth.ts), so the confirmation can ask for a new
          // code instead of showing "Confirmed" over the refusal.
          ...(data.stepUp === true ? { stepUp: true } : {}),
        };
      }
    } catch {
      showToast(t("errors.actionFailed"), "error");
      result = { ok: false, error: t("errors.actionFailed") };
    }
    setActionLoading(null);
    return result;
  }

  const searchInitRef = useRef(false);

  // Debounced server-side search
  useEffect(() => {
    if (!searchInitRef.current) {
      searchInitRef.current = true;
      return;
    }
    setSearchLoading(true);
    const timeout = setTimeout(async () => {
      const requestId = ++usersRequestRef.current;
      try {
        // Carry the chosen page size; omitting it made the server fall back to
        // its default while the pagination control still showed usersPageSize,
        // so totalPages was recomputed for the wrong size.
        const params = new URLSearchParams({
          page: "1",
          limit: String(usersPageSize),
        });
        if (searchQuery.trim()) params.set("search", searchQuery.trim());
        for (const [key, value] of userFilterParams(userFiltersRef.current)) {
          params.set(key, value);
        }
        // Sort too: this request used to drop it, so searching while sorted
        // by Joined handed back the list in the default order.
        const activeSort = userSortRef.current;
        if (activeSort.column && activeSort.direction) {
          params.set("sort", activeSort.column);
          params.set("dir", activeSort.direction);
        }
        const res = await fetch(`${API.ADMIN}?${params}`);
        if (requestId !== usersRequestRef.current) return;
        if (res.ok) {
          const data: AdminUsersResponse = await res.json();
          if (requestId !== usersRequestRef.current) return;
          setUsers(data.users);
          setPage(data.page);
          setTotalPages(data.totalPages);
          setUsersTotal(data.total);
          setSearchFailed(false);
        } else {
          setSearchFailed(true);
        }
      } catch {
        if (requestId === usersRequestRef.current) setSearchFailed(true);
      }
      if (requestId === usersRequestRef.current) setSearchLoading(false);
    }, 300);
    return () => {
      clearTimeout(timeout);
      setSearchLoading(false);
    };
    // usersPageSize is read at fire time but intentionally not a dep: a page-size
    // change has its own fetch handler, so listing it here would double-fetch.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery]);

  // Debounced teams search
  useEffect(() => {
    if (!teamsSearchInitRef.current) {
      teamsSearchInitRef.current = true;
      return;
    }
    setTeamsLoading(true);
    const timeout = setTimeout(() => {
      fetchTeamsRef.current?.(1, teamsSearch);
    }, 300);
    return () => {
      clearTimeout(timeout);
      setTeamsLoading(false);
    };
  }, [teamsSearch]);

  // The rows exactly as the server ordered them. This used to be a
  // client-side memo that sorted only the page already on screen while the
  // header control looked like a real sort, so clicking "Joined" on page 1
  // of 40 answered "oldest of these ten", not "oldest account".
  const sortedUsers = users;

  const applyUserFilters = (next: UserListFilters) => {
    userFiltersRef.current = next;
    setUserFilters(next);
    // Back to page 1: page 3 of the old result set is not page 3 of this one.
    fetchData(1, searchQuery, false, usersPageSize);
  };

  const toggleUserSort = (column: "name" | "joined") => {
    const next: { column: "name" | "joined" | null; direction: SortDirection } =
      userSort.column !== column
        ? { column, direction: "asc" }
        : userSort.direction === "asc"
          ? { column, direction: "desc" }
          : { column: null, direction: null };
    setUserSort(next);
    userSortRef.current = next;
    // Back to page 1: the row that was on page 3 under the old order is not
    // on page 3 under the new one.
    fetchData(1, searchQuery, false, usersPageSize, next);
  };

  // Every item below carries either `permission` (checked against the
  // exact STAFF_PERMISSIONS grant its route enforces server-side) or
  // `minHierarchy` (for the handful of routes still gated by a raw
  // role-hierarchy floor, e.g. requireModerator()) -- so a specialist role
  // never sees a tab here that its own API call then 403s. Items with
  // neither are visible to anyone who reached this page at all (baseline
  // ACCESS_ADMIN_PANEL). See lib/auth/permissions-client.ts's
  // ROLE_PERMISSION_MAP for what billing/security_analyst/content_manager/
  // ops each actually hold.
  //
  // Declared here (before the forbidden/loading early returns below)
  // rather than after them: handleTabChange and the tab-redirect effect
  // both need to be called unconditionally on every render, so everything
  // they close over has to live above those returns too, or the redirect
  // effect would violate rules-of-hooks (a different hook count on a
  // forbidden/loading render vs. a loaded one).
  // The destination table itself lives in components/admin/nav.ts, along with
  // the reasoning for how the groups are cut. It used to be written out here
  // three times over (VALID_TABS, the ActiveTab union, NAV_GROUPS_RAW) with
  // nothing tying the three together. Only the per-role filtering is local,
  // because only that depends on callerRole.
  const NAV_GROUPS = ADMIN_NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) =>
      canSeeAdminNavItem(item, callerRole, hasStaffPermission),
    ),
  })).filter((group) => group.items.length > 0);

  const ALL_ADMIN_TABS: AdminNavItem[] = NAV_GROUPS.flatMap((g) => g.items);

  const handleTabChange = (tabKey: string) => {
    setActiveTab(tabKey as typeof activeTab);
    if (tabKey === "audit") fetchAudit();
    if (tabKey === "admins") fetchActiveAdmins();
    if (tabKey === "teams") fetchTeams();
    setSelectedUser(null);
    updateUrlWithUser(null, tabKey, false);
    // The audit filters live in the address bar only while that tab is open.
    setQueryParams(
      tabKey === "audit"
        ? auditFiltersToQuery(auditFiltersRef.current)
        : AUDIT_URL_CLEARED,
      { replace: true },
    );
  };

  // "users" is the hardcoded initial activeTab, but a specialist role
  // without VIEW_USERS (e.g. ops) never sees a "Users" nav entry -- land
  // them on the first tab their own role's permissions actually grant
  // instead of a nav with nothing highlighted. Waits for auth to resolve
  // (callerRole is the session's own role until then, "user" before it) so
  // this can't fire against a not-yet-resolved role and redirect somewhere
  // wrong on the very first render. It does not wait for the users request:
  // the role it needs is already in the session. Declared before
  // the early returns below, and safe to run on a forbidden/loading
  // render too (ALL_ADMIN_TABS is empty until data loads, so the guard
  // clause is always hit on those renders).
  useEffect(() => {
    if (authLoading || ALL_ADMIN_TABS.length === 0) return;
    if (ALL_ADMIN_TABS.some((t) => t.key === activeTab)) return;
    // oxlint-disable-next-line react/set-state-in-effect -- one-time redirect off a tab this role can't see, gated by the ALL_ADMIN_TABS.some() check above so it can't loop
    handleTabChange(ALL_ADMIN_TABS[0].key);
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, callerRole]);

  const gate = resolveAdminGate({
    forbidden,
    authLoading,
    viewerIsStaff,
    // Only the Users tab reads the users request's rows; every other panel
    // fetches its own data and needs only the role the session already has.
    dataLoading: loading && tabNeedsUserList(activeTab),
  });

  // Above the early returns below, like every hook on this page.
  const adminNavRef = useRef<HTMLElement | null>(null);
  // Before useAdminScroll: leaving the tab with an account open closes it too,
  // and then the new tab's own position is the one that counts.
  useViewScroll(
    selectedUser && activeTab === "users" ? String(selectedUser.user?.id) : "",
    userDetailRef,
  );
  useAdminScroll(activeTab, adminNavRef, gate !== "loading");

  // Server fault, not an authorization one. Shown only to a viewer whose
  // cached role already says staff, so a non-staff visitor still gets the
  // deny screen below rather than a hint that the panel exists.
  if (loadFailedStatus !== null && !forbidden && viewerIsStaff) {
    return (
      <AppPageShell fullBleed className="flex items-center justify-center px-4">
        <div className="text-center flex flex-col items-center gap-4">
          <div className="h-14 w-14 rounded-lg bg-destructive/10 flex items-center justify-center">
            <ServerCrash className="h-7 w-7 text-destructive" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
              {t("page.loadFailedTitle")}
            </h1>
            <p className="text-sm text-muted-foreground mt-1 max-w-xs">
              {t("page.loadFailedBody")}
            </p>
            <p className="text-xs font-mono text-muted-foreground mt-2">
              {loadFailedStatus === 0
                ? t("page.noResponse")
                : `HTTP ${loadFailedStatus}`}
            </p>
          </div>
          <Button
            size="sm"
            className="h-8 gap-1.5"
            onClick={() => {
              setLoadFailedStatus(null);
              fetchData(page, searchQuery, true, usersPageSize);
              fetchStats();
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            {t("common.retry")}
          </Button>
        </div>
      </AppPageShell>
    );
  }

  // Access denied: the server returned 403, or the client's own cached role
  // already shows this viewer is not staff (so the skeleton never flashes).
  if (gate === "deny") {
    return (
      <AppPageShell fullBleed className="flex items-center justify-center px-4">
        <div className="text-center flex flex-col items-center gap-4">
          <div className="h-14 w-14 rounded-lg bg-destructive/10 flex items-center justify-center">
            {twoFactorLockout ? (
              <KeyRound className="h-7 w-7 text-destructive" />
            ) : (
              <ShieldOff className="h-7 w-7 text-destructive" />
            )}
          </div>
          {twoFactorLockout ? (
            <div>
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
                {t("page.twoFactorTitle")}
              </h1>
              <p className="text-sm text-muted-foreground mt-1 max-w-xs">
                {t("page.twoFactorBody")}
              </p>
            </div>
          ) : (
            <div>
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
                {t("page.deniedTitle")}
              </h1>
              <p className="text-sm text-muted-foreground mt-1 max-w-xs">
                {t("page.deniedBody")}
              </p>
            </div>
          )}
          {twoFactorLockout ? (
            <Button asChild size="sm" className="h-8 gap-1.5">
              <a href={`${ROUTES.PROFILE}?tab=security`}>
                {t("page.setUpTwoFactor")}
              </a>
            </Button>
          ) : (
            <Button asChild variant="outline" size="sm" className="h-8 gap-1.5">
              <a href={ROUTES.DASHBOARD}>{t("page.backToScanner")}</a>
            </Button>
          )}
        </div>
      </AppPageShell>
    );
  }

  // Auth still resolving for a viewer we cannot yet confirm as staff: a
  // neutral loader, never the admin skeleton, so nothing admin-shaped shows
  // before a possible deny.
  if (gate === "auth-pending") {
    return (
      <AppPageShell fullBleed className="flex items-center justify-center px-4">
        <Loader2
          className="h-6 w-6 animate-spin text-muted-foreground"
          aria-hidden="true"
        />
        <span className="sr-only">{t("common.loading")}</span>
      </AppPageShell>
    );
  }

  // The panel body, and only the panel body, waits: the sidebar is filtered by
  // callerRole and the health card needs its own request. The title block
  // above them is static, so it renders on the first frame rather than being
  // torn down and redrawn as grey once the data lands.
  const panelLoading = gate === "loading";

  const activeTabMeta = ALL_ADMIN_TABS.find((t) => t.key === activeTab);

  // Worst health state, mirrored onto the Overview nav item so a fault is
  // visible from whichever tab the operator happens to be on. Amber and red
  // only: a green dot on a healthy panel is noise.
  const healthRows = buildHealthRows(health, {
    updateAvailable: updateAvailable === true,
  });
  const worstHealth = worstHealthState(healthRows);
  const healthProblemCount = healthRows.filter(
    (r) => r.state === "crit" || r.state === "warn",
  ).length;
  // ...and the same state mirrored onto the destination each row drills into,
  // so the nav says WHICH tab is unhealthy rather than only that something is.
  // Every health row already carries the tab that owns it (that is how the
  // Overview list links out), so this costs nothing beyond the reduce. Two
  // rows can share a tab (scanner queue and failed scans both point at
  // queue-status), hence worseState rather than last-write-wins.
  const healthByTab = healthRows.reduce<Record<string, HealthState>>(
    (acc, row) => {
      acc[row.tab] =
        acc[row.tab] === undefined
          ? row.state
          : worseState(acc[row.tab], row.state);
      return acc;
    },
    {},
  );

  // Site-wide section list for the mobile drawer, grouped the same way
  // NAV_GROUPS groups the desktop sidebar.
  const mobileSectionItems: AdminTocItem[] = NAV_GROUPS.reduce<AdminTocItem[]>(
    (acc, group) => [
      ...acc,
      ...group.items.map((tab) => {
        const state =
          tab.key === "overview" ? worstHealth : healthByTab[tab.key];
        return {
          id: tab.key,
          label: tAll(`adminShell.nav.${tab.key}`),
          group: t(groupKey(group.label)),
          active: activeTab === tab.key,
          status:
            state === "crit"
              ? ("crit" as const)
              : state === "warn"
                ? ("warn" as const)
                : undefined,
          onSelect: () => handleTabChange(tab.key),
        };
      }),
    ],
    [],
  );

  return (
    // max-w-6xl (AppPageShell's default) is the app's signed-in page width
    // (history, assets, repos, teams, shares and dashboard all use it).
    // /admin was the only one at max-w-7xl, 128px wider than every page you
    // reach it from, so the content edge jumped on entry and again on exit.
    <AdminNavProvider value={navigateAdmin}>
      <AppPageShell padding="py-8">
        {/* Page header. The health verdict sits here rather than only on the
            Overview tab: an operator who opened /admin?tab=error-logs from a
            link never passes Overview, and this is the one element on screen
            on every tab. It is a link, not a badge, so the fault is one click
            from the summary that explains it. Nothing renders when everything
            is healthy: a green "all clear" on every page is the noise that
            makes a red one easy to miss. */}
        {/* The verdict shares the title's line: it arrives with the health
            request, and on a line of its own it pushed every panel down. */}
        <div className="mb-6">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
              {t("page.title")}
            </h1>
            {(worstHealth === "crit" || worstHealth === "warn") &&
              activeTab !== "overview" && (
                <a
                  href={`${ROUTES.ADMIN}?tab=overview`}
                  onClick={(e) => {
                    if (!e.ctrlKey && !e.metaKey) {
                      e.preventDefault();
                      handleTabChange("overview");
                    }
                  }}
                  className={cn(
                    "-my-1.5 inline-flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors",
                    "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
                    worstHealth === "crit"
                      ? "border-destructive/30 bg-destructive/10 text-destructive hover:bg-destructive/15"
                      : "border-[hsl(var(--warning))]/30 bg-[hsl(var(--warning))]/10 text-[hsl(var(--warning))] hover:bg-[hsl(var(--warning))]/15",
                  )}
                >
                  <span
                    className={cn(
                      "h-1.5 w-1.5 rounded-full",
                      worstHealth === "crit"
                        ? "bg-destructive"
                        : "bg-[hsl(var(--warning))]",
                    )}
                    aria-hidden="true"
                  />
                  <span className="tabular-nums">
                    {t("page.checksNeedAttention", {
                      count: healthProblemCount,
                    })}
                  </span>
                </a>
              )}
          </div>
          <p className="text-sm text-muted-foreground mt-1">
            {t("page.subtitle")}
          </p>
        </div>

        {panelLoading ? (
          // The tab is already known here: handleQueryChange reads ?tab= off the
          // URL on mount, well before the admin data request resolves. This is
          // the placeholder that is on screen for the whole fetch, so it is the
          // one that has to be the right section rather than always Overview.
          <AdminDataSkeleton tab={activeTab} />
        ) : (
          <div className="flex flex-col lg:flex-row gap-6">
            {/* Sidebar */}
            {/* Stuck under the header on a phone too: the section button is the
                only way between sections there. */}
            <aside className="w-full min-w-0 lg:w-52 shrink-0 max-lg:sticky max-lg:top-[calc(4rem+var(--vr-banner-h,0px)+var(--vr-imp-banner-h,0px))] max-lg:z-20 max-lg:-my-2 max-lg:bg-background max-lg:py-2">
              {/* Mobile: single button opens a grouped section drawer,
                  same interaction as the docs mobile nav, instead of the
                  horizontal icon strip this replaces. The button itself
                  shows the active tab's icon and label. */}
              <div {...tourAnchor("adminNav")} className="lg:hidden mb-4">
                <AdminMobileSectionTrigger
                  icon={activeTabMeta?.icon ?? Users}
                  label={
                    activeTabMeta
                      ? tAll(`adminShell.nav.${activeTabMeta.key}`)
                      : t("page.title")
                  }
                  group={NAV_GROUPS.filter((g) =>
                    g.items.some((item) => item.key === activeTab),
                  )
                    .map((g) => t(groupKey(g.label)))
                    .at(0)}
                  isOpen={mobileNavOpen}
                  onToggle={() => setMobileNavOpen((o) => !o)}
                  status={
                    worstHealth === "crit"
                      ? "crit"
                      : worstHealth === "warn"
                        ? "warn"
                        : undefined
                  }
                  statusLabel={t("page.checksNeedAttention", {
                    count: healthProblemCount,
                  })}
                />
              </div>

              {/* Desktop: grouped vertical nav, self-start is required for sticky to work in a flex row */}
              {/* The sticky offset has to track both banner heights the way
                components/scanner/header.tsx does, or the nav paints over the
                top of this sidebar. --vr-imp-banner-h matters here more than
                anywhere: impersonation is started from this very panel. */}
              {/* Capped at the space under the header and scrolling on its
                  own (owner, 2026-12-08). Sticky alone left a sidebar taller
                  than the viewport with its bottom groups unreachable until
                  the page was scrolled to the end, and then the page and the
                  sidebar moved together. The 6rem past the 5rem header offset
                  is the room the page's footer takes, so the end of the page
                  does not push the top of this nav under the header. */}
              <nav
                ref={adminNavRef}
                {...tourAnchor("adminNav")}
                aria-label={t("page.sections")}
                data-skeleton-section="sidebar"
                className="hidden lg:flex flex-col gap-5 sticky top-[calc(5rem+var(--vr-banner-h,0px)+var(--vr-imp-banner-h,0px))] self-start max-h-[calc(100dvh-11rem-var(--vr-banner-h,0px)-var(--vr-imp-banner-h,0px))] overflow-y-auto overscroll-contain pr-1 [scrollbar-width:thin] transition-[top] duration-300"
              >
                {NAV_GROUPS.map((group) => (
                  <div key={group.label}>
                    <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider px-2 mb-1.5">
                      {t(groupKey(group.label))}
                    </p>
                    <div className="flex flex-col gap-0.5">
                      {group.items.map((tab) => {
                        // Overview carries the aggregate (it is the drill-in for
                        // everything); every other item carries only its own.
                        const tabHealth =
                          tab.key === "overview"
                            ? worstHealth
                            : healthByTab[tab.key];
                        const showDot =
                          tabHealth === "crit" || tabHealth === "warn";
                        return (
                          <a
                            key={tab.key}
                            // Real navigation (ctrl/meta-click opening a new
                            // tab) reads this href directly and never runs the
                            // onClick handler below -- it has to be the actual
                            // ?tab= query param the page reads on load, not a
                            // hash fragment nothing here ever parses.
                            href={`${ROUTES.ADMIN}?tab=${tab.key}`}
                            onClick={(e) => {
                              if (!e.ctrlKey && !e.metaKey) {
                                e.preventDefault();
                                handleTabChange(tab.key);
                              }
                            }}
                            // a11y (SC 4.1.2): which section is open was carried
                            // in colour and weight only.
                            aria-current={
                              activeTab === tab.key ? "page" : undefined
                            }
                            className={cn(
                              "flex items-center gap-2.5 px-2.5 py-2 text-sm rounded-md transition-colors",
                              "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
                              activeTab === tab.key
                                ? "bg-primary/10 text-primary font-medium"
                                : "text-muted-foreground hover:text-foreground hover:bg-muted/50",
                            )}
                          >
                            <tab.icon
                              className="h-4 w-4 shrink-0"
                              aria-hidden="true"
                            />
                            <span className="flex-1">
                              {tAll(`adminShell.nav.${tab.key}`)}
                            </span>
                            {/* One dot vocabulary across the whole nav: amber
                              needs attention, red is critical, nothing at all
                              is healthy. The updater used to own a separate
                              blue dot meaning "update available"; that is a
                              health row now (state "warn"), so it renders
                              here like every other signal instead of teaching
                              the operator a second colour. */}
                            {showDot && (
                              <>
                                {/* A bare span does not reliably carry an
                                  aria-label, so the state is real text, the
                                  same pattern the mobile section list uses. */}
                                <span
                                  aria-hidden="true"
                                  className={cn(
                                    "h-1.5 w-1.5 rounded-full shrink-0",
                                    tabHealth === "crit"
                                      ? "bg-destructive"
                                      : "bg-[hsl(var(--warning))]",
                                  )}
                                />
                                <span className="sr-only">
                                  {tabHealth === "crit"
                                    ? t("page.dotCritical")
                                    : t("page.dotAttention")}
                                </span>
                              </>
                            )}
                          </a>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </nav>
            </aside>

            {/* Outside the aside: it is stuck with its own stacking level,
                which would hold this full-screen drawer under the header. */}
            <AdminMobileToc
              id="admin-section-nav"
              eyebrow={t("page.navigateTo")}
              title={t("page.title")}
              items={mobileSectionItems}
              isOpen={mobileNavOpen}
              onClose={() => setMobileNavOpen(false)}
            />

            {/* Main content */}
            <div
              {...tourAnchor("adminContent")}
              data-skeleton-section="content"
              className="flex-1 min-w-0 flex flex-col gap-6"
            >
              {/* Operations */}
              {activeTab === "overview" && (
                <HealthOverview
                  metrics={health}
                  loading={healthLoading || updateAvailable === null}
                  refreshing={healthRefreshing}
                  loadFailed={healthFailed}
                  updateAvailable={updateAvailable === true}
                  onRefresh={() => fetchHealth(false)}
                  onNavigate={handleTabChange}
                />
              )}

              {/* Feature sections */}
              {activeTab === "access-rules" && <IPRulesManager />}
              {activeTab === "blocked-data" && <BlockedDataManager />}
              {activeTab === "content" && <ContentManager />}
              {activeTab === "scam-reports" && <ScamReportsManager />}
              {activeTab === "security-alerts" && <SecurityAlertsManager />}
              {activeTab === "settings" && <SystemSettingsManager />}
              {activeTab === "broadcast" && <MassEmailManager />}

              {/* User detail */}
              {selectedUser && activeTab === "users" && (
                // A screen tall from the start: the panel's own code loads after
                // it opens, and a page too short to scroll cannot start at it.
                <div ref={userDetailRef} className="min-h-dvh scroll-mt-4">
                  <UserDetailPanel
                    detail={selectedUser}
                    detailLoading={detailLoading}
                    actionLoading={actionLoading}
                    callerRole={callerRole}
                    callerId={me?.userId ?? null}
                    callerHasPassword={meHasPassword(me)}
                    allBadges={allBadges}
                    onBadgesChanged={(awardedIds, revokedIds) => {
                      setSelectedUser((prev) => {
                        if (!prev) return prev;
                        const awardedBadges = allBadges
                          .filter((b) => awardedIds.includes(b.id))
                          .map((b) => ({
                            id: b.id,
                            name: b.name,
                            display_name: b.display_name,
                            description: b.description,
                            icon: b.icon,
                            color: b.color,
                            priority: b.priority,
                            is_limited: b.is_limited,
                            image_url: null,
                            awarded_at: new Date().toISOString(),
                          }));
                        const kept = prev.badges.filter(
                          (b) => !revokedIds.includes(b.id),
                        );
                        return { ...prev, badges: [...kept, ...awardedBadges] };
                      });
                    }}
                    onClose={() => {
                      setSelectedUser(null);
                      updateUrlWithUser(null, activeTab);
                    }}
                    onRefresh={refreshAfterWrite}
                    onAction={handleAction}
                  />
                </div>
              )}

              {/* Users: the growth strip, directory table and mobile list all
                live in components/admin/users/users-tab.tsx (AUDIT-014
                qols-01). It was ~500 lines inlined here while every other
                destination was already its own code-split component. */}
              {activeTab === "users" && !selectedUser && searchFailed && (
                <InlineAlert tone="error" className="mb-4">
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    {t("page.searchFailed")}
                    <button
                      type="button"
                      onClick={() =>
                        fetchData(1, searchQuery, false, usersPageSize)
                      }
                      className="font-medium underline underline-offset-4 rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {t("page.tryAgain")}
                    </button>
                  </span>
                </InlineAlert>
              )}
              {activeTab === "users" && !selectedUser && openingLinked && (
                <UserDetailFallback />
              )}
              {activeTab === "users" && !selectedUser && !openingLinked && (
                <div className={cn(searchFailed && "opacity-60")}>
                  <UsersTab
                    stats={stats}
                    statsPending={statsPending}
                    users={sortedUsers}
                    page={page}
                    totalPages={totalPages}
                    total={usersTotal}
                    pageSize={usersPageSize}
                    searchQuery={searchQuery}
                    onSearchQueryChange={setSearchQuery}
                    searchLoading={searchLoading}
                    filters={userFilters}
                    onFiltersChange={applyUserFilters}
                    sort={userSort}
                    onToggleSort={toggleUserSort}
                    onRefresh={() => {
                      fetchData(page, searchQuery, false, usersPageSize);
                      fetchStats();
                    }}
                    onPageChange={(p) =>
                      fetchData(p, searchQuery, false, usersPageSize)
                    }
                    onPageSizeChange={(s) => {
                      setUsersPageSize(s);
                      fetchData(1, searchQuery, false, s);
                    }}
                    onOpenUser={fetchUserDetail}
                  />
                </div>
              )}

              {/* Audit log */}
              {activeTab === "audit" && (
                <AuditLog
                  auditLogs={auditLogs}
                  auditPaging={auditPaging}
                  auditPage={auditPage}
                  auditTotalPages={auditTotalPages}
                  auditTotal={auditTotal}
                  auditTotalCapped={auditTotalCapped}
                  auditStats={auditStats}
                  auditPageSize={auditPageSize}
                  setAuditPageSize={setAuditPageSize}
                  fetchAudit={fetchAudit}
                  filters={auditFilters}
                  onFiltersChange={applyAuditFilters}
                  canOpenUsers={canOpenUserRecords(callerRole)}
                  loadError={auditLoadError}
                  filterBar={
                    <AuditFilterBar
                      filters={auditFilters}
                      onChange={applyAuditFilters}
                    />
                  }
                  exportMenu={
                    <AuditExportMenu
                      filters={auditFilters}
                      total={auditTotal}
                      totalCapped={auditTotalCapped}
                      canExport={hasStaffPermission(
                        callerRole,
                        STAFF_PERMISSIONS.EXPORT_AUDIT_LOG,
                      )}
                      onNotify={showToast}
                    />
                  }
                  onFilterIp={(ip) =>
                    applyAuditFilters({ ...auditFilters, ip })
                  }
                  onFilterRequest={(requestId) =>
                    applyAuditFilters({ ...auditFilters, requestId })
                  }
                  initialEntryId={initialAuditEntry}
                  onEntryChange={(id) =>
                    setQueryParam("entry", id === null ? null : String(id), {
                      replace: true,
                    })
                  }
                />
              )}

              {/* Active Staff */}
              {activeTab === "admins" && (
                <StaffList
                  activeAdmins={activeAdmins}
                  adminsLoading={adminsLoading}
                  adminsError={adminsError}
                  fetchActiveAdmins={fetchActiveAdmins}
                />
              )}

              {/* Teams */}
              {activeTab === "teams" && (
                <TeamsList
                  teams={teams}
                  teamsLoading={teamsLoading}
                  teamsError={teamsError}
                  teamsSearch={teamsSearch}
                  setTeamsSearch={setTeamsSearch}
                  fetchTeams={fetchTeams}
                  teamsTotalPages={teamsTotalPages}
                  teamsTotal={teamsTotal}
                  teamsPage={teamsPage}
                  teamsPageSize={teamsPageSize}
                  setTeamsPageSize={setTeamsPageSize}
                  handleTeamRename={handleTeamRename}
                  handleTeamDelete={handleTeamDelete}
                  fetchTeamMembers={fetchTeamMembers}
                  teamMembers={teamMembers}
                  setTeamMembers={setTeamMembers}
                  teamMembersLoading={teamMembersLoading}
                  teamMembersError={teamMembersError}
                  actionLoading={actionLoading}
                  callerRole={callerRole}
                />
              )}

              {/* Notifications */}
              {activeTab === "notifications" && <NotificationsManager />}
              {activeTab === "ai-chats" && <AIChatsManager />}
              {activeTab === "support-tickets" && <SupportInbox />}
              {activeTab === "updater" && <UpdaterManager />}
              {activeTab === "backup" && <BackupManager />}
              {activeTab === "queue-status" && <QueueStatusManager />}
              {activeTab === "error-logs" && <ErrorLogsManager />}
              {activeTab === "email-logs" && <EmailLogsManager />}
              {activeTab === "engine-feedback" && <EngineFeedbackManager />}
              {activeTab === "check-research" && <CheckResearchManager />}
              {activeTab === "billing-overview" && <BillingOverviewManager />}
              {activeTab === "referrals" && <ReferralsManager />}
              {activeTab === "api-key-versions" && <ApiKeyVersionsManager />}
            </div>
          </div>
        )}

        {toast && <AdminToast toast={toast} onClose={() => setToast(null)} />}
      </AppPageShell>
    </AdminNavProvider>
  );
}
