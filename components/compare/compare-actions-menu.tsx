"use client";

import { useState } from "react";
import {
  Check,
  FileJson,
  FileSpreadsheet,
  Link2,
  MoreHorizontal,
} from "lucide-react";
import { useTranslations } from "next-intl";
import {
  ActionMenu,
  type ActionMenuEntry,
} from "@/components/shared/action-menu";
import { Button } from "@/components/ui/button";
import { APP_SLUG } from "@/lib/config/client-constants";
import { copyToClipboard } from "@/lib/ui/clipboard";
import { toast } from "@/components/ui/use-toast";
import { downloadBlob, escapeCsv } from "@/lib/ui/download";
import { displayUrl, type DiffResult } from "./compare-types";
import { todayStamp } from "@/lib/ui/clock";

/**
 * What a finished comparison can be taken away as. One set of handlers for the
 * header menu and the rail's Actions list, so the two cannot drift.
 */
export function useCompareActions(result: DiffResult | null) {
  const t = useTranslations("compare");
  const [copied, setCopied] = useState(false);

  const hostname = result
    ? displayUrl(result.scanA.url).replace(/[./]/g, "-")
    : "";

  function exportJson() {
    if (!result) return;
    const data = {
      base: {
        url: result.scanA.url,
        scannedAt: result.scanA.scanned_at,
        findingsCount: result.scanA.findings_count,
      },
      against: {
        url: result.scanB.url,
        scannedAt: result.scanB.scanned_at,
        findingsCount: result.scanB.findings_count,
      },
      diff: result.diff,
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: "application/json",
    });
    downloadBlob(blob, `${APP_SLUG}-compare-${hostname}-${todayStamp()}.json`);
  }

  function exportCsv() {
    if (!result) return;
    const headers = ["Status", "Title", "Severity"];
    const rows = [
      ...result.diff.added.map((f) => ["Added", f.title, f.severity]),
      ...result.diff.removed.map((f) => ["Removed", f.title, f.severity]),
      ...result.diff.changed.map((f) => [
        `Severity changed (was ${f.previousSeverity})`,
        f.title,
        f.severity,
      ]),
      ...result.diff.unchanged.map((f) => ["Unchanged", f.title, f.severity]),
    ].map((row) => row.map(escapeCsv));
    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    downloadBlob(blob, `${APP_SLUG}-compare-${hostname}-${todayStamp()}.csv`);
  }

  // The menu closes on select, so the item's own "Link copied" label was
  // never seen, and never announced: a toast is the confirmation.
  async function copyLink() {
    if (await copyToClipboard(window.location.href)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      toast({
        variant: "success",
        title: t("toastLinkCopied"),
        description: t("toastLinkCopiedBody"),
      });
    } else {
      toast({
        variant: "error",
        title: t("toastCopyFailed"),
        description: t("toastCopyFailedBody"),
      });
    }
  }

  return { copied, exportJson, exportCsv, copyLink };
}

export type CompareActions = ReturnType<typeof useCompareActions>;

/** Export and link, the header menu of a completed comparison. */
export function CompareActionsMenu({ actions }: { actions: CompareActions }) {
  const t = useTranslations("compare");
  const items: ActionMenuEntry[] = [
    {
      key: "json",
      label: t("actionExportJson"),
      icon: FileJson,
      onSelect: actions.exportJson,
    },
    {
      key: "csv",
      label: t("actionExportCsv"),
      icon: FileSpreadsheet,
      onSelect: actions.exportCsv,
    },
    { separator: true },
    {
      key: "copy-link",
      label: actions.copied ? t("menuLinkCopied") : t("actionCopyLink"),
      icon: actions.copied ? Check : Link2,
      onSelect: actions.copyLink,
    },
  ];

  return (
    <ActionMenu
      label={t("menuLabel")}
      items={items}
      trigger={
        <Button variant="outline" size="sm" className="h-8 gap-1.5">
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          {t("menuTrigger")}
        </Button>
      }
    />
  );
}
