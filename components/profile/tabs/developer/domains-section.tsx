"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { InfoHint } from "@/components/shared/info-hint";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useConfirm } from "@/components/shared/use-confirm";
import { cn } from "@/lib/ui/utils";
import {
  useCopyFeedback,
  CopiedAnnouncement,
} from "@/components/shared/copy-feedback";
import { TeamAssignSelect } from "@/components/shared/team-assign-select";
import { useAssignableTeams } from "@/lib/hooks/use-assignable-teams";
import { useAuth } from "@/components/providers/auth-provider";
import { formatDate } from "@/lib/ui/format-date";
import { API } from "@/lib/config/client-constants";
import {
  Plus,
  Trash2,
  ShieldCheck,
  ShieldAlert,
  ShieldQuestion,
  Loader2,
  Copy,
  Check,
  ChevronDown,
  ChevronRight,
  Users,
  UserMinus,
} from "lucide-react";

type DomainStatus = "pending" | "verified" | "failed" | "reverify_failed";

interface DomainItem {
  id: number;
  domain: string;
  /** Who proved the domain. The list also carries domains a teammate shared,
   *  and PATCH /api/v3/domains/[id] is scoped to the owner. */
  user_id?: number;
  team_id: number | null;
  status: DomainStatus;
  verification_method: string;
  created_at: string;
  verified_at: string | null;
  last_checked_at: string | null;
  last_check_error: string | null;
  verificationRecordName: string;
  /** Only present on the create response (a fresh add or a re-add of an
   *  already-pending domain) -- the token itself is never returned by the
   *  list endpoint, same "shown when relevant, not stored client-side
   *  forever" contract as a webhook's signing secret. */
  verificationRecordValue?: string;
}

interface DomainsSectionProps {
  setError: (message: string | null) => void;
  setSuccess: (message: string | null) => void;
}

function statusMeta(status: DomainStatus) {
  switch (status) {
    case "verified":
      return {
        label: "Verified",
        icon: ShieldCheck,
        className:
          "bg-[hsl(var(--success))]/10 text-[hsl(var(--success))] border-[hsl(var(--success))]/25",
      };
    case "reverify_failed":
      return {
        label: "Needs re-verification",
        icon: ShieldAlert,
        className:
          "bg-[hsl(var(--warning))]/10 text-[hsl(var(--warning))] border-[hsl(var(--warning))]/25",
      };
    case "failed":
      return {
        label: "Not verified",
        icon: ShieldQuestion,
        className: "bg-muted text-muted-foreground border-border",
      };
    case "pending":
    default:
      return {
        label: "Pending",
        icon: ShieldQuestion,
        className: "bg-muted text-muted-foreground border-border",
      };
  }
}

/**
 * Domains sub-section of the Developer tab. Self-contained (fetches and
 * owns its own list) rather than routed through the shell's shared state
 * like API Keys/Webhooks/Schedules: domain verification doesn't share any
 * state with those three, so lifting it to the shell would only add
 * prop-drilling with nothing to show for it. Its own delete confirmation
 * dialog follows for the same reason.
 */
