"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  V4BulkRow,
  V4Scan,
  V4ScanSummary,
} from "@/lib/api/v4/public-types";
import { isPublicScanId } from "@/lib/api/path-id";
import {
  PollAbortedError,
  PollGaveUpError,
  pollScanStatus,
} from "./poll-scan-status";

/**
 * A bulk scan followed URL by URL. The server already finishes each URL on its
 * own, in order, one at a time, so this watches the one whose turn it is and
 * moves on when it ends: one request per interval, however long the batch.
 */
export interface BulkItem {
  url: string;
  /** Null for a URL the server refused; nothing runs for it. */
  id: string | null;
  /** lost: this page could not follow it. The scan itself may well be fine. */
  state: "waiting" | "scanning" | "done" | "failed" | "refused" | "lost";
  grade?: V4Scan["siteGrade"];
  /** Part of the target was not checked, so few findings is not a clean bill. */
  partial?: boolean;
  summary?: V4ScanSummary;
  /** The worst findings, for the first result. */
  top?: Pick<V4Scan["findings"][number], "title" | "severity">[];
  /** Why it was refused or failed, as an error body the page can word. */
  error?: { code?: string; error?: string };
}

const STORAGE_KEY = "vulnradar:bulk-scan";
const TOP_FINDINGS = 3;

interface Remembered {
  items: Pick<BulkItem, "url" | "id" | "error">[];
  /** The "all done" toast went out, so coming back does not repeat it. */
  announced: boolean;
}

/** Per tab. Storage that throws only costs the pick-up: the scans still run. */
function remember(value: Remembered | null): void {
  try {
    if (value) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage unavailable: nothing to remember it in.
  }
}

function recall(): Remembered | null {
  try {
    const value = JSON.parse(
      sessionStorage.getItem(STORAGE_KEY) ?? "null",
    ) as Partial<Remembered> | null;
    if (!Array.isArray(value?.items)) return null;
    const items = value.items.filter(
      (i) =>
        typeof i?.url === "string" && (i.id === null || isPublicScanId(i.id)),
    );
    return items.length > 0
      ? { items, announced: value.announced === true }
      : null;
  } catch {
    return null;
  }
}

const fresh = (items: Remembered["items"]): BulkItem[] =>
  items.map((i) => ({ ...i, state: i.id === null ? "refused" : "waiting" }));

export const isBulkItemOver = (item: BulkItem) =>
  item.state !== "waiting" && item.state !== "scanning";

export function useBulkProgress({
  pollIntervalMs,
  maxWaitMs,
  onAllDone,
}: {
  pollIntervalMs: number;
  /** How long one URL is followed before this page gives up on it. */
  maxWaitMs: number;
  /** Called once per batch, when its last URL has ended. */
  onAllDone: (items: BulkItem[]) => void;
}) {
  const [items, setItems] = useState<BulkItem[] | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const onAllDoneRef = useRef(onAllDone);
  useEffect(() => {
    onAllDoneRef.current = onAllDone;
  });

  const follow = useCallback(
    async (batch: Remembered) => {
      abortRef.current?.abort();
      const abort = new AbortController();
      abortRef.current = abort;
      let current = fresh(batch.items);
      setItems(current);

      const update = (index: number, change: Partial<BulkItem>) => {
        current = current.map((item, i) =>
          i === index ? { ...item, ...change } : item,
        );
        setItems(current);
      };

      for (let i = 0; i < current.length; i++) {
        const { id } = current[i];
        if (id === null) continue;
        update(i, { state: "scanning" });
        try {
          const status = await pollScanStatus(
            id,
            maxWaitMs,
            undefined,
            pollIntervalMs,
            abort.signal,
          );
          if (abort.signal.aborted) return;
          const { result } = status;
          update(
            i,
            status.status === "completed" && result
              ? {
                  state: "done",
                  grade: result.siteGrade,
                  partial:
                    status.outcome !== undefined &&
                    status.outcome !== "complete",
                  summary: result.summary,
                  // The engine stores findings worst first.
                  top: result.findings
                    .slice(0, TOP_FINDINGS)
                    .map(({ title, severity }) => ({ title, severity })),
                }
              : { state: "failed", error: { error: status.errorMessage } },
          );
        } catch (err) {
          if (err instanceof PollAbortedError || abort.signal.aborted) return;
          if (!(err instanceof PollGaveUpError)) throw err;
          update(i, { state: "lost" });
        }
      }
      if (batch.announced) return;
      remember({ ...batch, announced: true });
      onAllDoneRef.current(current);
    },
    [maxWaitMs, pollIntervalMs],
  );

  // Coming back to the page, from a result or a reload, picks the batch up
  // where it is now. Once, on mount.
  useEffect(() => {
    const remembered = recall();
    // oxlint-disable-next-line react/set-state-in-effect -- sessionStorage is not readable during SSR, so the batch can only be restored after mount
    if (remembered) void follow(remembered);
    return () => abortRef.current?.abort();
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const start = useCallback(
    (rows: V4BulkRow[]) => {
      const batch: Remembered = {
        items: rows.map((row) =>
          row.success
            ? { url: row.url, id: row.id }
            : {
                url: row.url,
                id: null,
                error: { code: row.code, error: row.error },
              },
        ),
        announced: false,
      };
      remember(batch);
      void follow(batch);
    },
    [follow],
  );

  const clear = useCallback(() => {
    abortRef.current?.abort();
    remember(null);
    setItems(null);
  }, []);

  return { items, start, clear };
}
