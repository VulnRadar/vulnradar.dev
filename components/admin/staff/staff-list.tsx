"use client";

import {
  Activity,
  Calendar,
  Check,
  Clock,
  Dot,
  Eye,
  Globe,
  Key,
  Loader2,
  Lock,
  Mail,
  Monitor,
  RefreshCw,
  Shield,
  ShieldCheck,
  Trash2,
  User,
  UserPlus,
  UserX,
  Zap,
} from "lucide-react";
import React, { useState, useEffect, useCallback } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";

import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import { cn } from "@/lib/ui/utils";
import {
  PaginationControl,
  usePagination,
} from "@/components/ui/pagination-control";
import {
  UserAvatar,
  ActionBadge,
  StatStrip,
  StatStripSkeleton,
  EmptyState,
  TableScrollArea,
  SortableHeader,
  nextSortDirection,
  AdminPanelHeader,
  StatusPill,
  type SortDirection,
} from "@/components/admin/shared";
import { SkeletonBlock, SkeletonRegion } from "@/components/shared/skeleton";
import { TableBones } from "@/components/admin/shared/skeleton-parts";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { InlineAlert } from "@/components/shared/inline-alert";
import {
  AdminReauthDialog,
  meHasPassword,
} from "@/components/admin/shared/admin-reauth-dialog";
import { formatRelativeTime } from "@/components/admin/utils";
import {
  FilterChips,
  type FilterChipOption,
} from "@/components/admin/shared/filter-chips";
import { ModalShell } from "@/components/ui/modal-shell";
import {
  API,
  ROUTES,
  STAFF_ROLES,
  STAFF_ROLE_HIERARCHY,
  ROLE_BADGE_STYLES,
  type StaffRole,
} from "@/lib/config/client-constants";
import { getRoleLevel } from "@/lib/auth/permissions-client";
import { useAuth } from "@/components/providers/auth-provider";
import type { ActiveAdmin } from "@/components/admin/types";

interface StaffListProps {
  activeAdmins: ActiveAdmin[];
  adminsLoading: boolean;
  /** Set when the directory could not be loaded, which is not "no staff". */
  adminsError?: string | null;
  fetchActiveAdmins: () => void;
}

type StatusFilter = "all" | "active" | "recent" | "offline";
type SortColumn = "created_at" | "total_actions";

// Roles an admin can invite someone directly into via the staff-invite
// modal below. Mirrors app/api/v3/admin/staff-invites/route.ts's own
// INVITABLE_ROLES: user (the default, not a staff role) and super_admin
// (only ever granted by the first-user bootstrap in lib/auth/auth.ts)
// are excluded.
const INVITABLE_STAFF_ROLES: readonly StaffRole[] = Object.values(
  STAFF_ROLES,
).filter(
  (role) => role !== STAFF_ROLES.USER && role !== STAFF_ROLES.SUPER_ADMIN,
);

// One unaccepted staff invite, as returned by GET /api/v3/admin/staff-invites.
interface PendingInvite {
  id: number;
  email: string;
  role: string;
  created_at: string;
  expires_at: string;
  /** Lapsed by the server's clock. The list includes these so they can be
   *  revoked, which is what clears the Overview's expired-invite warning. */
  expired?: boolean;
  invited_by_name: string | null;
  invited_by_email: string | null;
}

/**
 * Whether this role can send, list and revoke staff invites. Every invite
 * endpoint is requireAdmin, and the Staff tab is open to anyone holding
 * VIEW_AUDIT_LOG, so a moderator or security analyst was offered an Invite
 * button that ended in a password prompt and a refusal.
 */
export function canManageStaffInvites(role: string | null | undefined) {
  return getRoleLevel(role) >= STAFF_ROLE_HIERARCHY.admin;
}

/**
 * POST /api/v3/admin/staff-invites. An account with no password confirms with
 * a mailed code instead, which the server reads from its step-up cookie, so
 * no currentAdminPassword key is sent at all for it.
 */
export function staffInviteBody(
  email: string,
  role: string,
  currentAdminPassword: string | undefined,
) {
  return {
    email: email.trim(),
    role,
    ...(currentAdminPassword === undefined ? {} : { currentAdminPassword }),
  };
}

/**
 * Whether ENFORCE_STAFF_2FA resolves on, from the same effective-settings read
 * the Settings tab makes. null when it could not be read (below the admin
 * tier the endpoint refuses it), which shows no banner rather than a guess.
 */
export async function fetchStaffTwoFactorEnforced(): Promise<boolean | null> {
  try {
    const res = await fetch(`${API.ADMIN}/features`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ section: "system_settings", action: "effective" }),
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as {
      effective?: Record<string, unknown>;
    } | null;
    const value = data?.effective?.ENFORCE_STAFF_2FA;
    return typeof value === "boolean" ? value : null;
  } catch {
    return null;
  }
}

/** The staff accounts that sign in with a password alone. */
export function staffWithoutTwoFactor(admins: ActiveAdmin[]): ActiveAdmin[] {
  return admins.filter((admin) => !admin.totp_enabled);
}

/**
 * While ENFORCE_STAFF_2FA is off, a staff account without two-factor reaches
 * every admin route on its password alone. The directory showed that only as
 * a count in the stat bar and a pill per row, so nothing said the setting
 * that closes it was off. Nothing when the setting is on, when it could not
 * be read, or when every account has two-factor.
 */
export function StaffTwoFactorBanner({
  admins,
  enforced,
}: {
  admins: ActiveAdmin[];
  enforced: boolean | null;
}) {
  const t = useTranslations("adminPeople.staff");
  if (enforced !== false) return null;
  const missing = staffWithoutTwoFactor(admins);
  if (missing.length === 0) return null;
  return (
    <InlineAlert
      tone="warning"
      live="off"
      title={t("bannerTitle", { count: missing.length })}
    >
      <p>{missing.map((admin) => admin.name || admin.email).join(", ")}</p>
      <p>
        {t.rich("bannerBody", {
          link: (chunks) => (
            <a
              href={`${ROUTES.ADMIN}?tab=settings`}
              className="rounded-sm font-medium underline underline-offset-4 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              {chunks}
            </a>
          ),
        })}
      </p>
    </InlineAlert>
  );
}

