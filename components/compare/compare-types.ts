export interface ScanOption {
  /**
   * scan_history.public_id, an opaque 32-char hex handle. NOT the numeric
   * primary key: GET /api/v3/history projects `sh.public_id AS id`. Typed
   * `number` once, which made the page parseInt it and send a value that
   * matched no scan, so every comparison failed.
   */
  id: string;
  url: string;
  findings_count: number;
  scanned_at: string;
  source?: string;
  /** scan_history.status. Only 'completed' can be diffed. */
  status?: string;
  /** Finished, but an area never ran, so its absence is not "fixed". */
  incomplete?: boolean;
}

/**
 * A host with 2+ scans that can be diffed. `scans` also carries its failed,
 * running and incomplete scans, which the picker shows as unavailable.
 */
export interface HostGroup {
  host: string;
  scans: ScanOption[];
}

export interface DiffResult {
  scanA: ScanOption & { summary: Record<string, number> };
  scanB: ScanOption & { summary: Record<string, number> };
  diff: {
    added: { title: string; severity: string }[];
    removed: { title: string; severity: string }[];
    unchanged: { title: string; severity: string }[];
    /** Same finding in both scans at a different severity. */
    changed: { title: string; severity: string; previousSeverity: string }[];
    summary: {
      added: number;
      removed: number;
      unchanged: number;
      changed: number;
    };
  };
}

// Severity colors come from the canonical severityTone()/SEVERITY_TONE in
// components/scanner/severity-badge.tsx; the local copies here had drifted on
// `info` (bg-muted-foreground vs the --severity-info token).

// One splitter, in components/shared/url-display.tsx, alongside the component
// that renders the result. /compare and /badge each had their own copy and the
// two had already drifted apart in how they truncated the parts.
import { parseUrl, type ParsedUrl } from "@/components/shared/url-display";
export { parseUrl, type ParsedUrl };

export function displayUrl(url: string) {
  const { full } = parseUrl(url);
  return full;
}

export function getDomain(url: string) {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

// Canonical absolute-date formatter (see lib/ui/format-date.ts). Used to be a
// local copy here that had drifted from the app's other eight.
export { formatDate, formatTime } from "@/lib/ui/format-date";

// Canonical relative-time formatter (see lib/ui/relative-time.ts) -- fixes the
// old "0m ago" (no "just now" guard) this local copy produced.
export { formatRelativeTime as getRelativeTime } from "@/lib/ui/relative-time";
