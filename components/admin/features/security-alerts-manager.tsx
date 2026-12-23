"use client";

import {
  AlertCircle,
  AlertTriangle,
  Ban,
  Bell,
  CheckCircle2,
  Clock,
  Info,
  Loader2,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import React, { useState, useEffect, useCallback, useRef } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

import { SaveConfirmationModal } from "@/components/shared/save-confirmation-modal";
import { InlineAlert } from "@/components/shared/inline-alert";
import {
  SkeletonRegion,
  StatStrip,
  EmptyState,
  RowListSkeleton,
  AdminPanelHeader,
  StatusPill,
  AdminLink,
} from "@/components/admin/shared";
import { cn } from "@/lib/ui/utils";
import { API, ROUTES, SEVERITY_PRIORITY } from "@/lib/config/client-constants";
import { formatTimestamp } from "@/components/admin/utils";

interface SecurityAlert {
  id: number;
  user_id: number;
  alert_type: string;
  severity: "low" | "medium" | "high" | "critical";
  description: string;
  ip_address?: string;
  user_agent?: string;
  resolved_at?: string;
  action_taken?: string;
  created_at: string;
  /** Joined from users by the list action; null if the account is gone. */
  user_email?: string | null;
  user_name?: string | null;
}

/**
 * The wire value is a snake_case identifier, and it was the row's heading.
 * Unknown types (anything added later) fall back to a spaced, capitalised
 * version of the identifier rather than the raw string.
 */
const ALERT_TYPE_LABELS: Record<string, string> = {
  session_ip_mismatch: "Session used from a new network",
  api_key_ip_mismatch: "API key used from a new network",
  brute_force: "Repeated failed sign-ins",
  new_device_login: "Sign-in from a new device",
  staff_invite_unverified_email: "Staff invite refused: address not verified",
  staff_sso_unverified_email: "Staff SSO refused: address not verified",
};

function alertTypeLabel(type: string): string {
  if (ALERT_TYPE_LABELS[type]) return ALERT_TYPE_LABELS[type];
  const spaced = type.replace(/_/g, " ").trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function alertAccount(alert: SecurityAlert): string {
  return alert.user_email
    ? alert.user_name
      ? `${alert.user_name} (${alert.user_email})`
      : alert.user_email
    : `User #${alert.user_id}`;
}

const severityConfig = {
  low: {
    icon: AlertCircle,
    color: "text-[hsl(var(--severity-low))]",
    bgColor: "bg-[hsl(var(--severity-low))]/10",
    borderColor: "border-l-[hsl(var(--severity-low))]/20",
    badge:
      "bg-[hsl(var(--severity-low))]/10 text-[hsl(var(--severity-low))] border-[hsl(var(--severity-low))]/20",
  },
  medium: {
    icon: AlertTriangle,
    color: "text-[hsl(var(--severity-medium))]",
    bgColor: "bg-[hsl(var(--severity-medium))]/10",
    borderColor: "border-l-[hsl(var(--severity-medium))]/20",
    badge:
      "bg-[hsl(var(--severity-medium))]/10 text-[hsl(var(--severity-medium))] border-[hsl(var(--severity-medium))]/20",
  },
  high: {
    icon: AlertTriangle,
    color: "text-[hsl(var(--severity-high))]",
    bgColor: "bg-[hsl(var(--severity-high))]/10",
    borderColor: "border-l-[hsl(var(--severity-high))]/20",
    badge:
      "bg-[hsl(var(--severity-high))]/10 text-[hsl(var(--severity-high))] border-[hsl(var(--severity-high))]/20",
  },
  critical: {
    icon: AlertTriangle,
    color: "text-destructive",
    bgColor: "bg-destructive/10",
    borderColor: "border-l-destructive/20",
    badge: "bg-destructive/10 text-destructive border-destructive/20",
  },
};

/**
 * Triage order. The list used to render in raw server order, so a `critical`
 * could sit below three `low`s on the one surface whose entire job is "what do
 * I deal with first".
 *
 * SEVERITY_PRIORITY is the product-wide table. It carries an `info` rung this
 * alert type does not use, which costs nothing: only the four keys below are
 * ever looked up. ref: AUDIT-013#dup-02
 */
const SEVERITY_RANK: Record<SecurityAlert["severity"], number> =
  SEVERITY_PRIORITY;

/**
 * Row weight by severity. `severityConfig` above colours the badge, the icon
 * tile and (now) the left rail; this is the part that makes a critical row
 * read heavier than a low one, instead of four identical rows differing only
 * by a 10px badge.
 */
const SEVERITY_ROW_TINT: Record<SecurityAlert["severity"], string> = {
  critical: "bg-destructive/5",
  high: "bg-[hsl(var(--severity-high))]/5",
  medium: "",
  low: "",
};

/** How a resolved alert was closed, for the row that shows it. */
const ACTION_TAKEN_LABELS: Record<string, string> = {
  manual_review: "Closed after review",
  block_user: "Account blocked",
};

/** One page of the list. Load more asks for the next one. */
export const ALERTS_PAGE_SIZE = 100;

/** The server's count of every unresolved alert, by severity. */
export interface UnresolvedCounts {
  total: number;
  critical: number;
  high: number;
  medium: number;
  low: number;
}

/**
 * The list request for one page.
 *
 * Unresolved only unless the operator asked to see resolved alerts too, and
 * the severity filter goes to the server. Both used to be applied here to the
 * newest 100 alerts of any kind, so an unresolved alert older than 100
 * resolved ones never arrived and the panel said "All clear" over it.
 */
export function alertsListBody(opts: {
  showResolved: boolean;
  severity: string;
  offset: number;
}): Record<string, unknown> {
  return {
    action: "list",
    section: "security_alerts",
    limit: ALERTS_PAGE_SIZE,
    offset: opts.offset,
    unresolved_only: !opts.showResolved,
    ...(opts.severity === "all" ? {} : { severity: opts.severity }),
  };
}

export function SecurityAlertsManager() {
  const [alerts, setAlerts] = useState<SecurityAlert[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [unresolved, setUnresolved] = useState<UnresolvedCounts | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [selectedSeverity, setSelectedSeverity] = useState<string>("all");
  const [showResolved, setShowResolved] = useState(false);
  const [pendingResolve, setPendingResolve] = useState<{
    alert: SecurityAlert;
    action: string;
  } | null>(null);
  const [resolving, setResolving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  // Which request is current. A filter change while a page is loading must
  // not let the older response land on top of the newer one.
  const requestSeq = useRef(0);

  const fetchPage = useCallback(
    async (offset: number) => {
      const seq = ++requestSeq.current;
      if (offset === 0) {
        setLoading(true);
        setFetchError(null);
      } else {
        setLoadingMore(true);
      }
      try {
        const res = await fetch(`${API.ADMIN}/features`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            alertsListBody({
              showResolved,
              severity: selectedSeverity,
              offset,
            }),
          ),
        });
        if (seq !== requestSeq.current) return;
        if (!res.ok) {
          // A failed fetch must never render as "0 alerts" -- in a security
          // panel specifically, that reads as a false all-clear rather than
          // the load failure it actually is.
          setFetchError("Could not load security alerts.");
          return;
        }
        const data = await res.json();
        if (seq !== requestSeq.current) return;
        const page: SecurityAlert[] = data.alerts || [];
        setAlerts((prev) => {
          if (offset === 0) return page;
          const seen = new Set(prev.map((a) => a.id));
          return [...prev, ...page.filter((a) => !seen.has(a.id))];
        });
        setHasMore(data.hasMore === true);
        setUnresolved(data.unresolved ?? null);
      } catch (error) {
        console.error("Error fetching alerts:", error);
        if (seq === requestSeq.current) {
          setFetchError("Could not load security alerts.");
        }
      } finally {
        if (seq === requestSeq.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [showResolved, selectedSeverity],
  );

  const fetchAlerts = useCallback(() => fetchPage(0), [fetchPage]);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-mount and on filter change: setState only fires after the request resolves, apart from the loading flag the request itself owns
    fetchAlerts();
  }, [fetchAlerts]);

  const handleResolveAlert = async () => {
    if (!pendingResolve) return;
    setResolving(true);
    setActionError(null);
    try {
      const res = await fetch(`${API.ADMIN}/features`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "resolve",
          section: "security_alerts",
          id: pendingResolve.alert.id,
          action_taken: pendingResolve.action,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to resolve alert.");
      }
      await fetchAlerts();
      setPendingResolve(null);
    } catch (error) {
      // Re-thrown so SaveConfirmationModal keeps the dialog open instead of
      // showing "Changes Saved" for an alert that was never resolved.
      console.error("Error resolving alert:", error);
      setActionError(
        error instanceof Error ? error.message : "Failed to resolve alert.",
      );
      throw error;
    } finally {
      setResolving(false);
    }
  };

  // Worst severity first, then newest first, with unresolved alerts above
  // resolved ones when those are shown. The id tiebreak is what keeps the
  // order stable between polls: two alerts written in the same second would
  // otherwise trade places on every refresh, which makes a list you are
  // working down unusable.
  const visibleAlerts = alerts
    .filter((a) => showResolved || !a.resolved_at)
    .sort((a, b) => {
      const byResolved = Number(!!a.resolved_at) - Number(!!b.resolved_at);
      if (byResolved !== 0) return byResolved;
      const bySeverity =
        (SEVERITY_RANK[b.severity] ?? -1) - (SEVERITY_RANK[a.severity] ?? -1);
      if (bySeverity !== 0) return bySeverity;
      const byTime =
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      if (byTime !== 0) return byTime;
      return b.id - a.id;
    });

  // The counters come from the server's count of every unresolved alert, not
  // from the page on screen, so they hold whichever severity or page is shown.
  const severityStats = {
    critical: unresolved?.critical ?? 0,
    high: unresolved?.high ?? 0,
    medium: unresolved?.medium ?? 0,
    low: unresolved?.low ?? 0,
  };
  const unresolvedTotal = unresolved?.total ?? 0;
  const countsKnown = unresolved !== null;
  // The header tile reports state, not category: red only when something
  // actually needs a human now. A failed or in-flight load is never green,
  // for the same reason the list body distinguishes an error from an empty
  // list: on a security surface "all clear" has to mean it.
  const headerTone = fetchError
    ? "warn"
    : !countsKnown
      ? "neutral"
      : severityStats.critical > 0
        ? "crit"
        : severityStats.high > 0 || severityStats.medium > 0
          ? "warn"
          : unresolvedTotal > 0
            ? "info"
            : "ok";
  const headerStatus = fetchError
    ? "Status unknown"
    : !countsKnown
      ? "Checking..."
      : unresolvedTotal === 0
        ? "All clear"
        : `${unresolvedTotal} unresolved`;

  return (
    <>
      {/* Through InlineAlert for its role="alert": the hand-rolled box this
          replaced had none, so a screen-reader admin whose Block failed heard
          nothing at all. */}
      {actionError && (
        <InlineAlert
          tone="error"
          onDismiss={() => setActionError(null)}
          className="mb-4"
        >
          {actionError}
        </InlineAlert>
      )}

      {/* Severity stats, doubling as the severity filter */}
      <div data-skeleton-section="stats">
        <StatStrip
          className="mb-4"
          items={[
            {
              // Every unresolved alert, from the server's count: the list itself
              // is one page, narrowed by the severity filter.
              label: "All Alerts",
              icon: Bell,
              tone: "primary",
              value: unresolvedTotal,
              onClick: () => setSelectedSeverity("all"),
              active: selectedSeverity === "all",
            },
            {
              label: "Critical",
              icon: ShieldAlert,
              tone: "destructive",
              value: severityStats.critical,
              onClick: () => setSelectedSeverity("critical"),
              active: selectedSeverity === "critical",
            },
            {
              label: "High",
              icon: AlertTriangle,
              tone: "severity-high",
              value: severityStats.high,
              onClick: () => setSelectedSeverity("high"),
              active: selectedSeverity === "high",
            },
            {
              label: "Medium",
              icon: AlertCircle,
              tone: "severity-medium",
              value: severityStats.medium,
              onClick: () => setSelectedSeverity("medium"),
              active: selectedSeverity === "medium",
            },
            {
              label: "Low",
              icon: Info,
              tone: "severity-low",
              value: severityStats.low,
              onClick: () => setSelectedSeverity("low"),
              active: selectedSeverity === "low",
            },
          ]}
        />
      </div>

      {/* Alerts List Card */}
      <Card data-skeleton-section="list" className="overflow-hidden">
        <AdminPanelHeader
          icon={ShieldAlert}
          tone={headerTone}
          title="Security Alerts"
          subtitle="Unresolved alerts, worst severity first"
          status={<StatusPill tone={headerTone}>{headerStatus}</StatusPill>}
          actions={
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowResolved((v) => !v)}
                // A toggle keeps one label and reports its state through
                // aria-pressed: a label that flips to "Hide resolved" as well
                // is read as "Hide resolved, pressed", which says the opposite.
                aria-pressed={showResolved}
                className="h-11 px-3 sm:h-9 border-border/40 shrink-0"
              >
                Show resolved
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={fetchAlerts}
                disabled={loading}
                aria-label="Refresh alerts"
                // Icon-only below sm, so the phone size is the 44px square.
                className="h-11 w-11 p-0 sm:h-9 sm:w-auto sm:px-3 gap-2 border-border/40 shrink-0"
              >
                <RefreshCw
                  className={cn("h-4 w-4", loading && "animate-spin")}
                  aria-hidden="true"
                />
                <span className="hidden sm:inline">Refresh</span>
              </Button>
            </>
          }
        />

        {/* Alerts List */}
        <div className="divide-y divide-border/50">
          {loading && alerts.length === 0 ? (
            // Alert rows, not table rows: an icon tile, a title and two lines
            // of detail. The container above already draws the dividers.
            <SkeletonRegion label="Loading security alerts">
              <RowListSkeleton rows={4} />
            </SkeletonRegion>
          ) : fetchError ? (
            <EmptyState
              icon={AlertTriangle}
              title="Couldn't load alerts"
              description={fetchError}
            />
          ) : visibleAlerts.length === 0 && showResolved ? (
            <EmptyState
              icon={ShieldAlert}
              title={
                selectedSeverity === "all"
                  ? "No security alerts"
                  : `No ${selectedSeverity} alerts`
              }
              description="Nothing has raised an alert yet."
            />
          ) : visibleAlerts.length === 0 ? (
            // Not the shared EmptyState: its icon sits in the neutral grey
            // circle from data-table.tsx, so "everything has been dealt with"
            // rendered exactly like "there is nothing here". On a security
            // surface an all-clear is a verdict and has to read as one.
            <div className="flex flex-col items-center justify-center py-16 px-4 text-center">
              <div className="h-12 w-12 rounded-full bg-[hsl(var(--success))]/10 flex items-center justify-center mb-4">
                <CheckCircle2
                  className="h-6 w-6 text-[hsl(var(--success))]"
                  aria-hidden="true"
                />
              </div>
              <p className="text-sm font-medium text-foreground">
                {selectedSeverity === "all"
                  ? "No unresolved alerts"
                  : `No unresolved ${selectedSeverity} alerts`}
              </p>
              <p className="text-xs text-muted-foreground mt-1 max-w-sm">
                {selectedSeverity === "all"
                  ? "Every security alert has been addressed."
                  : "Nothing at this severity is waiting on you."}
              </p>
            </div>
          ) : (
            visibleAlerts.map((alert) => {
              const config = severityConfig[alert.severity];
              const Icon = config.icon;
              const isMajor =
                alert.severity === "critical" || alert.severity === "high";
              return (
                <div
                  key={alert.id}
                  className={cn(
                    // The left rail is what makes severity readable down the
                    // column, and only the left edge is coloured so the hairlines between rows stay neutral: severityConfig has always carried a borderColor
                    // and nothing rendered it, so the only severity cue was a
                    // 10px badge you had to read row by row.
                    "p-4 sm:p-5 border-l-2 hover:bg-muted/50 transition-colors group",
                    config.borderColor,
                    SEVERITY_ROW_TINT[alert.severity],
                  )}
                >
                  <div className="flex items-start gap-3">
                    <div
                      className={cn(
                        "p-2 rounded-lg shrink-0 mt-0.5",
                        config.bgColor,
                      )}
                    >
                      <Icon
                        className={cn("h-4 w-4", config.color)}
                        aria-hidden="true"
                      />
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <h3
                          className={cn(
                            "text-sm text-foreground",
                            isMajor ? "font-semibold" : "font-medium",
                          )}
                        >
                          {alertTypeLabel(alert.alert_type)}
                        </h3>
                        <Badge
                          className={cn(
                            "text-[11px] px-2 py-0.5 font-medium capitalize",
                            config.badge,
                          )}
                        >
                          {alert.severity}
                        </Badge>
                      </div>
                      <p className="text-sm text-muted-foreground mb-2">
                        {alert.description}
                      </p>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground mb-3">
                        {/* Who this is about, first: "Block user" below
                            blocks this account. */}
                        <AdminLink
                          href={`${ROUTES.ADMIN}?tab=users&user=${alert.user_id}`}
                          className="min-w-0 max-w-full truncate font-medium text-foreground hover:underline rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {alertAccount(alert)}
                        </AdminLink>
                        {alert.ip_address && (
                          <div className="flex items-center gap-1">
                            <span className="text-muted-foreground">IP:</span>
                            <span className="font-mono text-foreground">
                              {alert.ip_address}
                            </span>
                          </div>
                        )}
                        <div className="flex items-center gap-1">
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          {formatTimestamp(alert.created_at)}
                        </div>
                      </div>

                      {/* Both labels are now unconditional. Below sm these
                          collapsed to "OK" and a bare letter "X", so the
                          control that blocks a user account was a single
                          unlabelled character. */}
                      {alert.resolved_at ? (
                        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                          <StatusPill tone="ok">Resolved</StatusPill>
                          <span className="tabular-nums">
                            {formatTimestamp(alert.resolved_at)}
                          </span>
                          {alert.action_taken && (
                            <span>
                              {ACTION_TAKEN_LABELS[alert.action_taken] ??
                                alert.action_taken}
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setPendingResolve({
                                alert,
                                action: "manual_review",
                              })
                            }
                            className="h-8 gap-1.5 border-border/40"
                          >
                            <CheckCircle2
                              className="h-3 w-3"
                              aria-hidden="true"
                            />
                            Resolve
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setPendingResolve({ alert, action: "block_user" })
                            }
                            className="h-8 gap-1.5 border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
                          >
                            <Ban className="h-3 w-3" aria-hidden="true" />
                            Block user
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
        {/* One page at a time. Without this the panel showed the newest page
            and nothing said there was more behind it. */}
        {hasMore && !fetchError && (
          <div className="flex justify-center border-t border-border/40 px-4 py-3">
            <Button
              variant="outline"
              size="sm"
              onClick={() => fetchPage(alerts.length)}
              disabled={loadingMore || loading}
              className="h-9 gap-2 border-border/40"
            >
              {loadingMore && (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              )}
              Load more
            </Button>
          </div>
        )}
      </Card>

      {/* Resolve Alert Confirmation Modal */}
      <SaveConfirmationModal
        isOpen={!!pendingResolve}
        onClose={() => setPendingResolve(null)}
        onConfirm={handleResolveAlert}
        title={
          pendingResolve?.action === "block_user"
            ? "Block User & Resolve Alert"
            : "Resolve Security Alert"
        }
        description={
          pendingResolve?.action === "block_user"
            ? "This will block the user and mark the alert as resolved. They are not emailed."
            : "Mark this alert as resolved after manual review."
        }
        changes={
          pendingResolve
            ? [
                {
                  field: "account",
                  label: "Account",
                  oldValue: alertAccount(pendingResolve.alert),
                  newValue:
                    pendingResolve.action === "block_user"
                      ? "Blocked"
                      : "No change",
                },
                {
                  field: "alert_type",
                  label: "Alert",
                  oldValue: alertTypeLabel(pendingResolve.alert.alert_type),
                  newValue: "Resolved",
                },
                {
                  field: "action",
                  label: "Action Taken",
                  oldValue: "Pending",
                  newValue:
                    pendingResolve.action === "block_user"
                      ? "User Blocked"
                      : "Manual Review",
                },
              ]
            : []
        }
        loading={resolving}
        confirmText={
          pendingResolve?.action === "block_user"
            ? "Block & Resolve"
            : "Mark Resolved"
        }
        variant={
          pendingResolve?.action === "block_user" ? "destructive" : "default"
        }
      />
    </>
  );
}
