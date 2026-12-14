"use client";

import { useCallback, useEffect, useState } from "react";
import { CloudUpload, Loader2, PlugZap, Plus, RefreshCw } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  AdminPanelHeader,
  SkeletonRegion,
  StatusPill,
} from "@/components/admin/shared";
import { SkeletonBlock } from "@/components/shared/skeleton";
import { formatRelativeTime } from "@/components/admin/utils";
import { InlineAlert } from "@/components/shared/inline-alert";
import { InfoHint } from "@/components/shared/info-hint";
import { useConfirm } from "@/components/shared/use-confirm";
import { useAuth } from "@/components/providers/auth-provider";
import { API } from "@/lib/config/client-constants";
import { formatDateTime } from "@/lib/ui/format-date";
import { plural } from "@/lib/ui/plural";
import { useVisibleInterval } from "@/lib/hooks/use-visible-interval";
import { BackupTargetDialog } from "./backup-target-dialog";
import { BackupRemoteList } from "./backup-remote-list";
import {
  parseTargetsAnswer,
  providerLabel,
  type BackupTarget,
  type BackupTargetsAnswer,
  type BackupTargetTestResult,
} from "./backup-target-types";

async function readError(res: Response, fallback: string): Promise<string> {
  const data = (await res.json().catch(() => null)) as {
    error?: unknown;
  } | null;
  return typeof data?.error === "string" && data.error ? data.error : fallback;
}

interface SyncResult {
  targetId: number;
  name: string;
  ok: boolean;
  error?: string;
}

interface SyncJob {
  id: string;
  status: "running" | "success" | "failed";
  log: string[];
  error: string | null;
}

/** One line per target, and whether every one of them went through. */
interface SyncReport {
  ok: boolean;
  lines: string[];
}

function reportFromResults(results: SyncResult[]): SyncReport {
  return {
    ok: results.every((r) => r.ok),
    lines:
      results.length === 0
        ? ["No target was enabled, so nothing was uploaded."]
        : results.map(
            (r) => `${r.name}: ${r.ok ? "uploaded" : (r.error ?? "failed")}`,
          ),
  };
}

function reportFromJob(job: SyncJob): SyncReport {
  const lines = job.log
    .map((line) => line.trim())
    .filter((line) => line.startsWith("Off-site copy"));
  if (lines.length === 0 && job.error) lines.push(job.error);
  return { ok: job.status === "success", lines };
}

/**
 * Admin > Backup > Off-site copies. Every enabled target gets each backup
 * after the in-app manual and scheduled runs (the CLI keeps its single
 * presigned URL). Viewing, testing, syncing and listing are open to anyone
 * who can open the Backup tab; creating, editing, enabling, deleting and
 * downloading are super admin only. The server refuses those to everyone
 * else regardless, so the controls are simply not drawn for them.
 */
