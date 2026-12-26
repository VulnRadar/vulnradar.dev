"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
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

import { InlineAlert } from "@/components/shared/inline-alert";
import { InfoHint } from "@/components/shared/info-hint";
import { useConfirm } from "@/components/shared/use-confirm";
import { useAuth } from "@/components/providers/auth-provider";
import { API } from "@/lib/config/client-constants";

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
import { useLogTime } from "./use-log-time";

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

function reportFromResults(
  t: ReturnType<typeof useTranslations>,
  results: SyncResult[],
): SyncReport {
  return {
    ok: results.every((r) => r.ok),
    lines:
      results.length === 0
        ? [t("targets.noneEnabled")]
        : results.map(({ name, ok, error }) => {
            if (ok) return t("targets.lineUploaded", { name });
            return error
              ? t("targets.lineError", { name, error })
              : t("targets.lineFailed", { name });
          }),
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
  const t = useTranslations("adminSystem.backup");
  const c = useTranslations("adminShell.common");
  const time = useLogTime();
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
          text: await readError(res, t("targets.changeFailed")),
        });
        return;
      }
      await load();
    } catch {
      note(target.id, { tone: "error", text: t("targets.changeFailed") });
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
          text: await readError(res, t("testCouldNotRun")),
        });
        return;
      }
      const result = (await res.json()) as BackupTargetTestResult;
      if (result.ok) {
        note(target.id, {
          tone: "success",
          text: t("connected"),
        });
      } else {
        note(target.id, {
          tone: "error",
          text: result.error ?? t("targets.testFailed"),
        });
      }
    } catch {
      note(target.id, { tone: "error", text: t("testCouldNotRun") });
    } finally {
      setBusyId(null);
    }
  };

  const remove = (target: BackupTarget) =>
    confirm({
      title: t("targets.deleteTitle", { name: target.name }),
      description: t("targets.deleteDescription"),
      confirmLabel: t("targets.deleteConfirm"),
      danger: true,
      onConfirm: async () => {
        const res = await fetch(API.ADMIN_BACKUP_TARGET(target.id), {
          method: "DELETE",
        });
        if (!res.ok) {
          throw new Error(await readError(res, t("targets.deleteFailed")));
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
          : { ok: true, lines: [t("targets.syncFinishedSeeRows")] },
      );
    } catch {
      // Keep polling: a missed answer is not the end of the job.
    }
  }, [syncJob, finishSync, t]);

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
        setSyncError(await readError(res, t("targets.syncStartFailed")));
        return;
      }
      const body = (await res.json().catch(() => null)) as {
        jobId?: unknown;
        results?: SyncResult[];
      } | null;
      if (typeof body?.jobId === "string") setSyncJob(body.jobId);
      else finishSync(reportFromResults(t, body?.results ?? []));
    } catch {
      setSyncError(t("targets.syncStartFailed"));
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
      title={t("targets.title")}
      subtitle={t("targets.subtitle")}
      hint={
        <InfoHint label={t("targets.aboutLabel")}>
          {t("targets.about")}
        </InfoHint>
      }
      status={
        count ? (
          <StatusPill tone="neutral">
            {t.rich("targets.countPill", {
              count,
              num: (chunks) => <span className="tabular-nums">{chunks}</span>,
            })}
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
                <span>{t("targets.loadFailed")}</span>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1.5"
                  onClick={() => void load()}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("tryAgain")}
                </Button>
              </div>
            </InlineAlert>
          ) : (
            <SkeletonRegion label={t("targets.loading")}>
              <SkeletonBlock width="100%" height={56} />
            </SkeletonRegion>
          )}
        </CardContent>
      </Card>
    );
  }

  const { targets, providers, encryptionConfigured, fallbackKey, maxEnabled } =
    data;
  const enabledCount = targets.filter((row) => row.enabled).length;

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
              {t("targets.syncNow")}
            </Button>
            {isSuperAdmin && (
              <Button
                size="sm"
                className="h-9 px-3 gap-2"
                onClick={() => setDialog({ target: null })}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                {t("addTarget")}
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
                  {t("targets.noKey")}
                </InlineAlert>
              )}
              {fallbackKey && (
                <InlineAlert tone="warning" live="off">
                  {t("targets.fallbackKey")}
                </InlineAlert>
              )}
              {syncError && <InlineAlert tone="error">{syncError}</InlineAlert>}
              {syncReport && (
                <InlineAlert
                  tone={syncReport.ok ? "success" : "error"}
                  title={t("targets.syncFinished")}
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
              {isSuperAdmin
                ? t("targets.emptySuperAdmin")
                : t("targets.emptyOther")}
            </div>
          ) : (
            <ul className="divide-y divide-border/40">
              {targets.map((row) => {
                const rowNote = rowNotes[row.id];
                const busy = busyId === row.id;
                return (
                  <li key={row.id}>
                    <div className="space-y-3 px-4 py-4 sm:px-5">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-medium text-foreground wrap-break-word">
                              {row.name}
                            </p>
                            <StatusPill tone="neutral">
                              {providerLabel(providers, row)}
                            </StatusPill>
                            {!isSuperAdmin && (
                              <StatusPill tone={row.enabled ? "ok" : "neutral"}>
                                {row.enabled
                                  ? t("targets.on")
                                  : t("targets.off")}
                              </StatusPill>
                            )}
                          </div>
                          <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                            {row.lastUploadAt
                              ? t("targets.lastUpload", {
                                  ago: time.ago(row.lastUploadAt),
                                  date: time.at(row.lastUploadAt),
                                })
                              : t("targets.nothingUploaded")}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                          {isSuperAdmin && (
                            <Switch
                              checked={row.enabled}
                              disabled={
                                busy || (!row.enabled && !encryptionConfigured)
                              }
                              aria-label={t("targets.sendLabel", {
                                name: row.name,
                              })}
                              onCheckedChange={(next) =>
                                void setEnabled(row, next)
                              }
                            />
                          )}
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8 gap-1.5"
                            disabled={busy}
                            onClick={() => void testSaved(row)}
                          >
                            <PlugZap
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            {t("targets.test")}
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8"
                            aria-expanded={open === row.id}
                            onClick={() =>
                              setOpen(open === row.id ? null : row.id)
                            }
                          >
                            {open === row.id
                              ? t("targets.hideBackups")
                              : t("targets.backups")}
                          </Button>
                          {isSuperAdmin && (
                            <>
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-8"
                                onClick={() => setDialog({ target: row })}
                              >
                                {c("edit")}
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-8 text-destructive"
                                onClick={() => remove(row)}
                              >
                                {c("delete")}
                              </Button>
                            </>
                          )}
                        </div>
                      </div>

                      {row.lastError && (
                        <InlineAlert tone="error">
                          <p className="wrap-break-word">{row.lastError}</p>
                          {row.lastErrorAt && (
                            <p className="mt-0.5 text-xs tabular-nums">
                              {time.at(row.lastErrorAt)}
                            </p>
                          )}
                        </InlineAlert>
                      )}
                      {row.secretUnreadable && (
                        <InlineAlert tone="warning" live="off">
                          {t("targets.secretUnreadable")}
                        </InlineAlert>
                      )}
                      {row.allowPrivateNetwork && (
                        <InlineAlert tone="warning" live="off">
                          {t("targets.privateAllowed")}
                        </InlineAlert>
                      )}
                      {rowNote && (
                        <InlineAlert tone={rowNote.tone}>
                          {rowNote.text}
                        </InlineAlert>
                      )}
                    </div>
                    {open === row.id && (
                      <BackupRemoteList
                        target={row}
                        canDownload={isSuperAdmin}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {targets.length > 0 && (
            <p className="border-t border-border/40 bg-muted/20 px-5 py-3 text-xs text-muted-foreground">
              {t.rich("targets.maxNote", {
                max: maxEnabled,
                n: (chunks) => <span className="tabular-nums">{chunks}</span>,
              })}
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
