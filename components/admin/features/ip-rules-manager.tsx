"use client";

import {
  Activity,
  AlertTriangle,
  Ban,
  CheckCircle2,
  Eye,
  Globe,
  ListChecks,
  Network,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import React, { useEffect, useId, useMemo, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  SaveConfirmationModal,
  type ChangeItem,
} from "@/components/shared/save-confirmation-modal";
import {
  SkeletonRegion,
  EmptyState,
  TableScrollArea,
  SortableHeader,
  DataTableSkeleton,
  nextSortDirection,
  StatStrip,
  AdminPanelHeader,
  StatusPill,
  type SortDirection,
  StatBarSkeleton,
} from "@/components/admin/shared";
import { ModalShell } from "@/components/ui/modal-shell";
import { cn } from "@/lib/ui/utils";
import { useTranslations } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";
import { API } from "@/lib/config/client-constants";
import { useConfirm } from "@/components/shared/use-confirm";
import { InlineAlert } from "@/components/shared/inline-alert";
import { InfoHint } from "@/components/shared/info-hint";

/**
 * Expiry presets for a new rule. A temporary block is the normal case on this
 * surface, and the column has always existed (access_rules.expires_at, enforced
 * in lib/scanner/access-rules.ts), but the form never sent it, so every rule an
 * admin created was permanent and had to be remembered and deleted by hand.
 */
const EXPIRY_OPTIONS: { value: string; hours: number | null }[] = [
  { value: "never", hours: null },
  { value: "1h", hours: 1 },
  { value: "24h", hours: 24 },
  { value: "7d", hours: 24 * 7 },
  { value: "30d", hours: 24 * 30 },
];

function expiryToIso(preset: string): string | null {
  const opt = EXPIRY_OPTIONS.find((o) => o.value === preset);
  if (!opt || opt.hours === null) return null;
  return new Date(Date.now() + opt.hours * 60 * 60 * 1000).toISOString();
}

/**
 * When a rule stops being enforced, in the shape the table and the detail
 * modal both need. "Which of my blocks are about to lapse" was unanswerable
 * from the list: expires_at existed on the row and was only ever rendered as
 * a plain date, three clicks deep in the detail modal.
 */
const EXPIRING_SOON_MS = 24 * 60 * 60 * 1000;

function ruleExpiry(expiresAt?: string): {
  state: "none" | "expired" | "soon" | "ok";
  /** Whole hours left, for "soon" only. */
  hours?: number;
} {
  if (!expiresAt) return { state: "none" };
  const ms = new Date(expiresAt).getTime();
  if (Number.isNaN(ms)) return { state: "none" };
  const remaining = ms - Date.now();
  if (remaining <= 0) return { state: "expired" };
  if (remaining <= EXPIRING_SOON_MS) {
    const hours = Math.max(1, Math.round(remaining / (60 * 60 * 1000)));
    return { state: "soon", hours };
  }
  return { state: "ok" };
}

interface AccessRule {
  id: number;
  rule_type: "whitelist" | "blacklist";
  value_type: "ip" | "url";
  ip_address: string;
  description?: string;
  reason?: string;
  is_active: boolean;
  hit_count: number;
  created_at: string;
  expires_at?: string;
  /** Null for a rule created before this column was populated, or whose
   *  creator has since been deleted. */
  created_by?: number | null;
  created_by_name?: string | null;
}

export function IPRulesManager() {
  const t = useTranslations("adminContent.ipRules");
  const tCommon = useTranslations("adminShell.common");
  const fmt = useFormatters();
  const expiryLabel = (rule: AccessRule) => {
    const { state, hours } = ruleExpiry(rule.expires_at);
    if (state === "none") return t("never");
    if (state === "expired") return t("expired");
    if (state === "soon") return t("inHours", { hours: String(hours) });
    return fmt.date(rule.expires_at) ?? t("unknownDate");
  };
  const { confirm, confirmDialog } = useConfirm();
  const [rules, setRules] = useState<AccessRule[]>([]);
  const [loading, setLoading] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newValue, setNewValue] = useState("");
  const [valueType, setValueType] = useState<"ip" | "url">("ip");
  const [ruleType, setRuleType] = useState<"whitelist" | "blacklist">(
    "blacklist",
  );
  const [description, setDescription] = useState("");
  const [reason, setReason] = useState("");
  const [expiry, setExpiry] = useState("never");
  const [togglingActive, setTogglingActive] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<AccessRule | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [selectedRule, setSelectedRule] = useState<AccessRule | null>(null);
  const [sortColumn, setSortColumn] = useState<string | null>(null);
  const [sortDirection, setSortDirection] = useState<SortDirection>(null);
  const [typeFilter, setTypeFilter] = useState<
    "all" | "whitelist" | "blacklist"
  >("all");
  const [showPaused, setShowPaused] = useState(false);

  // Stable ids so each <label htmlFor> names its control; the block-rule form
  // was a run of unnamed edit fields to a screen reader.
  const valueFieldId = useId();
  const ruleTypeId = useId();
  const descriptionId = useId();
  const ruleTargetId = useId();
  const reasonId = useId();
  const expiryId = useId();

  const fetchRules = async () => {
    setLoading(true);
    setFetchError(null);
    try {
      const res = await fetch(`${API.ADMIN}/features`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "list",
          section: "access_rules",
          // Paused rules have to come back or they are unreachable: the panel
          // is the only place to resume one.
          include_inactive: true,
        }),
      });
      if (!res.ok) {
        // A failed fetch must never render as "no rules configured" -- in
        // a security-relevant panel specifically, that reads as a false
        // all-clear rather than the load failure it actually is.
        setFetchError(t("loadFailed"));
        return;
      }
      const data = await res.json();
      setRules(data.rules || []);
    } catch (error) {
      console.error("Error fetching access rules:", error);
      setFetchError(t("loadFailed"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-mount: fetchRules' setState calls only fire after its async request resolves, not synchronously in this effect
    fetchRules();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, on mount: it is a new function each render because it reads the words for its error
  }, []);

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newValue) return;
    setShowAddModal(true);
  };

  // Normalize domain/URL by stripping protocol and trailing slashes
  const normalizeDomain = (value: string): string => {
    let normalized = value.trim().toLowerCase();
    // Remove any protocol (http://, https://, ftp://, sftp://, etc.)
    normalized = normalized.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
    // Remove trailing slashes
    normalized = normalized.replace(/\/+$/, "");
    // Remove www. prefix (optional, keeps it simple)
    // normalized = normalized.replace(/^www\./i, "")
    return normalized;
  };

  const handleAddRule = async () => {
    setAdding(true);
    setActionError(null);
    try {
      // For URL type, normalize to domain only (strip protocol)
      const normalizedValue =
        valueType === "url" ? normalizeDomain(newValue) : newValue.trim();

      const res = await fetch(`${API.ADMIN}/features`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          section: "access_rules",
          rule_type: ruleType,
          value_type: valueType,
          ip_address: normalizedValue,
          description:
            description || (valueType === "url" ? "URL Rule" : "IP Rule"),
          reason,
          expires_at: expiryToIso(expiry),
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || t("addFailed"));
      }
      setNewValue("");
      setDescription("");
      setReason("");
      setExpiry("never");
      await fetchRules();
    } catch (error) {
      // Re-thrown below so SaveConfirmationModal's onConfirm chain (see the
      // Add Rule modal) sees the rejection and keeps the dialog open instead
      // of playing its success animation for a rule that was never created.
      console.error("Error adding rule:", error);
      setActionError(error instanceof Error ? error.message : t("addFailed"));
      throw error;
    } finally {
      setAdding(false);
    }
  };

  const handleDeleteRule = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    setActionError(null);
    try {
      const res = await fetch(`${API.ADMIN}/features`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "delete",
          section: "access_rules",
          id: pendingDelete.id,
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || t("deleteFailed"));
      }
      setPendingDelete(null);
      await fetchRules();
    } catch (error) {
      // Same reasoning as handleAddRule: keep the confirmation dialog open
      // on failure instead of quietly closing it as if the delete worked.
      console.error("Error deleting rule:", error);
      setActionError(
        error instanceof Error ? error.message : t("deleteFailed"),
      );
      throw error;
    } finally {
      setDeleting(false);
    }
  };

  /**
   * Pause or resume a rule. The API has supported is_active on its update
   * action all along; the panel only ever dispatched create and delete, so a
   * temporary block could only be removed by deleting it outright.
   */
  const handleToggleActive = async (rule: AccessRule) => {
    setTogglingActive(true);
    setActionError(null);
    try {
      const res = await fetch(`${API.ADMIN}/features`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          section: "access_rules",
          id: rule.id,
          is_active: !rule.is_active,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || t("updateFailed"));
      }
      setSelectedRule({ ...rule, is_active: !rule.is_active });
      await fetchRules();
    } catch (error) {
      console.error("Error updating rule:", error);
      setActionError(
        error instanceof Error ? error.message : t("updateFailed"),
      );
    } finally {
      setTogglingActive(false);
    }
  };

  const addChangeItems: ChangeItem[] = newValue
    ? [
        {
          field: "value",
          label: valueType === "ip" ? t("ipAddress") : t("urlDomain"),
          oldValue: "",
          newValue,
        },
        {
          field: "rule_type",
          label: t("action"),
          oldValue: "",
          newValue: ruleType === "whitelist" ? t("allowList") : t("blockList"),
        },
        ...(description
          ? [
              {
                field: "description",
                label: t("description"),
                oldValue: "",
                newValue: description,
              },
            ]
          : []),
        {
          field: "expires_at",
          label: t("expires"),
          oldValue: "",
          newValue: t(`expiry.${expiry}`),
        },
      ]
    : [];

  const whitelistCount = rules.filter(
    (r) => r.rule_type === "whitelist" && r.is_active,
  ).length;
  const blacklistCount = rules.filter(
    (r) => r.rule_type === "blacklist" && r.is_active,
  ).length;
  const totalHits = rules.reduce((sum, r) => sum + r.hit_count, 0);

  const pausedCount = rules.filter((r) => !r.is_active).length;

  const sortedRules = useMemo(() => {
    // Paused rules are hidden by default (they are not enforced), but they
    // stay reachable behind the toggle so one can be resumed.
    const byStatus = showPaused ? rules : rules.filter((r) => r.is_active);
    const filtered =
      typeFilter === "all"
        ? byStatus
        : byStatus.filter((r) => r.rule_type === typeFilter);
    if (sortColumn !== "hits" || !sortDirection) return filtered;
    const sorted = [...filtered].sort((a, b) => a.hit_count - b.hit_count);
    return sortDirection === "asc" ? sorted : sorted.reverse();
  }, [rules, sortColumn, sortDirection, typeFilter, showPaused]);

  const handleSortHits = () => {
    const next = nextSortDirection("hits", sortColumn, sortDirection);
    setSortColumn(next.column);
    setSortDirection(next.direction);
  };

  return (
    <>
      {/* Detail Modal */}
      {selectedRule && (
        <ModalShell
          open
          onClose={() => setSelectedRule(null)}
          size="md"
          title={t("detailTitle")}
          description={t("detailDescription", {
            rule: selectedRule.rule_type,
            value: selectedRule.value_type,
          })}
          icon={
            selectedRule.value_type === "url" ? (
              <Globe
                aria-hidden="true"
                className={cn(
                  "h-4 w-4 shrink-0",
                  selectedRule.rule_type === "whitelist"
                    ? "text-[hsl(var(--success))]"
                    : "text-destructive",
                )}
              />
            ) : (
              <Network
                aria-hidden="true"
                className={cn(
                  "h-4 w-4 shrink-0",
                  selectedRule.rule_type === "whitelist"
                    ? "text-[hsl(var(--success))]"
                    : "text-destructive",
                )}
              />
            )
          }
          bodyClassName="space-y-4"
        >
          {/* Rule value */}
          <div className="p-3 rounded-lg bg-muted/30 border border-border/50">
            <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide mb-1">
              {selectedRule.value_type === "ip"
                ? t("ipAddress")
                : t("urlDomainSpaced")}
            </p>
            <p className="text-sm font-mono text-foreground wrap-anywhere">
              {selectedRule.ip_address}
            </p>
          </div>

          {/* Details grid */}
          <div className="space-y-3">
            <div>
              <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide mb-1">
                {t("ruleType")}
              </p>
              <Badge
                className={cn(
                  "text-xs px-2 py-0.5 font-medium",
                  selectedRule.rule_type === "whitelist"
                    ? "bg-[hsl(var(--success))]/10 text-[hsl(var(--success))] border-[hsl(var(--success))]/20"
                    : "bg-destructive/10 text-destructive border-destructive/20",
                )}
              >
                {selectedRule.rule_type === "whitelist"
                  ? t("allowList")
                  : t("blockList")}
              </Badge>
            </div>

            {selectedRule.description && (
              <div>
                <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide mb-1">
                  {t("description")}
                </p>
                <p className="text-sm text-foreground">
                  {selectedRule.description}
                </p>
              </div>
            )}

            {selectedRule.reason && (
              <div>
                <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide mb-1">
                  {t("reason")}
                </p>
                <p className="text-sm text-foreground">{selectedRule.reason}</p>
              </div>
            )}

            <div>
              <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide mb-1">
                {t("activity")}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <div className="p-2 rounded-lg bg-muted/30 border border-border/50">
                  <p className="text-2xl font-semibold tabular-nums text-foreground">
                    {fmt.number(selectedRule.hit_count)}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {t("totalHits")}
                  </p>
                </div>
                <div className="p-2 rounded-lg bg-muted/30 border border-border/50">
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {fmt.date(selectedRule.created_at) ?? t("unknownDate")}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {t("created")}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex items-end justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide mb-1">
                  {t("status")}
                </p>
                {/* A paused rule is a security rule that is NOT being
                      enforced. It used to be the quietest thing on screen. */}
                <StatusPill tone={selectedRule.is_active ? "ok" : "warn"}>
                  {selectedRule.is_active ? t("active") : t("paused")}
                </StatusPill>
              </div>
              {/* Reversible in one click, and still confirmed: pausing a
                  block rule un-blocks whoever it was blocking, which is a
                  security control going off for everyone until someone
                  notices. */}
              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 border-border/40 shrink-0"
                onClick={() =>
                  confirm({
                    title: selectedRule.is_active
                      ? t("pauseTitle")
                      : t("resumeTitle"),
                    description: selectedRule.is_active
                      ? t("pauseDescription", {
                          value: selectedRule.ip_address,
                        })
                      : t("resumeDescription", {
                          value: selectedRule.ip_address,
                        }),
                    confirmLabel: selectedRule.is_active
                      ? t("pauseRule")
                      : t("resumeRule"),
                    danger: selectedRule.is_active,
                    onConfirm: () => handleToggleActive(selectedRule),
                  })
                }
                disabled={togglingActive}
              >
                {selectedRule.is_active ? (
                  <>
                    <PauseCircle aria-hidden="true" className="h-3.5 w-3.5" />
                    {t("pauseRule")}
                  </>
                ) : (
                  <>
                    <PlayCircle aria-hidden="true" className="h-3.5 w-3.5" />
                    {t("resumeRule")}
                  </>
                )}
              </Button>
            </div>

            <div>
              <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide mb-1">
                {t("expires")}
              </p>
              {/* An already-lapsed rule used to render as an ordinary date,
                    so a block that stopped being enforced last week looked
                    exactly like one that expires next month. */}
              {(() => {
                const expiresIn = ruleExpiry(selectedRule.expires_at);
                if (expiresIn.state === "none") {
                  return (
                    <p className="text-sm text-foreground">
                      {t("neverExpires")}
                    </p>
                  );
                }
                const stamp =
                  fmt.dateTime(selectedRule.expires_at) ?? t("unknownDate");
                if (expiresIn.state === "ok") {
                  return (
                    <p className="text-sm text-foreground tabular-nums">
                      {stamp}
                    </p>
                  );
                }
                return (
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusPill
                      tone={expiresIn.state === "expired" ? "crit" : "warn"}
                    >
                      {expiresIn.state === "expired"
                        ? t("expiredNotEnforced")
                        : expiryLabel(selectedRule)}
                    </StatusPill>
                    <span className="text-sm text-muted-foreground tabular-nums">
                      {stamp}
                    </span>
                  </div>
                );
              })()}
            </div>
          </div>
        </ModalShell>
      )}

      <div className="space-y-6">
        {/* InlineAlert, so a failed Block is announced: the hand-rolled box
            had no live role and a screen-reader admin heard nothing. */}
        {actionError && (
          <InlineAlert tone="error" onDismiss={() => setActionError(null)}>
            {actionError}
          </InlineAlert>
        )}

        {/* Stats. A skeleton while the first load is in flight: rendered
            straight away, the strip read "0 rules, 0 blocked" before the real
            counts arrived, the same false all-clear the empty state avoids. */}
        {loading && rules.length === 0 ? (
          <StatBarSkeleton segments={4} />
        ) : (
          <div data-skeleton-section="stats">
            <StatStrip
              items={[
                {
                  label: t("statAll"),
                  icon: ListChecks,
                  tone: "primary",
                  value: rules.length,
                  onClick: () => setTypeFilter("all"),
                  active: typeFilter === "all",
                },
                {
                  label: t("blockList"),
                  icon: Ban,
                  tone: "destructive",
                  value: blacklistCount,
                  onClick: () => setTypeFilter("blacklist"),
                  active: typeFilter === "blacklist",
                },
                {
                  label: t("allowList"),
                  icon: CheckCircle2,
                  tone: "success",
                  value: whitelistCount,
                  onClick: () => setTypeFilter("whitelist"),
                  active: typeFilter === "whitelist",
                },
                {
                  label: t("totalHits"),
                  icon: Activity,
                  tone: "purple",
                  value: totalHits,
                },
              ]}
            />
          </div>
        )}

        {/* Add Rule Card */}
        <Card data-skeleton-section="add">
          <AdminPanelHeader
            icon={Plus}
            title={t("addTitle")}
            subtitle={t("addSubtitle")}
          />
          <CardContent className="pt-6">
            <form onSubmit={handleFormSubmit} className="space-y-4">
              {/* Type Toggle */}
              <div>
                <p
                  id={ruleTargetId}
                  className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2 block"
                >
                  {t("ruleTarget")}
                </p>
                <Tabs
                  value={valueType}
                  onValueChange={(v) => setValueType(v as "ip" | "url")}
                >
                  <TabsList
                    aria-labelledby={ruleTargetId}
                    className="grid w-full grid-cols-2"
                  >
                    <TabsTrigger
                      value="ip"
                      aria-controls={undefined}
                      className="gap-2"
                    >
                      <Network aria-hidden="true" className="h-4 w-4" />
                      <span className="hidden sm:inline">{t("ipAddress")}</span>
                      <span className="sm:hidden">{t("ip")}</span>
                    </TabsTrigger>
                    <TabsTrigger
                      value="url"
                      aria-controls={undefined}
                      className="gap-2"
                    >
                      <Globe aria-hidden="true" className="h-4 w-4" />
                      <span className="hidden sm:inline">
                        {t("urlDomainSpaced")}
                      </span>
                      <span className="sm:hidden">{t("url")}</span>
                    </TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor={valueFieldId}
                    className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2 block"
                  >
                    {valueType === "ip" ? t("ipOrCidr") : t("domain")}
                  </label>
                  <Input
                    id={valueFieldId}
                    placeholder={
                      valueType === "ip"
                        ? t("ipPlaceholder")
                        : t("urlPlaceholder")
                    }
                    value={newValue}
                    onChange={(e) => setNewValue(e.target.value)}
                    className="bg-background/50 border-border/40"
                  />
                  {valueType === "url" && (
                    <p className="text-[11px] text-muted-foreground mt-1.5">
                      {t("urlHelp")}
                    </p>
                  )}
                </div>
                <div>
                  <label
                    htmlFor={ruleTypeId}
                    className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2 block"
                  >
                    {t("ruleType")}
                  </label>
                  <select
                    id={ruleTypeId}
                    value={ruleType}
                    onChange={(e) =>
                      setRuleType(e.target.value as "whitelist" | "blacklist")
                    }
                    className="w-full rounded-md border border-border/40 bg-background/50 px-3 py-2 text-sm text-foreground focus:outline-hidden"
                  >
                    <option value="whitelist">{t("allowList")}</option>
                    <option value="blacklist">{t("blockList")}</option>
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor={descriptionId}
                  className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2 block"
                >
                  {t("descriptionOptional")}
                </label>
                <Input
                  id={descriptionId}
                  placeholder={
                    valueType === "ip"
                      ? t("descriptionIpPlaceholder")
                      : t("descriptionUrlPlaceholder")
                  }
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="bg-background/50 border-border/40"
                />
              </div>

              <div>
                <label
                  htmlFor={reasonId}
                  className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2 block"
                >
                  {t("reasonOptional")}
                </label>
                <Input
                  id={reasonId}
                  placeholder={t("reasonPlaceholder")}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="bg-background/50 border-border/40"
                />
              </div>

              <div>
                <div className="mb-2 flex items-center gap-1.5">
                  <label
                    htmlFor={expiryId}
                    className="text-xs font-semibold text-muted-foreground uppercase tracking-wide block"
                  >
                    {t("expires")}
                  </label>
                  <InfoHint label={t("aboutExpiryLabel")}>
                    {t("aboutExpiryBody")}
                  </InfoHint>
                </div>
                <select
                  id={expiryId}
                  value={expiry}
                  onChange={(e) => setExpiry(e.target.value)}
                  className="w-full rounded-md border border-border/40 bg-background/50 px-3 py-2 text-sm text-foreground focus:outline-hidden"
                >
                  {EXPIRY_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {t(`expiry.${o.value}`)}
                    </option>
                  ))}
                </select>
              </div>

              <Button type="submit" className="w-full" disabled={!newValue}>
                <Plus aria-hidden="true" className="h-4 w-4 mr-2" />
                {t("addRule")}
              </Button>
            </form>
          </CardContent>
        </Card>

        {/* Rules List */}
        <Card data-skeleton-section="list" className="overflow-hidden">
          <AdminPanelHeader
            icon={Globe}
            title={t("listTitle")}
            subtitle={t("listSubtitle")}
            status={
              // Hidden on a failed load: "0 active" next to the title would
              // be the same false all-clear the empty state below is careful
              // not to render.
              fetchError ? null : (
                <StatusPill tone="neutral">
                  {t("activeCount", {
                    count: String(rules.filter((r) => r.is_active).length),
                  })}
                </StatusPill>
              )
            }
            actions={
              <Button
                variant="outline"
                size="sm"
                className="h-9 px-3 gap-2 border-border/40 shrink-0"
                onClick={() => fetchRules()}
                disabled={loading}
                aria-label={t("refreshAria")}
              >
                <RefreshCw
                  aria-hidden="true"
                  className={cn("h-4 w-4", loading && "animate-spin")}
                />
                <span className="hidden sm:inline">{tCommon("refresh")}</span>
              </Button>
            }
          >
            {/* The paused toggle is a filter over the list below, not a panel
                action, so it sits on the filter row rather than beside
                Refresh. */}
            {pausedCount > 0 && (
              <div className="flex items-center gap-2">
                <Button
                  variant={showPaused ? "secondary" : "outline"}
                  size="sm"
                  className="h-9 px-3 gap-2 border-border/40"
                  onClick={() => setShowPaused((v) => !v)}
                  aria-pressed={showPaused}
                >
                  <PauseCircle aria-hidden="true" className="h-4 w-4" />
                  {showPaused
                    ? t("hidePaused")
                    : t("showPaused", { count: String(pausedCount) })}
                </Button>
              </div>
            )}
          </AdminPanelHeader>

          <CardContent className="p-0">
            {loading && rules.length === 0 ? (
              <SkeletonRegion label={t("loading")}>
                <DataTableSkeleton rows={6} />
              </SkeletonRegion>
            ) : fetchError ? (
              <EmptyState
                icon={AlertTriangle}
                title={t("loadFailedTitle")}
                description={fetchError}
              />
            ) : rules.length === 0 ? (
              <EmptyState
                icon={Network}
                title={t("emptyTitle")}
                description={t("emptyDescription")}
              />
            ) : sortedRules.length === 0 ? (
              <EmptyState
                icon={Network}
                title={t("noneOfType", { type: typeFilter })}
                description={
                  pausedCount > 0 && !showPaused
                    ? t("allPaused", { count: String(pausedCount) })
                    : t("tryFilter")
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
                            {t("colRule")}
                          </TableHead>
                          <TableHead className="px-4 h-10 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                            {t("colType")}
                          </TableHead>
                          <TableHead className="px-4 h-10">
                            <SortableHeader
                              label={t("hits")}
                              active={sortColumn === "hits"}
                              direction={sortDirection}
                              onClick={handleSortHits}
                            />
                          </TableHead>
                          <TableHead className="px-4 h-10 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                            {t("created")}
                          </TableHead>
                          {/* expires_at has always been on the row and was
                              only visible inside the detail modal, so "which
                              of my blocks lapse this week" could not be
                              answered from the list at all. */}
                          <TableHead className="px-4 h-10 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                            {t("expires")}
                          </TableHead>
                          <TableHead className="px-5 h-10 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground text-right">
                            {tCommon("actions")}
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody
                        className={cn(
                          "transition-opacity duration-200",
                          loading && "opacity-40 pointer-events-none",
                        )}
                      >
                        {sortedRules.map((rule) => {
                          const expiresIn = ruleExpiry(rule.expires_at);
                          return (
                            /* a11y (SC 2.1.1): row click was the only route to
                               a rule's detail panel. See the note on the same
                               fix in components/admin/users/users-tab.tsx. */
                            <TableRow
                              key={rule.id}
                              tabIndex={0}
                              className="border-border/40 hover:bg-muted/50 transition-colors group cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                              onClick={() => setSelectedRule(rule)}
                              onKeyDown={(e) => {
                                if (e.target !== e.currentTarget) return;
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  setSelectedRule(rule);
                                }
                              }}
                            >
                              <TableCell className="px-5 py-2.5">
                                <div className="flex items-center gap-3">
                                  <div className="p-2 rounded-lg bg-muted/50 shrink-0">
                                    {rule.value_type === "url" ? (
                                      <Globe
                                        aria-hidden="true"
                                        className="h-4 w-4 text-muted-foreground"
                                      />
                                    ) : (
                                      <Network
                                        aria-hidden="true"
                                        className="h-4 w-4 text-muted-foreground"
                                      />
                                    )}
                                  </div>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2 min-w-0">
                                      <p className="text-sm font-mono text-foreground truncate">
                                        {rule.ip_address}
                                      </p>
                                      {/* A verified domain owner can block
                                          their own domain from the Attack
                                          surface page, and that lands in this
                                          same table. Without a marker it is
                                          indistinguishable from a staff block,
                                          so an admin sees a blocked domain
                                          with no idea who blocked it. */}
                                      {rule.created_by_name && (
                                        <span
                                          title={t("addedBy", {
                                            name: rule.created_by_name,
                                          })}
                                          className="shrink-0 rounded-md border border-border bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground"
                                        >
                                          {rule.created_by_name}
                                        </span>
                                      )}
                                    </div>
                                    {rule.description && (
                                      <p className="text-xs text-muted-foreground truncate mt-0.5">
                                        {rule.description}
                                      </p>
                                    )}
                                  </div>
                                </div>
                              </TableCell>
                              <TableCell className="px-4 py-2.5">
                                <Badge
                                  className={cn(
                                    "text-[11px] px-2 py-0.5 font-medium",
                                    rule.rule_type === "whitelist"
                                      ? "bg-[hsl(var(--success))]/10 text-[hsl(var(--success))] border-[hsl(var(--success))]/20"
                                      : "bg-destructive/10 text-destructive border-destructive/20",
                                  )}
                                >
                                  {rule.rule_type === "whitelist"
                                    ? t("allow")
                                    : t("block")}
                                </Badge>
                                {!rule.is_active && (
                                  <StatusPill
                                    tone="warn"
                                    icon={PauseCircle}
                                    className="ml-1.5"
                                  >
                                    {t("paused")}
                                  </StatusPill>
                                )}
                              </TableCell>
                              <TableCell className="px-4 py-2.5">
                                <span className="text-sm font-medium text-foreground tabular-nums">
                                  {fmt.number(rule.hit_count)}
                                </span>
                              </TableCell>
                              <TableCell className="px-4 py-2.5 text-sm text-muted-foreground whitespace-nowrap tabular-nums">
                                {fmt.date(rule.created_at) ?? t("unknownDate")}
                              </TableCell>
                              <TableCell className="px-4 py-2.5 whitespace-nowrap">
                                {expiresIn.state === "expired" ||
                                expiresIn.state === "soon" ? (
                                  <StatusPill
                                    tone={
                                      expiresIn.state === "expired"
                                        ? "crit"
                                        : "warn"
                                    }
                                  >
                                    {expiryLabel(rule)}
                                  </StatusPill>
                                ) : (
                                  <span
                                    className={cn(
                                      "text-sm tabular-nums",
                                      expiresIn.state === "none"
                                        ? "text-muted-foreground"
                                        : "text-muted-foreground",
                                    )}
                                  >
                                    {expiryLabel(rule)}
                                  </span>
                                )}
                              </TableCell>
                              <TableCell className="px-5 py-2.5">
                                <div className="flex items-center justify-end gap-1">
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-8 gap-1.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedRule(rule);
                                    }}
                                  >
                                    <Eye
                                      aria-hidden="true"
                                      className="h-3.5 w-3.5"
                                    />
                                    <span className="text-xs">{t("view")}</span>
                                  </Button>
                                  {/* Delete is the one irreversible action in
                                    the row, so it does not hide behind the
                                    same hover as View. */}
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="h-8 w-8 p-0 border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setPendingDelete(rule);
                                    }}
                                    aria-label={t("deleteAria", {
                                      value: rule.ip_address,
                                    })}
                                  >
                                    <Trash2
                                      aria-hidden="true"
                                      className="h-3.5 w-3.5"
                                    />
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
                <div
                  className={cn(
                    "md:hidden flex flex-col transition-opacity duration-200",
                    loading && "opacity-40 pointer-events-none",
                  )}
                >
                  {sortedRules.map((rule) => {
                    const expiresIn = ruleExpiry(rule.expires_at);
                    return (
                      /* a11y (SC 2.1.1 / 4.1.2): the md:hidden mirror of the
                       table row above, and below md it is the ONLY route to a
                       rule's detail. It is a plain div, so unlike the <tr> it
                       can take role="button" without displacing a table
                       role. */
                      <div
                        key={rule.id}
                        role="button"
                        tabIndex={0}
                        className="flex items-center gap-3 px-5 py-4 border-b border-border/40 last:border-0 hover:bg-muted/50 transition-colors cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                        onClick={() => setSelectedRule(rule)}
                        onKeyDown={(e) => {
                          if (e.target !== e.currentTarget) return;
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setSelectedRule(rule);
                          }
                        }}
                      >
                        <div className="p-2 rounded-lg bg-muted/50 shrink-0">
                          {rule.value_type === "url" ? (
                            <Globe
                              aria-hidden="true"
                              className="h-4 w-4 text-muted-foreground"
                            />
                          ) : (
                            <Network
                              aria-hidden="true"
                              className="h-4 w-4 text-muted-foreground"
                            />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          {/* flex-wrap: the Allow/Block badge and the Paused
                              pill beside it are both shrink-0, so an IPv6 or
                              a URL had about 74px on a phone. */}
                          <div className="flex flex-wrap items-center gap-2 mb-0.5">
                            <p
                              title={rule.ip_address}
                              className="min-w-0 text-sm font-mono text-foreground truncate"
                            >
                              {rule.ip_address}
                            </p>
                            <Badge
                              className={cn(
                                "text-[11px] px-1.5 py-0 font-medium shrink-0",
                                rule.rule_type === "whitelist"
                                  ? "bg-[hsl(var(--success))]/10 text-[hsl(var(--success))] border-[hsl(var(--success))]/20"
                                  : "bg-destructive/10 text-destructive border-destructive/20",
                              )}
                            >
                              {rule.rule_type === "whitelist"
                                ? t("allow")
                                : t("block")}
                            </Badge>
                            {!rule.is_active && (
                              <StatusPill
                                tone="warn"
                                icon={PauseCircle}
                                className="shrink-0"
                              >
                                {t("paused")}
                              </StatusPill>
                            )}
                          </div>
                          {rule.description && (
                            <p className="text-xs text-muted-foreground truncate mb-1">
                              {rule.description}
                            </p>
                          )}
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                            <span className="tabular-nums">
                              {t("hitCount", { count: rule.hit_count })}
                            </span>
                            <span className="tabular-nums">
                              {fmt.monthDay(rule.created_at) ??
                                t("unknownDate")}
                            </span>
                            {(expiresIn.state === "expired" ||
                              expiresIn.state === "soon") && (
                              <StatusPill
                                tone={
                                  expiresIn.state === "expired"
                                    ? "crit"
                                    : "warn"
                                }
                              >
                                {expiryLabel(rule)}
                              </StatusPill>
                            )}
                          </div>
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-11 w-11 sm:h-8 sm:w-8 p-0 shrink-0 border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPendingDelete(rule);
                          }}
                          aria-label={t("deleteAria", {
                            value: rule.ip_address,
                          })}
                        >
                          <Trash2 aria-hidden="true" className="h-4 w-4" />
                        </Button>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </CardContent>
        </Card>

        {/* Add Rule Confirmation Modal */}
        <SaveConfirmationModal
          isOpen={showAddModal}
          onClose={() => setShowAddModal(false)}
          onConfirm={async () => {
            await handleAddRule();
            setShowAddModal(false);
          }}
          title={t("addTitle")}
          description={t("addDescription", {
            rule: ruleType,
            value: valueType,
          })}
          changes={addChangeItems}
          loading={adding}
          confirmText={t("addRule")}
        />

        {/* Delete Confirmation Modal */}
        <SaveConfirmationModal
          isOpen={!!pendingDelete}
          onClose={() => setPendingDelete(null)}
          onConfirm={handleDeleteRule}
          title={t("deleteTitle")}
          description={t("deleteDescription")}
          changes={
            pendingDelete
              ? [
                  {
                    field: "value",
                    label:
                      pendingDelete.value_type === "url"
                        ? t("urlDomain")
                        : t("ipAddress"),
                    oldValue: pendingDelete.ip_address,
                    newValue: t("removed"),
                  },
                  {
                    field: "rule_type",
                    label: t("ruleType"),
                    oldValue: pendingDelete.rule_type,
                    newValue: t("deleted"),
                  },
                ]
              : []
          }
          loading={deleting}
          confirmText={t("deleteConfirm")}
          variant="destructive"
        />
        {confirmDialog}
      </div>
    </>
  );
}