/**
 * An outstanding invite is a live grant of a staff role, so when it lapses is
 * a fact about it, not a footnote. The list printed a plain date, which made
 * an invite expiring tomorrow look exactly like one expiring in a month.
 */
const INVITE_EXPIRING_SOON_MS = 48 * 60 * 60 * 1000;

function inviteExpiry(
  expiresAt: string,
  expired?: boolean,
):
  | { state: "expired" }
  | { state: "ok"; at: number | null }
  | { state: "soon"; hours: number } {
  // The server's verdict wins over this tab's clock, which can be off.
  if (expired === true) return { state: "expired" };
  const ms = new Date(expiresAt).getTime();
  if (Number.isNaN(ms)) return { state: "ok", at: null };
  const remaining = ms - Date.now();
  if (remaining <= 0) return { state: "expired" };
  if (remaining <= INVITE_EXPIRING_SOON_MS) {
    const hours = Math.max(1, Math.round(remaining / (60 * 60 * 1000)));
    return { state: "soon", hours };
  }
  return { state: "ok", at: ms };
}

/**
 * Presence ladder. It used to run backwards: "Active Now" wore the neutral
 * accent while "Recently Active" wore --success, so the weaker state was the
 * greener one. Only active-now is green now, recently-active is neutral with
 * foreground text, and offline is the quietest.
 */
type Presence = "active" | "recent" | "offline";

const PRESENCE_BADGE: Record<Presence, string> = {
  active:
    "bg-[hsl(var(--success))]/15 text-[hsl(var(--success))] border-[hsl(var(--success))]/30",
  recent: "bg-muted text-foreground border-border",
  offline: "bg-muted text-muted-foreground border-border",
};

const PRESENCE_DOT: Record<Presence, string> = {
  active: "bg-[hsl(var(--success))] animate-pulse",
  recent: "bg-[hsl(var(--success))]/40",
  offline: "bg-muted-foreground/40",
};

/** The number inside a translated count. */
const strong = (chunks: React.ReactNode) => (
  <span className="font-medium tabular-nums text-foreground">{chunks}</span>
);