export function DomainsSection({ setError, setSuccess }: DomainsSectionProps) {
  const [domains, setDomains] = useState<DomainItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [newDomain, setNewDomain] = useState("");
  const [adding, setAdding] = useState(false);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [verifyingId, setVerifyingId] = useState<number | null>(null);
  const { copied: copiedField, copy: copyValue } = useCopyFeedback();
  const [deleteTarget, setDeleteTarget] = useState<DomainItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  // Team assignment. Owner-only server-side (the UPDATE is scoped `AND
  // user_id = $3`), so the picker is only drawn on rows the caller proved.
  const { me } = useAuth();
  const teams = useAssignableTeams();
  const { confirm, confirmDialog } = useConfirm();
  const [assigningTeamId, setAssigningTeamId] = useState<number | null>(null);

  const teamLabel = (teamId: number) =>
    teams.all.find((team) => team.id === teamId)?.name ?? "A team";

  // A failed load used to read as "No domains yet", the same words an empty
  // account sees, on the page whose whole purpose is these domains. The
  // webhooks, API keys and schedules loaders in app/profile/page.tsx already
  // tell the two apart; this one said it matched them and did not.
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setLoadFailed(false);
      try {
        const res = await fetch(API.DOMAINS);
        const data = await res.json();
        if (cancelled) return;
        if (res.ok) setDomains(data.domains ?? []);
        else setLoadFailed(true);
      } catch {
        if (!cancelled) setLoadFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  // Every handler starts from a clean page. The banners belong to the parent
  // and outlive the action that raised them, so a failed add followed by a
  // good one left both on screen, contradicting each other.
  function clearBanners() {
    setError(null);
    setSuccess(null);
  }

  async function handleAddDomain() {
    if (!newDomain.trim()) return;
    clearBanners();
    setAdding(true);
    try {
      const res = await fetch(API.DOMAINS, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domain: newDomain.trim() }),
      });
      const data = await res.json();
      if (res.ok) {
        setDomains((prev) => {
          const withoutDuplicate = prev.filter((d) => d.id !== data.id);
          return [
            {
              id: data.id,
              domain: data.domain,
              user_id: data.user_id,
              team_id: data.team_id ?? null,
              status: data.status,
              verification_method: "dns_txt",
              created_at: data.createdAt ?? new Date().toISOString(),
              verified_at: null,
              last_checked_at: null,
              last_check_error: null,
              verificationRecordName: data.verificationRecordName,
              verificationRecordValue: data.verificationRecordValue,
            },
            ...withoutDuplicate,
          ];
        });
        setExpandedId(data.id);
        setNewDomain("");
        setSuccess(
          data.alreadyExists
            ? "That domain is already on your list."
            : "Domain added. Publish the DNS record below to verify it.",
        );
      } else {
        setError(data.error || "Failed to add domain.");
      }
    } catch {
      setError("Failed to add domain.");
    }
    setAdding(false);
  }

  async function handleVerifyNow(domain: DomainItem) {
    setVerifyingId(domain.id);
    clearBanners();
    try {
      const res = await fetch(API.DOMAIN_VERIFY(domain.id), {
        method: "POST",
      });
      const data = await res.json();
      if (res.ok) {
        setDomains((prev) =>
          prev.map((d) =>
            d.id === domain.id
              ? {
                  ...d,
                  status: data.status,
                  verified_at: data.verified
                    ? new Date().toISOString()
                    : d.verified_at,
                  last_checked_at: new Date().toISOString(),
                  last_check_error: data.verified ? null : (data.error ?? null),
                }
              : d,
          ),
        );
        if (data.verified) {
          setSuccess(`${domain.domain} is verified.`);
          setExpandedId(null);
        } else {
          setError(
            data.error ||
              "Verification failed. Check the DNS record and try again.",
          );
        }
      } else {
        setError(data.error || "Failed to check verification.");
      }
    } catch {
      setError("Failed to check verification.");
    }
    setVerifyingId(null);
  }

  /** Share a verified domain with a team, or take it back. `null` unassigns,
   *  which is the one value the route accepts without checking the caller's
   *  teams. */
  async function handleAssignTeam(
    domain: DomainItem,
    teamId: number | null,
  ): Promise<string | null> {
    clearBanners();
    setAssigningTeamId(domain.id);
    try {
      const res = await fetch(API.DOMAIN(domain.id), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ teamId }),
      });
      const data = await res.json();
      if (!res.ok) {
        return data.error || "Failed to change the domain's team.";
      }
      setDomains((prev) =>
        prev.map((d) =>
          d.id === domain.id ? { ...d, team_id: data.team_id ?? null } : d,
        ),
      );
      setSuccess(
        teamId === null
          ? `${domain.domain} is yours alone again.`
          : `${domain.domain} is shared with ${teamLabel(teamId)}, who can now run Active Probing against it.`,
      );
      return null;
    } catch {
      return "Failed to change the domain's team.";
    } finally {
      setAssigningTeamId(null);
    }
  }

  /**
   * A team owner or admin taking a teammate's domain off the team (PATCH
   * /api/v3/domains/[id] with teamId null, the one PATCH a non-owner may
   * send). The row is the teammate's, so it leaves this list rather than
   * turning into a personal domain of the caller's. Throws with the server's
   * reason so the confirmation stays open and shows it.
   */
  async function handleStopSharing(domain: DomainItem, teamName: string) {
    clearBanners();
    let res: Response;
    try {
      res = await fetch(API.DOMAIN(domain.id), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ teamId: null }),
      });
    } catch {
      throw new Error("We could not reach the server. Try again.");
    }
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as {
        error?: unknown;
      } | null;
      throw new Error(
        typeof data?.error === "string" && data.error
          ? data.error
          : "We could not stop sharing that domain. Try again.",
      );
    }
    setDomains((prev) => prev.filter((d) => d.id !== domain.id));
    setSuccess(`${domain.domain} is no longer shared with ${teamName}.`);
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    clearBanners();
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await fetch(`${API.DOMAINS}?id=${deleteTarget.id}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setDomains((prev) => prev.filter((d) => d.id !== deleteTarget.id));
        setSuccess(`${deleteTarget.domain} removed.`);
        setDeleteTarget(null);
      } else {
        const data = await res.json().catch(() => ({}));
        setDeleteError(data.error || "Failed to remove domain.");
      }
    } catch {
      setDeleteError("Failed to remove domain.");
    } finally {
      setDeleting(false);
    }
  }

  async function handleCopy(field: string, value: string) {
    await copyValue(value, field);
  }

  return (
    <section className="flex flex-col gap-4">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            Verified domains
          </h2>
          <InfoHint label="About domain verification" size="lg">
            <span className="block">
              A verified domain is required before Active Probing (real
              SQLi/XSS/SSTI canary payloads submitted to the target) can run
              against it.
            </span>
            {teams.assignable.length > 0 && (
              <span className="mt-2 block">
                Assign one to a team and your teammates can probe it too,
                without each proving the domain themselves.
              </span>
            )}
          </InfoHint>
        </div>
        <p className="text-sm text-muted-foreground mt-0.5 max-w-prose leading-relaxed">
          Prove you control a domain by publishing a DNS TXT record.
        </p>
      </div>

      <Card className="border-border/50 bg-card/50">
        <CardContent className="pt-6 space-y-4">
          <div className="flex flex-col sm:flex-row gap-2 p-4 rounded-lg border border-border bg-secondary/30">
            <div className="flex-1 min-w-0">
              <Label htmlFor="domain-input" className="sr-only">
                Domain
              </Label>
              <Input
                id="domain-input"
                placeholder="example.com"
                value={newDomain}
                onChange={(e) => setNewDomain(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleAddDomain();
                }}
                className="bg-card h-10 w-full"
              />
            </div>
            <Button
              disabled={!newDomain.trim() || adding}
              onClick={handleAddDomain}
              className="shrink-0"
            >
              {adding ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
              <span className="ml-1.5">Add domain</span>
            </Button>
          </div>

          {loading ? (
            <div className="py-6 flex justify-center">
              <Loader2
                className="h-5 w-5 animate-spin text-muted-foreground"
                aria-hidden="true"
              />
            </div>
          ) : loadFailed ? (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-3 py-2 text-sm text-destructive"
            >
              <span>Couldn&apos;t load your domains.</span>
              <Button
                variant="outline"
                size="sm"
                className="h-8"
                onClick={() => setReloadKey((k) => k + 1)}
              >
                Try again
              </Button>
            </div>
          ) : domains.length === 0 ? (
            <p className="text-sm text-muted-foreground py-2 max-w-prose leading-relaxed">
              No domains yet. Add one above to unlock Active Probing against it
              (and everything under it) once you've proven you control it.
            </p>
          ) : (
            <div className="rounded-lg border border-border divide-y divide-border/60 overflow-hidden">
              {domains.map((d) => {
                const meta = statusMeta(d.status);
                const StatusIcon = meta.icon;
                const isExpanded = expandedId === d.id;
                const needsRecord = d.status !== "verified";

                // Verify needs canWrite on the server, and the list carries
                // domains a teammate shared as well as the caller's own. Same
                // mirror of getTeamResourceAccess used by the webhooks and
                // schedules lists.
                const isOwn = me?.userId != null && d.user_id === me.userId;
                const isWritable =
                  isOwn ||
                  (d.team_id != null &&
                    teams.assignable.some((t) => t.id === d.team_id));
                // Removing is the verifier's alone (DELETE /domains is
                // owner-only, since the proof of ownership is theirs). An
                // owner or admin of the team it is shared with can take it off
                // the team instead, which keeps the proof in place.
                const sharedTeam =
                  !isOwn && d.team_id != null
                    ? teams.all.find(
                        (t) =>
                          t.id === d.team_id &&
                          (t.role === "owner" || t.role === "admin"),
                      )
                    : undefined;

                return (
                  <div key={d.id}>
                    {/* The controls take their own line below sm. An
                        unverified domain carries three shrink-0 buttons ("DNS
                        record", "Verify now" and the trash) worth about 235px,
                        which on a 320px screen left essentially nothing for
                        the domain itself and its status badge. w-full on the
                        button group rather than flex-col on the row, so the
                        status glyph stays on the domain's line instead of
                        sitting alone above it. */}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 transition-colors hover:bg-muted/30">
                      <StatusIcon
                        className={cn(
                          "h-4 w-4 shrink-0",
                          d.status === "verified"
                            ? "text-[hsl(var(--success))]"
                            : "text-muted-foreground",
                        )}
                        aria-hidden="true"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p
                            title={d.domain}
                            className="min-w-0 text-sm font-medium text-foreground truncate"
                          >
                            {d.domain}
                          </p>
                          <Badge
                            variant="outline"
                            className={cn(
                              "text-[10px] px-1.5 py-0",
                              meta.className,
                            )}
                          >
                            {meta.label}
                          </Badge>
                          {/* Names the team rather than just flagging "shared":
                              this list also holds domains a teammate proved. */}
                          {d.team_id != null && (
                            <Badge
                              variant="outline"
                              className="gap-1 border-primary/20 bg-primary/10 px-1.5 py-0 text-[10px] text-primary"
                            >
                              <Users
                                className="h-2.5 w-2.5"
                                aria-hidden="true"
                              />
                              {teamLabel(d.team_id)}
                            </Badge>
                          )}
                        </div>
                        {d.status === "verified" && d.verified_at && (
                          <p className="text-xs text-muted-foreground">
                            Verified {formatDate(d.verified_at)}
                          </p>
                        )}
                      </div>
                      <div className="flex w-full flex-wrap items-center gap-1 sm:w-auto sm:shrink-0">
                        {/* Owner only. PATCH /api/v3/domains/[id] scopes its
                            UPDATE to `user_id = <caller>` and 404s otherwise,
                            so a teammate reading a shared domain gets no
                            picker rather than one that fails. */}
                        {teams.loaded &&
                          me?.userId != null &&
                          d.user_id === me.userId && (
                            <TeamAssignSelect
                              className="mr-1"
                              teams={teams.assignable}
                              value={d.team_id}
                              currentTeamName={
                                d.team_id != null ? teamLabel(d.team_id) : null
                              }
                              busy={assigningTeamId === d.id}
                              label={`Team for ${d.domain}`}
                              description="Teammates can run Active Probing against it."
                              onChange={(teamId) => handleAssignTeam(d, teamId)}
                            />
                          )}
                        {/* Two different sizes of thing, so two affordances.
                            An unverified row needs one TXT record, which is
                            small and belongs to adding the domain, so it stays
                            a disclosure right here. A verified one opens
                            DomainControlPanel: every published scan of the
                            domain, per-scan unpublish and share revocation, and
                            the block switch. That is ~400 lines, and expanding
                            it inside a row pushed everything below it down by
                            the height of a page. It has its own page now. */}
                        {needsRecord ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-11 sm:h-7 gap-1 text-xs"
                            // a11y (SC 4.1.2): a rotating chevron was the only
                            // signal that this expands the DNS record block.
                            aria-expanded={isExpanded}
                            onClick={() =>
                              setExpandedId(isExpanded ? null : d.id)
                            }
                          >
                            DNS record
                            <ChevronDown
                              className={cn(
                                "h-3.5 w-3.5 transition-transform",
                                isExpanded && "rotate-180",
                              )}
                              aria-hidden="true"
                            />
                          </Button>
                        ) : (
                          <Button
                            asChild
                            variant="ghost"
                            size="sm"
                            className="h-11 sm:h-7 gap-1 text-xs"
                          >
                            <Link
                              href={`/domains/${d.id}`}
                              aria-label={`Manage ${d.domain}`}
                            >
                              Manage
                              <ChevronRight
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                            </Link>
                          </Button>
                        )}
                        {needsRecord && isWritable && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-11 sm:h-7 text-xs text-primary hover:text-primary hover:bg-primary/10"
                            disabled={verifyingId === d.id}
                            onClick={() => handleVerifyNow(d)}
                          >
                            {verifyingId === d.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              "Verify now"
                            )}
                          </Button>
                        )}
                        {sharedTeam && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-11 sm:h-7 gap-1.5 text-xs"
                            onClick={() =>
                              confirm({
                                title: `Stop sharing ${d.domain} with ${sharedTeam.name}?`,
                                description:
                                  "Nobody on the team can run Active Probing or a port sweep against it any more. It stays verified for the teammate who proved it, and only they can share it again.",
                                confirmLabel: "Stop sharing",
                                danger: true,
                                onConfirm: () =>
                                  handleStopSharing(d, sharedTeam.name),
                              })
                            }
                          >
                            <UserMinus
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            Stop sharing
                          </Button>
                        )}
                        {isOwn && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-11 w-11 sm:h-7 sm:w-7 text-destructive hover:text-destructive hover:bg-destructive/10"
                            onClick={() => {
                              setDeleteError(null);
                              setDeleteTarget(d);
                            }}
                            title="Remove domain"
                            aria-label={`Remove domain ${d.domain}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>

                    {isExpanded && needsRecord && (
                      <div className="px-4 pb-4 pt-1 bg-muted/20 flex flex-col gap-3">
                        {d.last_check_error && (
                          <p className="text-xs text-destructive">
                            {d.last_check_error}
                          </p>
                        )}
                        <p className="text-xs text-muted-foreground">
                          Add a TXT record at this name:
                        </p>
                        <div className="flex items-center gap-2">
                          <code className="flex-1 min-w-0 rounded-md border border-border bg-card px-2.5 py-2 font-mono text-xs text-foreground overflow-x-auto whitespace-nowrap">
                            {d.verificationRecordName}
                          </code>
                          <Button
                            variant="outline"
                            size="icon"
                            className="h-11 w-11 sm:h-8 sm:w-8 shrink-0"
                            onClick={() =>
                              handleCopy(
                                `name-${d.id}`,
                                d.verificationRecordName,
                              )
                            }
                            title="Copy record name"
                            aria-label={
                              copiedField === `name-${d.id}`
                                ? "Record name copied"
                                : "Copy record name"
                            }
                          >
                            {copiedField === `name-${d.id}` ? (
                              <Check aria-hidden className="h-3.5 w-3.5" />
                            ) : (
                              <Copy aria-hidden className="h-3.5 w-3.5" />
                            )}
                          </Button>
                          <CopiedAnnouncement
                            copied={copiedField === `name-${d.id}`}
                            noun="record name"
                          />
                        </div>
                        {d.verificationRecordValue ? (
                          <>
                            <p className="text-xs text-muted-foreground">
                              With this value:
                            </p>
                            <div className="flex items-center gap-2">
                              <code className="flex-1 min-w-0 rounded-md border border-border bg-card px-2.5 py-2 font-mono text-xs text-foreground overflow-x-auto whitespace-nowrap">
                                {d.verificationRecordValue}
                              </code>
                              <Button
                                variant="outline"
                                size="icon"
                                className="h-11 w-11 sm:h-8 sm:w-8 shrink-0"
                                onClick={() =>
                                  handleCopy(
                                    `value-${d.id}`,
                                    d.verificationRecordValue!,
                                  )
                                }
                                title="Copy record value"
                                aria-label={
                                  copiedField === `value-${d.id}`
                                    ? "Record value copied"
                                    : "Copy record value"
                                }
                              >
                                {copiedField === `value-${d.id}` ? (
                                  <Check aria-hidden className="h-3.5 w-3.5" />
                                ) : (
                                  <Copy aria-hidden className="h-3.5 w-3.5" />
                                )}
                              </Button>
                              <CopiedAnnouncement
                                copied={copiedField === `value-${d.id}`}
                                noun="record value"
                              />
                            </div>
                          </>
                        ) : (
                          <p className="text-xs text-muted-foreground italic">
                            The record value was only shown when this domain was
                            added. If you lost it, remove and re-add the domain
                            for a fresh one.
                          </p>
                        )}
                        <p className="text-xs text-muted-foreground">
                          DNS changes can take a few minutes to propagate. Click
                          &quot;Verify now&quot; once it&apos;s live.
                        </p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={deleteTarget !== null}
        danger
        busy={deleting}
        error={deleteError}
        title={`Remove ${deleteTarget?.domain}?`}
        description="Active Probing will no longer be allowed against this domain (or its subdomains) until it's verified again."
        confirmLabel="Remove domain"
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
      {confirmDialog}
    </section>
  );
}
