import { SEVERITY_ORDER } from "@/lib/config/client-constants";
import type { Severity } from "@/lib/scanner/types";

/** The findings list keeps its severity filter in this URL param (fsev). */
export const SEVERITY_FILTER_PARAM = "fsev";

/** What ?fsev= means: an empty or unparseable value is everything, never nothing. */
export function parseSeverityFilter(raw: string): Set<Severity> {
  const wanted = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is Severity =>
      (SEVERITY_ORDER as readonly string[]).includes(s),
    );
  return wanted.length > 0 ? new Set(wanted) : new Set(SEVERITY_ORDER);
}

/** The param value for a set, or null (param removed) when it is every severity. */
export function serializeSeverityFilter(active: Set<Severity>): string | null {
  return active.size === SEVERITY_ORDER.length
    ? null
    : SEVERITY_ORDER.filter((s) => active.has(s)).join(",");
}

/**
 * One press on a count in the verdict strip. From "everything" a press narrows
 * to that severity; after that a press adds or drops it, and dropping the last
 * one (or adding the fifth) goes back to everything, so no sequence of presses
 * can hide the whole report.
 */
export function pressSeverity(
  active: Set<Severity>,
  severity: Severity,
): Set<Severity> {
  if (active.size === SEVERITY_ORDER.length) return new Set([severity]);
  const next = new Set(active);
  if (next.has(severity)) next.delete(severity);
  else next.add(severity);
  return next.size === 0 || next.size === SEVERITY_ORDER.length
    ? new Set(SEVERITY_ORDER)
    : next;
}

export interface BarSegment {
  severity: Severity;
  count: number;
  /** Share of the bar, 0 to 100. Segments sum to 100. */
  percent: number;
}

/** The proportional bar: every severity above info that has findings. Info is
 *  left out because it is not a problem, and a scan of nothing but info reads
 *  as clean on the bar. */
export function barSegments(counts: Record<Severity, number>): BarSegment[] {
  const parts = SEVERITY_ORDER.filter((s) => s !== "info" && counts[s] > 0);
  const total = parts.reduce((n, s) => n + counts[s], 0);
  return parts.map((severity) => ({
    severity,
    count: counts[severity],
    percent: (counts[severity] / total) * 100,
  }));
}
