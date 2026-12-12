"use client";

import { Download, RefreshCw, Tag, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/ui/utils";

/**
 * The bar over the list while select mode is on. A neutral panel edge: the
 * owner did not like the blue bar it had in the mockups (ledger 6k4), so
 * nothing here takes the brand colour. It is the top of the panel it acts on,
 * sticky so the actions stay reachable down a long page.
 *
 * Every action works on the rows ticked, and the page decides what each one
 * asks before it does anything: delete and rescan confirm, tagging opens a
 * dialog, export only reads.
 */
export function HistorySelectBar({
  count,
  pageCount,
  busy,
  onSelectAll,
  onClearSelection,
  onRescan,
  onAddTag,
  onExport,
  onDelete,
  onCancel,
}: {
  count: number;
  /** Rows on the page being shown, which "select all" ticks. */
  pageCount: number;
  busy: boolean;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onRescan: () => void;
  onAddTag: () => void;
  onExport: () => void;
  onDelete: () => void;
  onCancel: () => void;
}) {
  const th = useTranslations("history");
  const none = count === 0;
  const all = count > 0 && count >= pageCount;
  return (
    <div
      data-testid="history-select-bar"
      className={cn(
        "sticky top-0 z-20 flex flex-wrap items-center gap-2 border-b border-border bg-card px-3 py-2.5 sm:px-4",
      )}
    >
      <label className="mr-auto flex min-h-9 items-center gap-2.5 text-sm font-semibold text-foreground">
        <Checkbox
          checked={all ? true : none ? false : "indeterminate"}
          onCheckedChange={() => (all ? onClearSelection() : onSelectAll())}
          aria-label={all ? th("barClearSelection") : th("barSelectAll")}
        />
        <span aria-live="polite">{th("barSelected", { count })}</span>
      </label>
      <Button
        variant="outline"
        size="sm"
        disabled={none || busy}
        onClick={onRescan}
      >
        <RefreshCw aria-hidden className="h-4 w-4" />
        {th("rescan")}
      </Button>
      <Button
        variant="outline"
        size="sm"
        disabled={none || busy}
        onClick={onAddTag}
      >
        <Tag aria-hidden className="h-4 w-4" />
        {th("addTag")}
      </Button>
      <Button variant="outline" size="sm" disabled={none} onClick={onExport}>
        <Download aria-hidden className="h-4 w-4" />
        {th("export")}
      </Button>
      <Button
        variant="outline"
        size="sm"
        disabled={none || busy}
        onClick={onDelete}
        className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
      >
        <Trash2 aria-hidden className="h-4 w-4" />
        {th("delete")}
      </Button>
      <Button variant="ghost" size="sm" onClick={onCancel}>
        {th("cancel")}
      </Button>
    </div>
  );
}
