"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy, Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/shared/inline-alert";
import { useConfirm } from "@/components/shared/use-confirm";
import {
  CopiedAnnouncement,
  useCopyFeedback,
} from "@/components/shared/copy-feedback";
import { API } from "@/lib/config/client-constants";
import { formatDateTime } from "@/lib/ui/format-date";
import { formatBytes } from "@/components/admin/utils";
import {
  parseRemoteBackups,
  restoreCommand,
  type BackupTarget,
  type RemoteBackup,
} from "./backup-target-types";

async function readError(res: Response, fallback: string): Promise<string> {
  const data = (await res.json().catch(() => null)) as {
    error?: unknown;
  } | null;
  return typeof data?.error === "string" && data.error ? data.error : fallback;
}

/**
 * The backups one target holds. Download streams the encrypted file through
 * this server to the browser (super admins only); "Fetch to this server" puts
 * a copy in the backup directory and then names the command that restores it.
 * Nothing here restores a database: that stays a terminal step with its own
 * prompts.
 */
export function BackupRemoteList({
  target,
  canDownload,
}: {
  target: BackupTarget;
  canDownload: boolean;
}) {
  const [objects, setObjects] = useState<RemoteBackup[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fetched, setFetched] = useState<string | null>(null);
  const { confirm, confirmDialog } = useConfirm();
  const { copied, copy } = useCopyFeedback();

  const load = useCallback(async () => {
    try {
      const res = await fetch(API.ADMIN_BACKUP_TARGET_OBJECTS(target.id));
      if (!res.ok) {
        setError(await readError(res, "Could not list this target."));
        return;
      }
      setObjects(parseRemoteBackups(await res.json()));
      setError(null);
    } catch {
      setError("Could not list this target.");
    }
  }, [target.id]);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-mount: setState only fires after the request resolves
    void load();
  }, [load]);

  const fetchToServer = (backup: RemoteBackup) =>
    confirm({
      title: "Fetch this backup to this server?",
      description: `${backup.name} is copied from ${target.name} into the backup directory on this server. The database is not touched, and nothing is restored until you run the command yourself.`,
      confirmLabel: "Fetch backup",
      onConfirm: async () => {
        const res = await fetch(API.ADMIN_BACKUP_TARGET_FETCH(target.id), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ key: backup.key }),
        });
        if (!res.ok) throw new Error(await readError(res, "Fetch failed."));
        // The server knows where its backup directory is, so its command
        // wins; the bare file name is the fallback when it does not say.
        const data = (await res.json().catch(() => null)) as {
          restoreCommand?: unknown;
        } | null;
        setFetched(
          typeof data?.restoreCommand === "string" && data.restoreCommand
            ? data.restoreCommand
            : restoreCommand(backup.name),
        );
      },
    });

  return (
    <div className="border-t border-border/50 bg-muted/20">
      {error && (
        <div className="p-4">
          <InlineAlert tone="error">{error}</InlineAlert>
        </div>
      )}
      {!error && objects === null && (
        <p className="flex items-center gap-2 px-4 py-3 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          Reading the backups stored on this target
        </p>
      )}
      {objects?.length === 0 && (
        <p className="px-4 py-3 text-xs text-muted-foreground">
          Nothing stored on this target yet.
        </p>
      )}
      {objects && objects.length > 0 && (
        <ul className="divide-y divide-border/40">
          {objects.map((o) => (
            <li
              key={o.name}
              className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
            >
              <div className="min-w-0">
                <p
                  title={o.name}
                  className="truncate font-mono text-xs text-foreground"
                >
                  {o.name}
                </p>
                <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
                  {formatBytes(o.sizeBytes)}
                  {o.modifiedAt ? ` on ${formatDateTime(o.modifiedAt)}` : ""}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {canDownload && (
                  <Button
                    asChild
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1.5"
                  >
                    <a
                      href={`${API.ADMIN_BACKUP_TARGET_DOWNLOAD(target.id)}?key=${encodeURIComponent(o.key)}`}
                      download
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      Download
                    </a>
                  </Button>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8"
                  onClick={() => fetchToServer(o)}
                >
                  Fetch to this server
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {fetched && (
        <div className="border-t border-border/40 p-4">
          <InlineAlert tone="success" title="Backup copied to this server">
            <p>
              To restore it, run this in the app directory. It asks before it
              replaces anything.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <code className="wrap-anywhere rounded-md border border-border bg-background px-2 py-1 font-mono text-xs text-foreground">
                {fetched}
              </code>
              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1.5"
                onClick={() => void copy(fetched)}
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {copied ? "Copied" : "Copy"}
              </Button>
              <CopiedAnnouncement copied={copied} noun="restore command" />
            </div>
          </InlineAlert>
        </div>
      )}
      {confirmDialog}
    </div>
  );
}
