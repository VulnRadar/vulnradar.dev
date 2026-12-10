"use client";

import { useCallback, useMemo, useState, type Dispatch } from "react";
import { useToast } from "@/components/ui/use-toast";
import { API } from "@/lib/config/client-constants";
import { pluralize } from "@/lib/ui/plural";
import { scansToCsv } from "./history-export";
import type { ScanRecord, TagMutationResult } from "./history-types";

type SetCount = Dispatch<React.SetStateAction<number>>;

/**
 * Select mode on the history list: which rows are ticked and what the bar's
 * four actions do to them. Each action goes through the routes the single-row
 * actions already use, one row at a time, so the server's ownership checks and
 * the scan limit apply to every row exactly as they do to one.
 *
 * Delete and rescan are meant to be confirmed by the caller before they run:
 * they throw only when nothing at all happened, so a confirm dialog stays open
 * with the reason, and report a partial result in a warning toast.
 */
export function useHistorySelection({
  scans,
  setScans,
  setTotalScans,
  setMatchedScans,
  fetchHistory,
  addTag,
}: {
  /** The rows on screen: only these can be selected, so no action reaches a row
   *  the person cannot see. */
  scans: ScanRecord[];
  setScans: Dispatch<React.SetStateAction<ScanRecord[]>>;
  setTotalScans: SetCount;
  setMatchedScans: SetCount;
  fetchHistory: () => Promise<unknown>;
  addTag: (scanId: string | number, tag: string) => TagMutationResult;
}) {
  const { toast } = useToast();
  const [selecting, setSelecting] = useState(false);
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);

  // Ids that left the screen (a delete, a filter, another page) stop counting.
  const selected = useMemo(
    () => scans.filter((s) => ids.has(s.id)),
    [scans, ids],
  );

  const toggleMode = useCallback(() => {
    setSelecting((on) => !on);
    setIds(new Set());
  }, []);
  const cancel = useCallback(() => {
    setSelecting(false);
    setIds(new Set());
  }, []);
  const setOne = useCallback((scan: ScanRecord, on: boolean) => {
    setIds((prev) => {
      const next = new Set(prev);
      if (on) next.add(scan.id);
      else next.delete(scan.id);
      return next;
    });
  }, []);
  const selectAll = useCallback(
    (rows: ScanRecord[]) => setIds(new Set(rows.map((s) => s.id))),
    [],
  );
  const clear = useCallback(() => setIds(new Set()), []);

  const exportSelected = useCallback(() => {
    const blob = new Blob([scansToCsv(selected)], {
      type: "text/csv;charset=utf-8",
    });
    const href = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = href;
    link.download = "vulnradar-history.csv";
    link.click();
    URL.revokeObjectURL(href);
    toast({
      variant: "success",
      title: `Exported ${pluralize(selected.length, "scan")}`,
      description: "A CSV of the rows you ticked, with their severity counts.",
    });
  }, [selected, toast]);

  const deleteSelected = useCallback(async () => {
    setBusy(true);
    const gone = new Set<string>();
    try {
      for (const scan of selected) {
        try {
          const res = await fetch(API.HISTORY_DELETE(scan.id), {
            method: "DELETE",
          });
          if (res.ok) gone.add(scan.id);
        } catch {
          /* counted as not deleted below */
        }
      }
    } finally {
      setBusy(false);
    }
    if (gone.size === 0) {
      throw new Error(
        "Nothing was deleted. Check your connection and try again.",
      );
    }
    setScans((prev) => prev.filter((s) => !gone.has(s.id)));
    setTotalScans((n) => Math.max(0, n - gone.size));
    setMatchedScans((n) => Math.max(0, n - gone.size));
    setIds((prev) => new Set([...prev].filter((id) => !gone.has(id))));
    if (gone.size === selected.length) {
      toast({
        variant: "success",
        title: `Deleted ${pluralize(gone.size, "scan")}`,
        description: "Their findings and notes went with them.",
      });
    } else {
      toast({
        variant: "warning",
        title: `Deleted ${gone.size} of ${selected.length} scans`,
        description: "The rest are still in your history. Try those again.",
      });
    }
  }, [selected, setScans, setTotalScans, setMatchedScans, toast]);

  const rescanSelected = useCallback(async () => {
    setBusy(true);
    let started = 0;
    let refused: string | null = null;
    try {
      for (const scan of selected) {
        try {
          const res = await fetch(API.SCAN, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ url: scan.url }),
          });
          if (res.ok) {
            started += 1;
            continue;
          }
          const data = await res.json().catch(() => ({}));
          refused =
            data.error ||
            (res.status === 429
              ? "You have hit your scan limit for today."
              : "The scanner refused the request.");
          // The limit applies to the next one too, so stop spending attempts.
          if (res.status === 429) break;
        } catch {
          refused = "Couldn't reach the scanner. Check your connection.";
          break;
        }
      }
    } finally {
      setBusy(false);
    }
    if (started === 0) {
      throw new Error(refused ?? "No rescan was started.");
    }
    await fetchHistory();
    toast({
      variant: started === selected.length ? "success" : "warning",
      title:
        started === selected.length
          ? `Started ${pluralize(started, "rescan")}`
          : `Started ${started} of ${selected.length} rescans`,
      description:
        started === selected.length
          ? "They show at the top of the list and fill in when they finish."
          : (refused ?? undefined),
    });
  }, [selected, fetchHistory, toast]);

  /** Resolves to the reason it failed, or null, which is what EditDialog takes. */
  const tagSelected = useCallback(
    async (tag: string): Promise<string | null> => {
      setBusy(true);
      let failed: string | null = null;
      let done = 0;
      try {
        for (const scan of selected) {
          const error = await addTag(scan.id, tag);
          if (error) failed ??= error;
          else done += 1;
        }
      } finally {
        setBusy(false);
      }
      if (failed && done === 0) return failed;
      toast({
        variant: failed ? "warning" : "success",
        title: `Tagged ${done} of ${selected.length} scans`,
        description: failed ?? undefined,
      });
      return null;
    },
    [selected, addTag, toast],
  );

  return {
    selecting,
    selectedIds: selecting ? ids : null,
    selected,
    busy,
    toggleMode,
    cancel,
    setOne,
    selectAll,
    clear,
    exportSelected,
    deleteSelected,
    rescanSelected,
    tagSelected,
  };
}
