"use client";

import { useCallback, useEffect, useRef } from "react";
import { focusAfterRemoval } from "@/components/shared/notification-focus";

/**
 * Where focus goes after a dismissal removes the row it was on
 * (notification-focus.ts decides; this wires it to a list).
 *
 * `remember` is called from the dismiss click, which is the only moment the
 * row's position is still known. The effect runs after any change to the rows
 * and acts only once the remembered row is really gone: a dismissal still in
 * flight, or a poll that re-rendered the list first, leaves the entry waiting.
 * `rowKeys` is the rows' keys joined, so the effect re-runs exactly when the
 * list's membership changes. `active` is false while the list is not on
 * screen (a closed bell), which drops a pending entry.
 */
export function useRemovalFocus(rowKeys: string, active: boolean) {
  const panelRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const pending = useRef<{ key: string; index: number } | null>(null);

  const remember = useCallback((from: HTMLElement) => {
    const row = from.closest<HTMLElement>("[data-notif-row]");
    const panel = panelRef.current;
    if (!row || !panel) return;
    const rows = Array.from(
      panel.querySelectorAll<HTMLElement>("[data-notif-row]"),
    );
    pending.current = {
      key: row.dataset.notifRow ?? "",
      index: rows.indexOf(row),
    };
  }, []);

  /** The row is staying (the dismissal failed): nothing to move on from. */
  const forget = useCallback(() => {
    pending.current = null;
  }, []);

  useEffect(() => {
    const entry = pending.current;
    if (!entry) return;
    const panel = panelRef.current;
    if (!active || !panel) {
      pending.current = null;
      return;
    }
    const rows = Array.from(
      panel.querySelectorAll<HTMLElement>("[data-notif-row]"),
    );
    if (rows.some((row) => row.dataset.notifRow === entry.key)) return;
    pending.current = null;
    focusAfterRemoval(rows, entry.index, headingRef.current);
  }, [rowKeys, active]);

  return { panelRef, headingRef, remember, forget };
}
