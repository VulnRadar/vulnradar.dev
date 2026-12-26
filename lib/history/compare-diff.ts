/**
 * The finding diff behind /compare.
 *
 * Keyed by finding id, the stable `<checkId>--<urlHash>` the regression alert
 * keys on, and not by title. Two different findings can share a title (the
 * same check firing on two URLs of a crawl), and keying on the title merged
 * them: one fixed and one new read as "unchanged". A finding with no id (rows
 * stored before ids existed) falls back to its title.
 *
 * Each id is read through currentFindingId, so a scan stored under the old
 * spelling of a root URL still matches the scan taken after the change.
 */
import { diffFindingsByKey } from "@/lib/scanner/finding-diff";
import { currentFindingId } from "@/lib/scanner/previous-scan";
import type { Vulnerability } from "@/lib/scanner/types";

export interface DiffFinding {
  /** Missing on rows stored before findings had ids. */
  id?: string;
  title: string;
  severity: string;
}

export interface SeverityChange extends DiffFinding {
  /** The severity in the base scan; `severity` is the newer scan's. */
  previousSeverity: string;
}

export interface ScanDiff {
  added: DiffFinding[];
  removed: DiffFinding[];
  unchanged: DiffFinding[];
  /** Same finding in both scans at a different severity. Not in `unchanged`. */
  changed: SeverityChange[];
  summary: {
    added: number;
    removed: number;
    unchanged: number;
    changed: number;
  };
}

interface Keyed extends DiffFinding {
  key: string;
}

/** Stored as a JSON string by older drivers and as parsed JSONB by newer ones. */
export function parseStoredFindings(raw: unknown): Vulnerability[] {
  const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  return Array.isArray(parsed) ? (parsed as Vulnerability[]) : [];
}

function keyed(findings: Vulnerability[], storedUrl: string): Keyed[] {
  return findings.map((f) => ({
    id: f.id,
    title: f.title,
    severity: f.severity,
    key:
      typeof f.id === "string" && f.id
        ? `id:${currentFindingId(f, storedUrl)}`
        : `title:${f.title}`,
  }));
}

const strip = ({ id, title, severity }: Keyed): DiffFinding => ({
  id,
  title,
  severity,
});

export function diffScans(
  base: { findings: Vulnerability[]; url: string },
  against: { findings: Vulnerability[]; url: string },
): ScanDiff {
  const before = keyed(base.findings, base.url);
  const after = keyed(against.findings, against.url);
  const diff = diffFindingsByKey(before, after, (f) => f.key);

  const baseSeverity = new Map<string, string>();
  for (const f of before)
    if (!baseSeverity.has(f.key)) baseSeverity.set(f.key, f.severity);

  const unchanged: DiffFinding[] = [];
  const changed: SeverityChange[] = [];
  for (const f of diff.unchanged) {
    const previousSeverity = baseSeverity.get(f.key) ?? f.severity;
    if (previousSeverity === f.severity) unchanged.push(strip(f));
    else changed.push({ ...strip(f), previousSeverity });
  }
  const added = diff.added.map(strip);
  const removed = diff.removed.map(strip);

  return {
    added,
    removed,
    unchanged,
    changed,
    summary: {
      added: added.length,
      removed: removed.length,
      unchanged: unchanged.length,
      changed: changed.length,
    },
  };
}
