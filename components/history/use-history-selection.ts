"use client";

import { useCallback, useMemo, useState, type Dispatch } from "react";
import { useTranslations } from "next-intl";
import { useToast } from "@/components/ui/use-toast";
import { API } from "@/lib/config/client-constants";
import { downloadBlob } from "@/lib/ui/download";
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
  const th = useTranslations("history");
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
    downloadBlob(
      new Blob([scansToCsv(selected)], { type: "text/csv;charset=utf-8" }),
      "vulnradar-history.csv",
    );
    toast({
      variant: "success",
      title: th("exportedTitle", { count: selected.length }),
      description: th("exportedBody"),
    });
  }, [selected, toast, th]);

  const deleteSelected = useCallback(async () => {
    setBusy(true);
    const gone = new Set<string>();
    try {
      // Pages first: deleting a whole-site scan takes its pages with it, and
      // the ones still to come would then count as failures.
      const pagesFirst = [...selected].sort(
        (a, b) => Number(b.crawlPage ?? false) - Number(a.crawlPage ?? false),
      );
      for (const scan of pagesFirst) {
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
      throw new Error(th("deleteNone"));
    }
    setScans((prev) => prev.filter((s) => !gone.has(s.id)));
    setTotalScans((n) => Math.max(0, n - gone.size));
    setMatchedScans((n) => Math.max(0, n - gone.size));
    setIds((prev) => new Set([...prev].filter((id) => !gone.has(id))));
    // Pages nobody ticked may have gone with their scan.
    if (scans.some((s) => s.crawlPage && !gone.has(s.id))) void fetchHistory();
    if (gone.size === selected.length) {
      toast({
        variant: "success",
        title: th("deletedTitle", { count: gone.size }),
        description: th("deletedBody"),
      });
    } else {
      toast({
        variant: "warning",
        title: th("deletedSomeTitle", {
          done: gone.size,
          total: selected.length,
        }),
        description: th("deletedSomeBody"),
      });
    }
  }, [
    scans,
    selected,
    setScans,
    setTotalScans,
    setMatchedScans,
    fetchHistory,
    toast,
    th,
  ]);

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
          refused =
            res.status === 429 ? th("rescanLimit") : th("rescanRefused");
          // The limit applies to the next one too, so stop spending attempts.
          if (res.status === 429) break;
        } catch {
          refused = th("rescanOffline");
          break;
        }
      }
    } finally {
      setBusy(false);
    }
    if (started === 0) {
      throw new Error(refused ?? th("rescanNone"));
    }
    await fetchHistory();
    toast({
      variant: started === selected.length ? "success" : "warning",
      title:
        started === selected.length
          ? th("rescanBatchTitle", { count: started })
          : th("rescanBatchSomeTitle", {
              done: started,
              total: selected.length,
            }),
      description:
        started === selected.length
          ? th("rescanBatchBody")
          : (refused ?? undefined),
    });
  }, [selected, fetchHistory, toast, th]);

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
        title: th("taggedTitle", { done, total: selected.length }),
        description: failed ?? undefined,
      });
      return null;
    },
    [selected, addTag, toast, th],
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
