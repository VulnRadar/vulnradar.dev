"use client";

import { useTranslations } from "next-intl";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/shared/use-confirm";
import { useFormatters } from "@/lib/i18n/hooks";
import type { RepoScanSummary } from "./types";

/**
 * Scans of repositories that are no longer on the list, or of all of them once
 * GitHub is disconnected. Nothing else on the page can reach those scans.
 */
export function RemovedRepoScans({
  summaries,
  onDelete,
}: {
  summaries: RepoScanSummary[];
  /** Throws with the message to show. */
  onDelete: (repos: string[]) => Promise<void>;
}) {
  const t = useTranslations("repos");
  const fmt = useFormatters();
  const { confirm, confirmDialog } = useConfirm();
  if (summaries.length === 0) return null;

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <header className="border-b border-border px-4 py-3 sm:px-5">
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          {t("removedTitle")}
        </h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {t("removedBody")}
        </p>
      </header>
      <ul className="divide-y divide-border">
        {summaries.map(({ repo, scanCount, lastScan }) => (
          <li
            key={repo}
            className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5"
          >
            <div className="min-w-0">
              <p className="break-words text-sm font-medium text-foreground">
                {repo}
              </p>
              <p className="text-xs text-muted-foreground">
                {t("removedMeta", {
                  count: scanCount,
                  date: fmt.monthDay(lastScan.scannedAt) ?? "",
                })}
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="min-h-11 shrink-0 gap-1.5 sm:min-h-0"
              onClick={() =>
                confirm({
                  title: t("deleteScansTitle", { repo }),
                  description: t("deleteScansBody", { count: scanCount }),
                  confirmLabel: t("deleteScans"),
                  danger: true,
                  onConfirm: () => onDelete([repo]),
                })
              }
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              {t("deleteScans")}
              <span className="sr-only">{repo}</span>
            </Button>
          </li>
        ))}
      </ul>
      {confirmDialog}
    </section>
  );
}