export function StaffList({
  activeAdmins,
  adminsLoading,
  adminsError = null,
  fetchActiveAdmins,
}: StaffListProps) {
  const t = useTranslations("adminPeople.staff");
  const tCommon = useTranslations("adminShell.common");
  const fmt = useFormatters();
  // English keeps its compact "5m ago"; the other languages get Intl's.
  const locale = useLocale();
  const relative = (v: string) =>
    locale === "en"
      ? formatRelativeTime(v)
      : (fmt.relativeTime(v) ?? t("unknownDate"));
  const date = (v: string) => fmt.date(v) ?? t("unknownDate");
  const dateTime = (v: string) => fmt.dateTime(v) ?? t("unknownDate");
  const count = (n: number) => fmt.number(n) ?? "0";
  const roleLabel = (role: string) =>
    t.has(`roles.${role}`) ? t(`roles.${role}`) : role;
  const expiryLabel = (expiry: ReturnType<typeof inviteExpiry>) =>
    expiry.state === "expired"
      ? t("expired")
      : expiry.state === "soon"
        ? t("expiresInHours", { hours: String(expiry.hours) })
        : expiry.at === null
          ? t("noExpiry")
          : t("expiresOn", { date: date(new Date(expiry.at).toISOString()) });
  const [staffPage, setStaffPage] = useState(1);
  const [staffPageSize, setStaffPageSize] = useState(10);
  const [selectedAdmin, setSelectedAdmin] = useState<ActiveAdmin | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  // "all" or a role id. Chips are built from the roles actually present, so a
  // role nobody holds does not get a chip that filters to an empty table.
  const [roleFilter, setRoleFilter] = useState<string>("all");
  const [sortColumn, setSortColumn] = useState<SortColumn | null>(null);
  const [sortDirection, setSortDirection] = useState<SortDirection>(null);
  const { me } = useAuth();
  const canInvite = canManageStaffInvites(me?.role);

  // Invite staff modal (AUDIT-010: invite-by-email instead of requiring
  // the invitee to self-register first, then be promoted separately).
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<StaffRole>(STAFF_ROLES.SUPPORT);
  const [inviting, setInviting] = useState(false);
  const [inviteError, setInviteError] = useState("");
  const [inviteSuccess, setInviteSuccess] = useState("");
  // Sending an invite grants a staff role (admin is selectable) to an
  // arbitrary email address. Granting the same role through the user detail
  // panel has always required password re-auth; this path used to be one
  // unconfirmed click, so it was the cheap way to the same privilege.
  const [invitePasswordOpen, setInvitePasswordOpen] = useState(false);

  // Pending invites (GET /api/v3/admin/staff-invites): the outstanding
  // invites nobody has accepted yet, so a wrong address or wrong role can be
  // revoked before it is used instead of being stuck live until it expires.
  const [pendingInvites, setPendingInvites] = useState<PendingInvite[]>([]);
  const [invitesLoading, setInvitesLoading] = useState(false);
  const [revokingId, setRevokingId] = useState<number | null>(null);
  const [twoFactorEnforced, setTwoFactorEnforced] = useState<boolean | null>(
    null,
  );

  const fetchPendingInvites = useCallback(async () => {
    setInvitesLoading(true);
    try {
      const res = await fetch(`${API.ADMIN}/staff-invites`);
      if (!res.ok) return;
      const data = await res.json();
      setPendingInvites(Array.isArray(data.invites) ? data.invites : []);
    } catch {
      // Non-blocking: the send-invite form still works without the list.
    } finally {
      setInvitesLoading(false);
    }
  }, []);

  // The pending/expired count now sits on the Staff Directory header, so the
  // list has to load with the panel rather than only when the invite modal
  // opens: the health overview links here specifically when invites have
  // expired unaccepted, and the operator arriving from it must see that
  // without first opening an unrelated dialog.
  //
  // Not asked for at all below the admin tier: the endpoint refuses it.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-mount: setState only fires after the request resolves, not synchronously in this effect
    if (canInvite) fetchPendingInvites();
  }, [canInvite, fetchPendingInvites]);

  // The setting is admin-only to read, the same tier as the invites.
  useEffect(() => {
    if (!canInvite) return;
    let cancelled = false;
    void fetchStaffTwoFactorEnforced().then((value) => {
      if (!cancelled) setTwoFactorEnforced(value);
    });
    return () => {
      cancelled = true;
    };
  }, [canInvite]);

  // Reload whenever the modal opens, so it reflects invites sent from another
  // admin's session too, not just this tab's own sends.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-open: kicks off an async load when the modal opens; the loading flag it sets is for that request, not synchronous derived state
    if (inviteOpen && canInvite) fetchPendingInvites();
  }, [inviteOpen, canInvite, fetchPendingInvites]);

  function closeInviteModal() {
    setInviteOpen(false);
    setInviteEmail("");
    setInviteRole(STAFF_ROLES.SUPPORT);
    setInviteError("");
    setInviteSuccess("");
  }

  function requestSendInvite() {
    setInviteError("");
    setInviteSuccess("");
    if (!inviteEmail.trim()) {
      setInviteError(t("errEnterEmail"));
      return;
    }
    setInvitePasswordOpen(true);
  }

  async function handleSendInvite(
    currentAdminPassword: string | undefined,
  ): Promise<{ ok: boolean; error?: string; stepUp?: boolean }> {
    setInviteError("");
    setInviteSuccess("");
    setInviting(true);
    try {
      const res = await fetch(`${API.ADMIN}/staff-invites`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          staffInviteBody(inviteEmail, inviteRole, currentAdminPassword),
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        return {
          ok: false,
          error: data.error || t("errSend"),
          ...(data.stepUp === true ? { stepUp: true } : {}),
        };
      }
      setInviteSuccess(t("sentTo", { email: inviteEmail.trim() }));
      setInviteEmail("");
      setInvitePasswordOpen(false);
      // Reflect the just-created invite in the pending list right away.
      fetchPendingInvites();
      return { ok: true };
    } catch {
      return { ok: false, error: t("errGeneric") };
    } finally {
      setInviting(false);
    }
  }

  // Revoking kills the link in someone's inbox and cannot be taken back, and
  // it fired on the first click. Delete Team, the same class of action one tab
  // over, has always confirmed.
  const [revokeTarget, setRevokeTarget] = useState<{
    id: number;
    email: string;
  } | null>(null);

  async function handleRevokeInvite(id: number) {
    setRevokingId(id);
    setInviteError("");
    try {
      const res = await fetch(`${API.ADMIN}/staff-invites`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}) as { error?: string });
        setInviteError(data.error || t("errRevoke"));
        return;
      }
      setPendingInvites((prev) => prev.filter((invite) => invite.id !== id));
    } catch {
      setInviteError(t("errRevokeNetwork"));
    } finally {
      setRevokingId(null);
    }
  }

  const getStatusInfo = (admin: ActiveAdmin) => {
    const isActive = admin.is_active === true;
    const isRecentlyActive =
      !isActive &&
      admin.seconds_since_heartbeat != null &&
      admin.seconds_since_heartbeat < 600;
    const presence: Presence = isActive
      ? "active"
      : isRecentlyActive
        ? "recent"
        : "offline";
    const statusDisplay = isActive
      ? t("activeNow")
      : isRecentlyActive
        ? t("recentlyActive")
        : t("offline");
    return { isActive, isRecentlyActive, presence, statusDisplay };
  };

  // Compute stats
  const activeNow = activeAdmins.filter((a) => a.is_active).length;
  const recentlyActive = activeAdmins.filter(
    (a) =>
      !a.is_active &&
      a.seconds_since_heartbeat != null &&
      a.seconds_since_heartbeat < 600,
  ).length;
  const offline = activeAdmins.length - activeNow - recentlyActive;
  const with2FA = activeAdmins.filter((a) => a.totp_enabled).length;

  const expiredInvites = pendingInvites.filter(
    (invite) =>
      inviteExpiry(invite.expires_at, invite.expired).state === "expired",
  ).length;
  const liveInvites = pendingInvites.length - expiredInvites;

  const handleStatusFilter = (filter: StatusFilter) => {
    setStatusFilter(filter);
    setStaffPage(1);
  };

  const handleRoleFilter = (role: string) => {
    setRoleFilter(role);
    setStaffPage(1);
  };

  // The server returns staff highest rank first, so first-seen order is
  // already the order the chips should read in.
  const roleCounts = new Map<string, number>();
  for (const admin of activeAdmins) {
    roleCounts.set(admin.role, (roleCounts.get(admin.role) ?? 0) + 1);
  }
  const roleChips: FilterChipOption[] = [
    { id: "all", label: t("allRoles"), count: activeAdmins.length },
    ...[...roleCounts].map(([role, count]) => ({
      id: role,
      label: roleLabel(role),
      count,
    })),
  ];
  // A refresh can drop the last holder of a role; fall back to "all" rather
  // than leave a filter selected that has no chip.
  const activeRoleFilter = roleCounts.has(roleFilter) ? roleFilter : "all";

  const handleSort = (column: SortColumn) => {
    const next = nextSortDirection(column, sortColumn, sortDirection);
    setSortColumn(next.column as SortColumn | null);
    setSortDirection(next.direction);
  };

  const filteredAdmins = activeAdmins.filter((admin) => {
    if (activeRoleFilter !== "all" && admin.role !== activeRoleFilter) {
      return false;
    }
    if (statusFilter === "all") return true;
    const { isActive, isRecentlyActive } = getStatusInfo(admin);
    if (statusFilter === "active") return isActive;
    if (statusFilter === "recent") return isRecentlyActive;
    return !isActive && !isRecentlyActive;
  });

  const sortedAdmins = sortColumn
    ? [...filteredAdmins].sort((a, b) => {
        const diff =
          sortColumn === "created_at"
            ? new Date(a.created_at).getTime() -
              new Date(b.created_at).getTime()
            : a.total_actions - b.total_actions;
        return sortDirection === "asc" ? diff : -diff;
      })
    : filteredAdmins;

  const { totalPages, getPage } = usePagination(sortedAdmins, staffPageSize);
  const pagedStaff = getPage(staffPage);

  return (
    <>
      {/* Staff detail modal */}
      {selectedAdmin && (
        <ModalShell
          open
          onClose={() => setSelectedAdmin(null)}
          size="lg"
          title={selectedAdmin.name || selectedAdmin.email.split("@")[0]}
          description={<span className="font-mono">{selectedAdmin.email}</span>}
          icon={
            <div className="relative shrink-0">
              <UserAvatar
                name={selectedAdmin.name}
                email={selectedAdmin.email}
                avatarUrl={selectedAdmin.avatar_url}
                size="lg"
              />
              {(() => {
                const { presence } = getStatusInfo(selectedAdmin);
                return (
                  <div
                    aria-hidden="true"
                    className={cn(
                      "absolute -bottom-0.5 -right-0.5 h-4 w-4 rounded-full border-2 border-card",
                      PRESENCE_DOT[presence],
                    )}
                  />
                );
              })()}
            </div>
          }
          bodyClassName="space-y-6"
        >
          {/* Role, presence and 2FA. These sat in the old hand-rolled header,
              which the header band cannot take: they are Badge divs and the
              band's description is a <p>. */}
          <div className="flex items-center gap-2 flex-wrap">
            <Badge
              className={cn(
                "text-[11px] px-2 py-0.5 font-medium",
                ROLE_BADGE_STYLES[selectedAdmin.role] || ROLE_BADGE_STYLES.user,
              )}
            >
              {roleLabel(selectedAdmin.role)}
            </Badge>
            {(() => {
              const { presence, statusDisplay } = getStatusInfo(selectedAdmin);
              return (
                <Badge
                  className={cn(
                    "text-[11px] px-2 py-0.5 font-medium flex items-center gap-1",
                    PRESENCE_BADGE[presence],
                  )}
                >
                  <Dot className="h-2 w-2 fill-current" aria-hidden="true" />
                  {statusDisplay}
                </Badge>
              );
            })()}
            {selectedAdmin.totp_enabled && (
              <Badge className="bg-[hsl(var(--success))]/10 text-[hsl(var(--success))] border-[hsl(var(--success))]/20 text-[11px] px-2 py-0.5 font-medium">
                {t("twoFactor")}
              </Badge>
            )}
          </div>

          {/* Quick stats row */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 rounded-lg bg-muted/30 border border-border/50 flex items-center gap-3">
              <div className="h-8 w-8 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                <Monitor className="h-4 w-4 text-primary" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-xl font-semibold leading-tight tabular-nums">
                  {selectedAdmin.active_sessions}
                </p>
                <span className="text-[11px] text-muted-foreground uppercase tracking-wider font-medium">
                  {t("sessions")}
                </span>
              </div>
            </div>
            {/* --chart-4 rather than purple-500: this hand-rolled copy of
                    the stat tile was missed when the same raw-palette drift was
                    removed from StatBar (see shared/stat-card.tsx). */}
            <div className="p-3 rounded-lg bg-muted/30 border border-border/50 flex items-center gap-3">
              <div className="h-8 w-8 rounded-lg bg-[hsl(var(--chart-4))]/10 flex items-center justify-center shrink-0">
                <Activity
                  className="h-4 w-4 text-[hsl(var(--chart-4))]"
                  aria-hidden="true"
                />
              </div>
              <div className="min-w-0">
                <p className="text-xl font-semibold leading-tight tabular-nums">
                  {count(selectedAdmin.total_actions)}
                </p>
                <span className="text-[11px] text-muted-foreground uppercase tracking-wider font-medium">
                  {t("totalActions")}
                </span>
              </div>
            </div>
            <div className="p-3 rounded-lg bg-muted/30 border border-border/50 flex items-center gap-3">
              {/* Primary, not --warning: in the admin panel amber means "needs
                  a human", and a count of today's actions is not a problem. */}
              <div className="h-8 w-8 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                <Zap className="h-4 w-4 text-primary" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-xl font-semibold leading-tight tabular-nums">
                  {selectedAdmin.actions_24h}
                </p>
                <span className="text-[11px] text-muted-foreground uppercase tracking-wider font-medium">
                  {t("today")}
                </span>
              </div>
            </div>
            <div className="p-3 rounded-lg bg-muted/30 border border-border/50 flex items-center gap-3">
              <div className="h-8 w-8 rounded-lg bg-[hsl(var(--success))]/10 flex items-center justify-center shrink-0">
                <Clock
                  className="h-4 w-4 text-[hsl(var(--success))]"
                  aria-hidden="true"
                />
              </div>
              <div className="min-w-0">
                <p className="text-xl font-semibold leading-tight tabular-nums">
                  {selectedAdmin.recent_actions || 0}
                </p>
                <span className="text-[11px] text-muted-foreground uppercase tracking-wider font-medium">
                  {t("last5Min")}
                </span>
              </div>
            </div>
          </div>

          {/* Current Activity */}
          {selectedAdmin.is_active && selectedAdmin.current_section && (
            <div className="p-4 rounded-lg bg-accent/10 border border-accent/30">
              <div className="flex items-center gap-2">
                <Monitor
                  className="h-4 w-4 text-accent-foreground"
                  aria-hidden="true"
                />
                <span className="text-sm font-medium text-accent-foreground">
                  {t("currentlyViewing", {
                    section: selectedAdmin.current_section,
                  })}
                </span>
              </div>
            </div>
          )}

          {/* Details grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-3">
              <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                {t("accountDetails")}
              </h3>
              <div className="space-y-2">
                <div className="flex items-center gap-3 p-3 rounded-lg bg-muted/20 border border-border/40">
                  <User
                    className="h-4 w-4 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-[11px] text-muted-foreground uppercase tracking-wider">
                      {t("userId")}
                    </p>
                    {/* wrap-anywhere: an id is one unbreakable token. */}
                    <p className="text-sm font-mono wrap-anywhere">
                      {selectedAdmin.id}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3 p-3 rounded-lg bg-muted/20 border border-border/40">
                  <Calendar
                    className="h-4 w-4 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-[11px] text-muted-foreground uppercase tracking-wider">
                      {t("accountCreated")}
                    </p>
                    <p className="text-sm">{date(selectedAdmin.created_at)}</p>
                  </div>
                </div>
                <div className="flex items-center gap-3 p-3 rounded-lg bg-muted/20 border border-border/40">
                  <ShieldCheck
                    className="h-4 w-4 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-[11px] text-muted-foreground uppercase tracking-wider">
                      {t("twoFactorStatus")}
                    </p>
                    {/* The same bit is a coloured badge in this modal's
                            own header. It was plain prose here, so whether an
                            admin account has 2FA depended on which half of the
                            dialog you read. Missing 2FA on a staff account is
                            amber rather than grey: it is a gap, not an
                            inapplicable field. */}
                    <div className="mt-0.5">
                      <StatusPill
                        tone={selectedAdmin.totp_enabled ? "ok" : "warn"}
                      >
                        {selectedAdmin.totp_enabled
                          ? t("enabled")
                          : t("notEnabled")}
                      </StatusPill>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                {t("sessionActivity")}
              </h3>
              <div className="space-y-2">
                {selectedAdmin.last_ip && (
                  <div className="flex items-center gap-3 p-3 rounded-lg bg-muted/20 border border-border/40">
                    <Globe
                      className="h-4 w-4 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <div className="flex-1 min-w-0">
                      <p className="text-[11px] text-muted-foreground uppercase tracking-wider">
                        {t("lastIp")}
                      </p>
                      {/* wrap-anywhere: a full IPv6 is 39 mono characters, wider
                          than this grid cell on a phone. */}
                      <p className="text-sm font-mono wrap-anywhere">
                        {selectedAdmin.last_ip}
                      </p>
                    </div>
                  </div>
                )}
                {selectedAdmin.last_session_created && (
                  <div className="flex items-center gap-3 p-3 rounded-lg bg-muted/20 border border-border/40">
                    <Key
                      className="h-4 w-4 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <div className="flex-1 min-w-0">
                      <p className="text-[11px] text-muted-foreground uppercase tracking-wider">
                        {t("lastSessionCreated")}
                      </p>
                      <p className="text-sm">
                        {dateTime(selectedAdmin.last_session_created)}
                      </p>
                    </div>
                  </div>
                )}
                {selectedAdmin.last_heartbeat &&
                  selectedAdmin.seconds_since_heartbeat !== undefined && (
                    <div className="flex items-center gap-3 p-3 rounded-lg bg-muted/20 border border-border/40">
                      <Clock
                        className="h-4 w-4 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <div className="flex-1 min-w-0">
                        <p className="text-[11px] text-muted-foreground uppercase tracking-wider">
                          {t("lastSeen")}
                        </p>
                        {/* formatRelativeTime, not a raw minute count:
                                the old form printed "400 minutes ago" and "2
                                minutes ago" at the same weight and shape, so
                                a stale session read like a live one. */}
                        <p className="text-sm">
                          {relative(selectedAdmin.last_heartbeat)}
                        </p>
                      </div>
                    </div>
                  )}
              </div>
            </div>
          </div>

          {/* Last action */}
          {selectedAdmin.last_admin_action && (
            <div className="space-y-3">
              <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                {t("lastAdminAction")}
              </h3>
              <div className="p-4 rounded-lg bg-muted/20 border border-border/40">
                <div className="flex items-center gap-3">
                  <ActionBadge action={selectedAdmin.last_action_type || ""} />
                  <span className="text-sm text-muted-foreground">
                    {dateTime(selectedAdmin.last_admin_action)}
                  </span>
                </div>
              </div>
            </div>
          )}
        </ModalShell>
      )}

      {/* Invite staff modal */}
      {inviteOpen && canInvite && (
        <ModalShell
          open
          onClose={closeInviteModal}
          size="md"
          title={t("inviteStaff")}
          description={t("inviteDescription")}
          bodyClassName="space-y-4"
          footer={
            <>
              <Button variant="outline" onClick={closeInviteModal}>
                {tCommon("close")}
              </Button>
              <Button
                onClick={requestSendInvite}
                disabled={inviting || !inviteEmail.trim()}
                className="gap-2"
              >
                {inviting && (
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                )}
                {inviting ? t("sending") : t("sendInvite")}
              </Button>
            </>
          }
        >
          {inviteError && (
            <div
              role="alert"
              className="rounded-lg border border-destructive/25 bg-destructive/5 px-3.5 py-3 text-sm text-destructive"
            >
              {inviteError}
            </div>
          )}
          {inviteSuccess && (
            <div
              role="status"
              className="rounded-lg border border-[hsl(var(--success))]/25 bg-[hsl(var(--success))]/10 px-3.5 py-3 text-sm text-[hsl(var(--success))] flex items-center gap-2"
            >
              <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
              {inviteSuccess}
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="staff-invite-email">{t("emailLabel")}</Label>
            <Input
              id="staff-invite-email"
              type="email"
              autoComplete="email"
              placeholder="teammate@example.com"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && requestSendInvite()}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="staff-invite-role">{t("roleLabel")}</Label>
            <select
              id="staff-invite-role"
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as StaffRole)}
              className="h-10 rounded-md border border-input bg-background px-3 text-base sm:text-sm focus-visible:outline-hidden focus-visible:border-foreground/35"
            >
              {INVITABLE_STAFF_ROLES.map((role) => (
                <option key={role} value={role}>
                  {roleLabel(role)}
                </option>
              ))}
            </select>
          </div>

          {/* Every invite nobody has accepted, the expired ones included so
                  they can be cleared. Revoke deletes the row, which is the
                  whole revoke: the emailed link stops resolving the moment
                  it is gone. */}
          <div className="pt-4 border-t border-border/50">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-semibold text-foreground">
                {t("unaccepted")}
              </h3>
              {pendingInvites.length > 0 && (
                <Badge
                  variant="secondary"
                  className="text-[11px] font-medium h-5 px-2 tabular-nums"
                >
                  {pendingInvites.length}
                </Badge>
              )}
            </div>

            {invitesLoading && pendingInvites.length === 0 ? (
              // The invite rows' own shape. A centred spinner over one line of
              // text says nothing about what is coming and collapses to a
              // third of the height the list arrives at.
              <SkeletonRegion label={t("loadingInvites")}>
                <div className="flex flex-col gap-2">
                  {[0, 1].map((i) => (
                    <div
                      key={i}
                      className="flex flex-col gap-2 rounded-lg border border-border/50 bg-muted/30 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
                    >
                      <div className="flex flex-col gap-1">
                        <SkeletonBlock width={192} height={20} />
                        <SkeletonBlock width={128} height={22} />
                      </div>
                      <SkeletonBlock width={72} height={32} />
                    </div>
                  ))}
                </div>
              </SkeletonRegion>
            ) : pendingInvites.length === 0 ? (
              <p className="py-3 text-sm text-muted-foreground">
                {t("noInvites")}
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {pendingInvites.map((invite) => {
                  const expiry = inviteExpiry(
                    invite.expires_at,
                    invite.expired,
                  );
                  return (
                    <li
                      key={invite.id}
                      className={cn(
                        // Stacked below sm: the revoke button opposite is
                        // shrink-0 and the left column has no flex-1, so an
                        // invited address had almost nothing to render into.
                        "flex flex-col gap-2 rounded-lg border px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3",
                        expiry.state === "expired"
                          ? "border-destructive/30 bg-destructive/5"
                          : "border-border/50 bg-muted/30",
                      )}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground">
                          {invite.email}
                        </p>
                        {/* The role is the whole point of an invite, so it
                                gets the same badge the directory gives a live
                                staff member. As plain grey text it read like
                                the word "expires" next to it. */}
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <Badge
                            className={cn(
                              "text-[11px] px-1.5 py-0 font-medium",
                              ROLE_BADGE_STYLES[invite.role] ||
                                ROLE_BADGE_STYLES.user,
                            )}
                          >
                            {roleLabel(invite.role)}
                          </Badge>
                          {expiry.state === "ok" ? (
                            <span className="flex items-center gap-1 text-xs text-muted-foreground">
                              <Calendar
                                className="h-3 w-3 shrink-0"
                                aria-hidden="true"
                              />
                              {expiryLabel(expiry)}
                            </span>
                          ) : (
                            <StatusPill
                              tone={
                                expiry.state === "expired" ? "crit" : "warn"
                              }
                            >
                              {expiryLabel(expiry)}
                            </StatusPill>
                          )}
                        </div>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-8 gap-1.5 shrink-0 border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
                        onClick={() =>
                          setRevokeTarget({
                            id: invite.id,
                            email: invite.email,
                          })
                        }
                        disabled={revokingId === invite.id}
                        aria-label={t("revokeFor", { email: invite.email })}
                      >
                        {revokingId === invite.id ? (
                          <Loader2
                            className="h-4 w-4 animate-spin"
                            aria-hidden="true"
                          />
                        ) : (
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        )}
                        <span className="hidden sm:inline">{t("revoke")}</span>
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </ModalShell>
      )}

      <div className="space-y-4">
        {!adminsLoading && !adminsError && (
          <StaffTwoFactorBanner
            admins={activeAdmins}
            enforced={twoFactorEnforced}
          />
        )}

        {/* Stats row */}
        <div data-skeleton-section="stats">
          {adminsLoading ? (
            <SkeletonRegion label={t("loadingCounts")}>
              <StatStripSkeleton cells={5} />
            </SkeletonRegion>
          ) : (
            <StatStrip
              items={[
                {
                  label: t("totalStaff"),
                  icon: Shield,
                  tone: "primary",
                  value: activeAdmins.length,
                  onClick: () => handleStatusFilter("all"),
                  active: statusFilter === "all",
                },
                {
                  label: t("activeNow"),
                  icon: Activity,
                  tone: "success",
                  value: activeNow,
                  onClick: () => handleStatusFilter("active"),
                  active: statusFilter === "active",
                },
                {
                  label: t("recentlyActive"),
                  icon: Clock,
                  tone: "primary",
                  value: recentlyActive,
                  onClick: () => handleStatusFilter("recent"),
                  active: statusFilter === "recent",
                },
                {
                  label: t("offline"),
                  icon: UserX,
                  tone: "muted",
                  value: offline,
                  onClick: () => handleStatusFilter("offline"),
                  active: statusFilter === "offline",
                },
                {
                  label: t("twoFactorEnabled"),
                  icon: Lock,
                  tone: "success",
                  value: with2FA,
                },
              ]}
            />
          )}
        </div>

        {/* Staff table */}
        <Card data-skeleton-section="directory" className="overflow-hidden">
          <AdminPanelHeader
            icon={Shield}
            title={t("directoryTitle")}
            subtitle={t("directorySubtitle")}
            status={
              <>
                <Badge
                  variant="secondary"
                  className="text-[11px] font-medium h-5 px-2 tabular-nums"
                >
                  {activeAdmins.length}
                </Badge>
                {/* Outstanding invites were only visible inside the invite
                    modal, below the send form. An invite is a live grant of a
                    staff role, so its count belongs on the directory header,
                    and it opens the modal that manages them. */}
                {canInvite && pendingInvites.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setInviteOpen(true)}
                    aria-label={
                      expiredInvites > 0
                        ? t("openExpired", { count: expiredInvites })
                        : t("openPending", { count: liveInvites })
                    }
                    className="rounded-full focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <StatusPill
                      tone={expiredInvites > 0 ? "crit" : "warn"}
                      icon={Mail}
                    >
                      {expiredInvites > 0
                        ? t("expiredCount", { count: expiredInvites })
                        : t("pendingCount", { count: liveInvites })}
                    </StatusPill>
                  </button>
                )}
              </>
            }
            actions={
              <>
                {canInvite && (
                  <Button
                    size="sm"
                    className="h-9 px-3 gap-2"
                    onClick={() => setInviteOpen(true)}
                    aria-label={t("inviteStaff")}
                  >
                    <UserPlus className="h-4 w-4" aria-hidden="true" />
                    <span className="hidden sm:inline">{t("inviteStaff")}</span>
                  </Button>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  className="h-9 px-3 gap-2 border-border/40"
                  onClick={fetchActiveAdmins}
                  aria-label={t("refreshList")}
                >
                  <RefreshCw
                    className={cn("h-4 w-4", adminsLoading && "animate-spin")}
                    aria-hidden="true"
                  />
                  <span className="hidden sm:inline">{tCommon("refresh")}</span>
                </Button>
              </>
            }
          >
            {/* Two chips is "All roles" plus one role, which filters nothing. */}
            {roleChips.length > 2 && (
              <FilterChips
                options={roleChips}
                value={activeRoleFilter}
                onChange={handleRoleFilter}
                label={t("filterByRole")}
              />
            )}
          </AdminPanelHeader>
          <CardContent className="p-0">
            {adminsLoading ? (
              <SkeletonRegion label={t("loadingDirectory")}>
                <TableBones
                  rows={6}
                  from="md"
                  avatar
                  columns={[88, 72, 96, 64]}
                />
              </SkeletonRegion>
            ) : adminsError ? (
              <EmptyState
                icon={Shield}
                tone="error"
                title={t("loadFailed")}
                description={adminsError}
                action={
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8"
                    onClick={fetchActiveAdmins}
                  >
                    {t("tryAgain")}
                  </Button>
                }
              />
            ) : activeAdmins.length === 0 ? (
              <EmptyState
                icon={Shield}
                title={t("emptyTitle")}
                description={t("emptyDescription")}
              />
            ) : filteredAdmins.length === 0 ? (
              <EmptyState
                icon={Shield}
                title={t("noMatchTitle")}
                description={t("noMatchDescription")}
                action={
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1.5"
                    onClick={() => {
                      handleStatusFilter("all");
                      handleRoleFilter("all");
                    }}
                  >
                    {t("clearFilter")}
                  </Button>
                }
              />
            ) : (
              <>
                {/* Desktop table */}
                <div className="hidden md:block">
                  <TableScrollArea maxHeight="65vh">
                    <Table>
                      <TableHeader className="sticky top-0 z-20 bg-muted">
                        <TableRow className="border-y border-border/50 hover:bg-transparent">
                          <TableHead className="px-5 h-10 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                            {t("colMember")}
                          </TableHead>
                          <TableHead className="px-4 h-10 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                            {tCommon("status")}
                          </TableHead>
                          <TableHead className="px-4 h-10">
                            <SortableHeader
                              label={t("colActivity")}
                              active={sortColumn === "total_actions"}
                              direction={
                                sortColumn === "total_actions"
                                  ? sortDirection
                                  : null
                              }
                              onClick={() => handleSort("total_actions")}
                            />
                          </TableHead>
                          <TableHead className="px-4 h-10">
                            <SortableHeader
                              label={t("accountCreated")}
                              active={sortColumn === "created_at"}
                              direction={
                                sortColumn === "created_at"
                                  ? sortDirection
                                  : null
                              }
                              onClick={() => handleSort("created_at")}
                            />
                          </TableHead>
                          <TableHead className="px-5 h-10 text-right text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                            {tCommon("actions")}
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {pagedStaff.map((admin) => {
                          const { isActive, presence, statusDisplay } =
                            getStatusInfo(admin);
                          const displayName =
                            admin.name || admin.email.split("@")[0];
                          return (
                            /* a11y (SC 2.1.1): row click was the only route to
                               a staff member's detail panel and a <tr> is not
                               keyboard reachable. See the note on the same
                               fix in components/admin/users/users-tab.tsx. */
                            <TableRow
                              key={admin.id}
                              tabIndex={0}
                              className="border-border/40 cursor-pointer group focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                              onClick={() => setSelectedAdmin(admin)}
                              onKeyDown={(e) => {
                                if (e.target !== e.currentTarget) return;
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  setSelectedAdmin(admin);
                                }
                              }}
                            >
                              <TableCell className="px-5 py-4">
                                <div className="flex items-center gap-3">
                                  <div className="relative shrink-0">
                                    <UserAvatar
                                      name={admin.name}
                                      email={admin.email}
                                      avatarUrl={admin.avatar_url}
                                    />
                                    <div
                                      aria-hidden="true"
                                      className={cn(
                                        "absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-card",
                                        PRESENCE_DOT[presence],
                                      )}
                                    />
                                  </div>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2">
                                      <p className="text-sm font-medium truncate">
                                        {displayName}
                                      </p>
                                      <Badge
                                        className={cn(
                                          "shrink-0 whitespace-nowrap text-[11px] px-1.5 py-0 font-medium",
                                          ROLE_BADGE_STYLES[admin.role] ||
                                            ROLE_BADGE_STYLES.user,
                                        )}
                                      >
                                        {roleLabel(admin.role)}
                                      </Badge>
                                    </div>
                                    <p className="text-xs text-muted-foreground truncate font-mono">
                                      {admin.email}
                                    </p>
                                  </div>
                                </div>
                              </TableCell>
                              <TableCell className="px-4 py-4">
                                <div className="flex flex-col gap-1">
                                  <Badge
                                    className={cn(
                                      "whitespace-nowrap text-[11px] px-2 py-0.5 font-medium flex items-center gap-1 w-fit",
                                      PRESENCE_BADGE[presence],
                                    )}
                                  >
                                    <Dot
                                      className="h-2 w-2 fill-current"
                                      aria-hidden="true"
                                    />
                                    {statusDisplay}
                                  </Badge>
                                  {isActive && admin.current_section && (
                                    <span className="text-[11px] text-muted-foreground flex items-center gap-1">
                                      <Monitor
                                        className="h-3 w-3"
                                        aria-hidden="true"
                                      />
                                      {admin.current_section}
                                    </span>
                                  )}
                                </div>
                              </TableCell>
                              {/* Three counts, three jobs. They used to run
                                  together as one grey sentence at one size, so
                                  "412 actions / 3 today, 1 recent" read as
                                  prose rather than as numbers you compare down
                                  the column. */}
                              <TableCell className="px-4 py-4">
                                <div className="flex flex-col gap-0.5">
                                  <span className="text-sm font-medium tabular-nums text-foreground">
                                    {t.rich("countTotal", {
                                      count: count(admin.total_actions),
                                      label: (chunks) => (
                                        <span className="text-xs text-muted-foreground font-normal">
                                          {chunks}
                                        </span>
                                      ),
                                    })}
                                  </span>
                                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                                    <span>
                                      {t.rich("countToday", {
                                        count: String(admin.actions_24h),
                                        num: strong,
                                      })}
                                    </span>
                                    {admin.recent_actions ? (
                                      <span>
                                        {t.rich("countRecent", {
                                          count: Number(admin.recent_actions),
                                          num: strong,
                                        })}
                                      </span>
                                    ) : null}
                                  </span>
                                </div>
                              </TableCell>
                              <TableCell className="px-4 py-4 text-sm text-muted-foreground whitespace-nowrap tabular-nums">
                                {date(admin.created_at)}
                              </TableCell>
                              <TableCell className="px-5 py-4">
                                <div className="flex items-center justify-end">
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-8 gap-1.5 text-muted-foreground group-hover:text-foreground group-focus-within:text-foreground transition-colors"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedAdmin(admin);
                                    }}
                                    aria-label={t("viewDetails", {
                                      name: displayName,
                                    })}
                                  >
                                    <Eye
                                      className="h-3.5 w-3.5"
                                      aria-hidden="true"
                                    />
                                    <span className="text-xs">{t("view")}</span>
                                  </Button>
                                </div>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </TableScrollArea>
                </div>

                {/* Mobile list */}
                <div className="md:hidden flex flex-col">
                  {pagedStaff.map((admin) => {
                    const { presence, statusDisplay } = getStatusInfo(admin);
                    const displayName = admin.name || admin.email.split("@")[0];
                    return (
                      <button
                        key={admin.id}
                        type="button"
                        onClick={() => setSelectedAdmin(admin)}
                        className="flex items-center gap-3 px-5 py-4 border-b border-border/40 last:border-0 hover:bg-muted/50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset transition-colors text-left w-full"
                      >
                        <div className="relative shrink-0">
                          <UserAvatar
                            name={admin.name}
                            email={admin.email}
                            size="sm"
                            avatarUrl={admin.avatar_url}
                          />
                          <div
                            aria-hidden="true"
                            className={cn(
                              "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-card",
                              PRESENCE_DOT[presence],
                            )}
                          />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 mb-0.5">
                            <p className="text-sm font-medium truncate">
                              {displayName}
                            </p>
                            <Badge
                              className={cn(
                                ROLE_BADGE_STYLES[admin.role],
                                "whitespace-nowrap text-[11px] px-1.5 shrink-0",
                              )}
                            >
                              {roleLabel(admin.role)}
                            </Badge>
                          </div>
                          <p className="text-xs text-muted-foreground truncate font-mono">
                            {admin.email}
                          </p>
                          <div className="flex items-center gap-2 mt-1.5">
                            <Badge
                              className={cn(
                                "whitespace-nowrap text-[11px] px-1.5 py-0 font-medium flex items-center gap-1",
                                PRESENCE_BADGE[presence],
                              )}
                            >
                              <Dot
                                className="h-2 w-2 fill-current"
                                aria-hidden="true"
                              />
                              {statusDisplay}
                            </Badge>
                            <span className="text-[11px] text-muted-foreground">
                              {t.rich("countActions", {
                                count: Number(admin.total_actions),
                                num: strong,
                              })}
                            </span>
                          </div>
                        </div>
                        <Eye
                          className="h-4 w-4 text-muted-foreground/50 shrink-0"
                          aria-hidden="true"
                        />
                      </button>
                    );
                  })}
                </div>

                {/* Pagination */}
                {totalPages > 1 && (
                  <div className="px-5 py-4 border-t border-border/40 bg-muted/20">
                    <PaginationControl
                      currentPage={staffPage}
                      totalPages={totalPages}
                      onPageChange={setStaffPage}
                      pageSize={staffPageSize}
                      onPageSizeChange={(s) => {
                        setStaffPageSize(s);
                        setStaffPage(1);
                      }}
                      totalItems={sortedAdmins.length}
                    />
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <ConfirmDialog
        open={revokeTarget !== null}
        title={t("revokeTitle")}
        description={
          revokeTarget ? t("revokeBody", { email: revokeTarget.email }) : ""
        }
        confirmLabel={t("revokeConfirm")}
        danger
        onConfirm={() => {
          if (revokeTarget) void handleRevokeInvite(revokeTarget.id);
          setRevokeTarget(null);
        }}
        onCancel={() => setRevokeTarget(null)}
      />

      <AdminReauthDialog
        open={invitePasswordOpen}
        onOpenChange={setInvitePasswordOpen}
        title={t("sendTitle")}
        description={t(inviteEmail.trim() ? "sendBody" : "sendBodyNoEmail", {
          email: inviteEmail.trim(),
          role: roleLabel(inviteRole),
        })}
        confirmLabel={t("sendInvite")}
        hasPassword={meHasPassword(me)}
        onConfirm={handleSendInvite}
      />
    </>
  );
}
