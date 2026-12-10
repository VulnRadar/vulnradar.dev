"use client";

import { useEffect, useState } from "react";
import { API } from "@/lib/config/client-constants";

export type FeedbackVerdict = "confirmed" | "false_positive" | "not_applicable";

/** The stored scan_finding_feedback row for one finding, as GET /scan/feedback returns it. */
export interface SavedVerdictRow {
  verdict: FeedbackVerdict;
  notes: string | null;
  source?: string | null;
}

export interface SavedVerdict {
  row: SavedVerdictRow | null;
  loaded: boolean;
  /** The read failed. Kept apart from "nothing saved": a swallowed failure
   *  drew a finding the person had marked as never marked. */
  loadFailed: boolean;
  /** What a write just saved, so every reader of this finding shows it without a refetch. */
  setRow: (row: SavedVerdictRow | null) => void;
}

/**
 * The caller's saved verdict on one finding, read once. "Mark this result"
 * and the AI second opinion both show it, and each used to hold its own copy,
 * so a Disagree or a mark in one never reached the other until a reload.
 * IssueDetail calls this and hands the result to both.
 */
export function useSavedVerdict(
  findingId: string,
  findingUrl: string | undefined,
): SavedVerdict {
  const [row, setRow] = useState<SavedVerdictRow | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    if (!findingUrl) return;
    let cancelled = false;
    // oxlint-disable-next-line react/set-state-in-effect -- resets stale feedback state before the fresh fetch-on-mount below; the actual verdict setState calls happen only after the request resolves
    setLoaded(false);
    setRow(null);
    setLoadFailed(false);
    fetch(
      `${API.SCAN_FEEDBACK}?url=${encodeURIComponent(findingUrl)}&findingId=${encodeURIComponent(findingId)}`,
    )
      .then((res) => {
        if (!res.ok) throw new Error("feedback read failed");
        return res.json();
      })
      .then((data: { feedback?: SavedVerdictRow[] } | null) => {
        if (!cancelled && data?.feedback?.length) setRow(data.feedback[0]);
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [findingId, findingUrl]);

  return { row, loaded, loadFailed, setRow };
}
