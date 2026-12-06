/**
 * What changed since the owner's previous scan of the same site, as the scan
 * carries it (result_meta.diffAgainst, written by lib/scanner/execute-scan.ts).
 *
 * It reaches the page as an extra field on the scan JSON, not as part of the
 * typed ScanResult, and it arrives from the network, so it is checked here once
 * and the rest of the view gets either a well-formed diff or nothing. The public
 * surfaces (/shared, /host) never carry it: the diff names the owner's own
 * previous scan.
 */
export interface ScanDiff {
  previousScanId: number;
  newIds: string[];
  fixedIds: string[];
  /** When the previous scan ran. Written by execute-scan.ts from
   *  getPreviousCompletedScan, so it is only missing on scans stored before
   *  4.0.0; the summary line then says "the previous scan" instead of a date. */
  previousScannedAt?: string;
}

function ids(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((v) => typeof v === "string")
    ? (value as string[])
    : null;
}

export function readScanDiff(result: unknown): ScanDiff | null {
  const raw = (result as { diffAgainst?: unknown } | null)?.diffAgainst;
  if (!raw || typeof raw !== "object") return null;
  const d = raw as Record<string, unknown>;
  const newIds = ids(d.newIds);
  const fixedIds = ids(d.fixedIds);
  if (!newIds || !fixedIds || typeof d.previousScanId !== "number") return null;
  return {
    previousScanId: d.previousScanId,
    newIds,
    fixedIds,
    ...(typeof d.previousScannedAt === "string" &&
    !Number.isNaN(Date.parse(d.previousScannedAt))
      ? { previousScannedAt: d.previousScannedAt }
      : {}),
  };
}
