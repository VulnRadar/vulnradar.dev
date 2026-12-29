import { fixFirstTitles } from "@/components/scanner/fix-first";
import { readResultTarget } from "@/components/scanner/target-type";
import { getSession } from "@/lib/auth";
import { resolveScanRow } from "@/lib/history/resolve-scan";
import { parseScanId } from "@/lib/history/scan-id";
import { attachOwnerFindingState } from "@/lib/scanner/remediation-store";
import {
  getSafetyRating,
  type SafetyRating,
} from "@/lib/scanner/safety-rating";
import type { ScamCheck } from "@/lib/scanner/scam/verdict";
import type { Severity, Vulnerability } from "@/lib/scanner/types";
import { getScanResourceAccess } from "@/lib/teams/scan-teams";

/** The facts about one scan that decide the shape of its verdict card. */
export interface ScanShape {
  /** The ?scan= value these facts are about. */
  id: string;
  rating: SafetyRating | "partial" | "clean";
  fixFirst: string[];
  counts: Partial<Record<Severity, number>>;
  /** Cells in the readings row. */
  readings: number;
  /** Whether the line naming the target type is there: scans from before 4.0
   *  have none. */
  target: boolean;
  /** The saved scam check, drawn as it is: the server already has it. */
  scamCheck?: ScamCheck;
}

/** The cells ScanSummary draws for a stored result (its `readings`). */
export function readingCount(
  meta: Record<string, unknown>,
  total: number,
): number {
  return [
    meta.dangerScore !== undefined,
    meta.sslGrade,
    meta.engineConfidence !== undefined,
    total > 0 && Number(meta.checksRun) > 0,
    true, // duration
    meta.scanners,
    true, // when it ran
  ].filter(Boolean).length;
}

/** What app/history/layout.tsx hands the skeleton of a scan opened by URL.
 *  A scan the caller may not read is null, like one that does not exist. */
export async function loadScanShape(
  idParam: string | null,
): Promise<ScanShape | null> {
  const id = parseScanId(idParam);
  if (id === null) return null;
  const session = await getSession();
  if (!session) return null;
  const scan = await resolveScanRow(id);
  if (!scan) return null;
  if (!(await getScanResourceAccess(session.userId, scan)).canRead) return null;

  const stored = (scan.findings ?? []) as Vulnerability[];
  const findings =
    scan.user_id === session.userId
      ? await attachOwnerFindingState(session.userId, scan.url, stored)
      : stored;
  const meta = scan.result_meta ?? {};
  const counts = (scan.summary ?? {}) as ScanShape["counts"] & {
    total?: number;
  };
  const total = counts.total ?? findings.length;
  const incomplete =
    Array.isArray(meta.incomplete) && meta.incomplete.length > 0;
  return {
    id,
    rating:
      total > 0 ? getSafetyRating(findings) : incomplete ? "partial" : "clean",
    fixFirst: fixFirstTitles(findings),
    counts,
    readings: readingCount(meta, total),
    target: readResultTarget(meta) !== null,
    ...(meta.scamCheck ? { scamCheck: meta.scamCheck as ScamCheck } : {}),
  };
}
