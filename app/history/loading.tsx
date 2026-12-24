"use client";

import { useSearchParams } from "next/navigation";
import { parseScanId } from "@/lib/history/scan-id";
import {
  HistorySkeleton,
  HistoryDetailRouteSkeleton,
} from "@/components/history/history-skeleton";

/**
 * /history is two pages behind one URL: the scan list, and one scan's report
 * at ?scan=<id>. A route fallback gets no params, so this one drew the list
 * every time and a reader opening a scan saw the list placeholder, then the
 * page mount and draw the detail placeholder over it. Two shapes for one
 * navigation, which is the structural half of the double-skeleton bug.
 *
 * useSearchParams answers on the server too, so the HTML the browser paints
 * before any script runs is already the right shape. (A layout-effect
 * correction, which this used, runs only after hydration: the server's list
 * shape was on screen until then.) The page opens a scan only for an id
 * parseScanId accepts, so this asks the same question: a malformed ?scan=
 * gets the list here too.
 */
export default function Loading() {
  const isDetail = parseScanId(useSearchParams()?.get("scan")) !== null;

  return isDetail ? <HistoryDetailRouteSkeleton /> : <HistorySkeleton />;
}