export function BackupTargetsPanel() {
  const { me } = useAuth();
  const isSuperAdmin = me?.role === "super_admin";

  const [data, setData] = useState<BackupTargetsAnswer | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [dialog, setDialog] = useState<{ target: BackupTarget | null } | null>(
    null,
  );
  const [open, setOpen] = useState<number | null>(null);
  const [rowNotes, setRowNotes] = useState<
    Record<number, { tone: "error" | "success"; text: string }>
  >({});
  const [busyId, setBusyId] = useState<number | null>(null);
  const [starting, setStarting] = useState(false);
  const [syncJob, setSyncJob] = useState<string | null>(null);
  const [syncReport, setSyncReport] = useState<SyncReport | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const syncing = starting || syncJob !== null;
  const { confirm, confirmDialog } = useConfirm();

  const load = useCallback(async () => {
    try {
      const res = await fetch(API.ADMIN_BACKUP_TARGETS);
      if (!res.ok) {
        setLoadFailed(true);
        return;
      }
      setData(parseTargetsAnswer(await res.json()));
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-mount: setState only fires after the request resolves
    void load();
  }, [load]);

  const note = (
    id: number,
    next?: { tone: "error" | "success"; text: string },
  ) =>
    setRowNotes((prev) => {
      const copy = { ...prev };
      if (next) copy[id] = next;
      else delete copy[id];
      return copy;
    });

  const setEnabled = async (target: BackupTarget, enabled: boolean) => {
    setBusyId(target.id);
    note(target.id);
    try {
      const res = await fetch(API.ADMIN_BACKUP_TARGET(target.id), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      if (!res.ok) {
        note(target.id, {
          tone: "error",
          text: await readError(res, "Could not change this target."),
        });
        return;
      }
      await load();
    } catch {
      note(target.id, { tone: "error", text: "Could not change this target." });
    } finally {
      setBusyId(null);
    }
  };

  const testSaved = async (target: BackupTarget) => {
    setBusyId(target.id);
    note(target.id);
    try {
      const res = await fetch(API.ADMIN_BACKUP_TARGET_TEST, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: target.id }),
      });
      if (!res.ok) {
        note(target.id, {
          tone: "error",
          text: await readError(res, "The test could not run."),
        });
        return;
      }
      const result = (await res.json()) as BackupTargetTestResult;
      if (result.ok) {
        note(target.id, {
          tone: "success",
          text: "Connected. A small probe file was written, read back and deleted.",
        });
      } else {
        note(target.id, {
          tone: "error",
          text: result.error ?? "The test failed.",
        });
      }
    } catch {
      note(target.id, { tone: "error", text: "The test could not run." });
    } finally {
      setBusyId(null);
    }
  };

  const remove = (target: BackupTarget) =>
    confirm({
      title: `Delete ${target.name}?`,
      description:
        "Remote files stay where they are. This only removes the target here, so backups stop going to it.",
      confirmLabel: "Delete target",
      danger: true,
      onConfirm: async () => {
        const res = await fetch(API.ADMIN_BACKUP_TARGET(target.id), {
          method: "DELETE",
        });
        if (!res.ok) {
          throw new Error(await readError(res, "Could not delete the target."));
        }
        if (open === target.id) setOpen(null);
        await load();
      },
    });

  const finishSync = useCallback(
    (report: SyncReport) => {
      setSyncJob(null);
      setSyncReport(report);
      void load();
    },
    [load],
  );

  // The sync runs as a backup job on the server, so its outcome is read from
  // the same job the Backup panel above polls.
  const pollSync = useCallback(async () => {
    try {
      const res = await fetch(`${API.ADMIN}/backup`);
      if (!res.ok) return;
      const { job } = (await res.json()) as { job: SyncJob | null };
      if (job && job.id === syncJob && job.status === "running") return;
      // Another backup took the slot before the next poll: this sync is over,
      // and its outcome is on each target's row.
      finishSync(
        job && job.id === syncJob
          ? reportFromJob(job)
          : {
              ok: true,
              lines: ["The sync finished. Each target's row shows the result."],
            },
      );
    } catch {
      // Keep polling: a missed answer is not the end of the job.
    }
  }, [syncJob, finishSync]);

  useVisibleInterval(pollSync, syncJob ? 1500 : null, {
    hiddenDelayMs: 10_000,
  });

  const syncNow = async () => {
    setStarting(true);
    setSyncError(null);
    setSyncReport(null);
    try {
      const res = await fetch(API.ADMIN_BACKUP_TARGET_SYNC, { method: "POST" });
      if (!res.ok) {
        setSyncError(await readError(res, "Could not start the sync."));
        return;
      }
      const body = (await res.json().catch(() => null)) as {
        jobId?: unknown;
        results?: SyncResult[];
      } | null;
      if (typeof body?.jobId === "string") setSyncJob(body.jobId);
      else finishSync(reportFromResults(body?.results ?? []));
    } catch {
      setSyncError("Could not start the sync.");
    } finally {
      setStarting(false);
    }
  };

  const header = (
    actions?: React.ReactNode,
    count?: number,
  ): React.ReactNode => (
    <AdminPanelHeader
      icon={CloudUpload}
      tone="neutral"
      title="Off-site copies"
      subtitle="Each backup is also uploaded to every enabled target below."
      hint={
        <InfoHint label="About off-site copies">
          Only encrypted backups leave this server. The standalone backup script
          keeps its own upload URL, which is separate from these targets.
        </InfoHint>
      }
      status={
        count ? (
          <StatusPill tone="neutral">
            <span className="tabular-nums">{count}</span>
            {plural(count, "target")}
          </StatusPill>
        ) : null
      }
      actions={actions}
    />
  );

  if (!data) {
    return (
      <Card data-skeleton-section="targets" className="overflow-hidden">
        {header()}
        <CardContent className="p-4 sm:p-5">
          {loadFailed ? (
            <InlineAlert tone="error">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span>
                  Couldn&apos;t load the off-site targets. Nothing here is known
                  to be on or off.
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1.5"
                  onClick={() => void load()}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Try again
                </Button>
              </div>
            </InlineAlert>
          ) : (
            <SkeletonRegion label="Loading off-site targets">
              <SkeletonBlock width="100%" height={56} />
            </SkeletonRegion>
          )}
        </CardContent>
      </Card>
    );
  }

  const { targets, providers, encryptionConfigured, fallbackKey, maxEnabled } =
    data;
  const enabledCount = targets.filter((t) => t.enabled).length;

  return (
    <>
      <Card data-skeleton-section="targets" className="overflow-hidden">
        {header(
          <>
            <Button
              variant="outline"
              size="sm"
              className="h-9 px-3 gap-2 border-border/40"
              disabled={syncing || !encryptionConfigured || enabledCount === 0}
              onClick={() => void syncNow()}
            >
              {syncing ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
              )}
              Sync now
            </Button>
            {isSuperAdmin && (
              <Button
                size="sm"
                className="h-9 px-3 gap-2"
                onClick={() => setDialog({ target: null })}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add target
              </Button>
            )}
          </>,
          targets.length,
        )}
        <CardContent className="p-0">
          {(!encryptionConfigured ||
            fallbackKey ||
            syncError ||
            syncReport) && (
            <div className="space-y-3 border-b border-border/50 p-4 sm:px-5">
              {!encryptionConfigured && (
                <InlineAlert tone="warning" live="off">
                  Only encrypted backups are sent, and this server has no backup
                  key it can use, so the switches stay off. Set
                  BACKUP_ENCRYPTION_KEY to 64 hex characters, or leave it empty
                  to use API_KEY_ENCRYPTION_KEY.
                </InlineAlert>
              )}
              {fallbackKey && (
                <InlineAlert tone="warning" live="off">
                  Backups are encrypted with API_KEY_ENCRYPTION_KEY, which also
                  locks the saved target passwords. Set a separate
                  BACKUP_ENCRYPTION_KEY so one leaked key cannot open both.
                </InlineAlert>
              )}
              {syncError && <InlineAlert tone="error">{syncError}</InlineAlert>}
              {syncReport && (
                <InlineAlert
                  tone={syncReport.ok ? "success" : "error"}
                  title="Sync finished"
                >
                  <ul className="space-y-0.5">
                    {syncReport.lines.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </InlineAlert>
              )}
            </div>
          )}

          {targets.length === 0 ? (
            <div className="px-5 py-8 text-center text-sm text-muted-foreground">
              No off-site targets yet.{" "}
              {isSuperAdmin
                ? "Add one to keep a copy of every backup away from this server."
                : "A super admin can add one."}
            </div>
          ) : (
            <ul className="divide-y divide-border/40">
              {targets.map((t) => {
                const rowNote = rowNotes[t.id];
                const busy = busyId === t.id;
                return (
                  <li key={t.id}>
                    <div className="space-y-3 px-4 py-4 sm:px-5">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-medium text-foreground wrap-break-word">
                              {t.name}
                            </p>
                            <StatusPill tone="neutral">
                              {providerLabel(providers, t)}
                            </StatusPill>
                            {!isSuperAdmin && (
                              <StatusPill tone={t.enabled ? "ok" : "neutral"}>
                                {t.enabled ? "On" : "Off"}
                              </StatusPill>
                            )}
                          </div>
                          <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                            {t.lastUploadAt
                              ? `Last upload ${formatRelativeTime(t.lastUploadAt)}, ${formatDateTime(t.lastUploadAt)}`
                              : "Nothing uploaded yet"}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                          {isSuperAdmin && (
                            <Switch
                              checked={t.enabled}
                              disabled={
                                busy || (!t.enabled && !encryptionConfigured)
                              }
                              aria-label={`Send backups to ${t.name}`}
                              onCheckedChange={(next) =>
                                void setEnabled(t, next)
                              }
                            />
                          )}
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8 gap-1.5"
                            disabled={busy}
                            onClick={() => void testSaved(t)}
                          >
                            <PlugZap
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            Test
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8"
                            aria-expanded={open === t.id}
                            onClick={() => setOpen(open === t.id ? null : t.id)}
                          >
                            {open === t.id ? "Hide backups" : "Backups"}
                          </Button>
                          {isSuperAdmin && (
                            <>
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-8"
                                onClick={() => setDialog({ target: t })}
                              >
                                Edit
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-8 text-destructive"
                                onClick={() => remove(t)}
                              >
                                Delete
                              </Button>
                            </>
                          )}
                        </div>
                      </div>

                      {t.lastError && (
                        <InlineAlert tone="error">
                          <p className="wrap-break-word">{t.lastError}</p>
                          {t.lastErrorAt && (
                            <p className="mt-0.5 text-xs tabular-nums">
                              {formatDateTime(t.lastErrorAt)}
                            </p>
                          )}
                        </InlineAlert>
                      )}
                      {t.secretUnreadable && (
                        <InlineAlert tone="warning" live="off">
                          The saved secret cannot be opened with this
                          server&apos;s key, so this target is skipped. Edit it
                          and enter the secret again.
                        </InlineAlert>
                      )}
                      {t.allowPrivateNetwork && (
                        <InlineAlert tone="warning" live="off">
                          Private network allowed. This server connects to
                          addresses on its own network for this target.
                        </InlineAlert>
                      )}
                      {rowNote && (
                        <InlineAlert tone={rowNote.tone}>
                          {rowNote.text}
                        </InlineAlert>
                      )}
                    </div>
                    {open === t.id && (
                      <BackupRemoteList target={t} canDownload={isSuperAdmin} />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {targets.length > 0 && (
            <p className="border-t border-border/40 bg-muted/20 px-5 py-3 text-xs text-muted-foreground">
              Up to <span className="tabular-nums">{maxEnabled}</span> targets
              can be on at once. Deleting a target leaves its remote files where
              they are.
            </p>
          )}
        </CardContent>
      </Card>

      {dialog && (
        <BackupTargetDialog
          providers={providers}
          target={dialog.target}
          onClose={() => setDialog(null)}
          onSaved={() => void load()}
        />
      )}
      {confirmDialog}
    </>
  );
}
