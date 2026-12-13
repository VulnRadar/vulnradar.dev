/**
 * What the diff view says, as plain functions so the words are testable
 * without a DOM: the verdict card's sentence and the severity table's rows.
 */
import { plural } from "@/lib/ui/plural";
import type { DiffResult } from "./compare-types";

export const SEVERITY_ROWS = [
  "critical",
  "high",
  "medium",
  "low",
  "info",
] as const;

export interface SeverityRow {
  severity: (typeof SEVERITY_ROWS)[number];
  a: number;
  b: number;
  /** b minus a: negative is good news. */
  change: number;
  /** 0 to 100: the larger of the two counts against the largest count shown. */
  fill: number;
}

/** The severity table's rows, from the two scans' stored severity counts. */
export function severityRows(
  a: Record<string, number> | undefined,
  b: Record<string, number> | undefined,
): SeverityRow[] {
  const count = (s: Record<string, number> | undefined, key: string) =>
    Math.max(0, Number(s?.[key]) || 0);
  const peak = Math.max(
    1,
    ...SEVERITY_ROWS.map((k) => Math.max(count(a, k), count(b, k))),
  );
  return SEVERITY_ROWS.map((severity) => {
    const av = count(a, severity);
    const bv = count(b, severity);
    return {
      severity,
      a: av,
      b: bv,
      change: bv - av,
      fill: Math.round((Math.max(av, bv) / peak) * 100),
    };
  });
}

function countBySeverity(list: { severity: string }[]): string {
  return SEVERITY_ROWS.map((s) => {
    const n = list.filter((f) => f.severity.toLowerCase() === s).length;
    return n > 0 ? `${n} ${s}` : null;
  })
    .filter((p): p is string => p !== null)
    .join(", ");
}

export interface ChangeSentence {
  headline: string;
  detail: string;
}

/**
 * The verdict card's words. The headline is the net change in finding count
 * and the detail says what moved underneath it, which the net hides: three
 * closed and two opened reads as "1 fewer" and nothing else.
 */
export function describeChange(result: DiffResult): ChangeSentence {
  const delta = result.scanB.findings_count - result.scanA.findings_count;
  const { added, removed, changed } = result.diff;
  const moved = Math.abs(delta);
  const headline =
    delta === 0
      ? "The same number of findings."
      : `${moved} ${delta < 0 ? "fewer" : "more"} ${plural(moved, "finding")}.`;
  const sentences: string[] = [];
  if (removed.length > 0) {
    sentences.push(`${removed.length} closed (${countBySeverity(removed)}).`);
  }
  if (added.length > 0) {
    sentences.push(`${added.length} new (${countBySeverity(added)}).`);
  }
  if (changed.length > 0) {
    sentences.push(`${changed.length} changed severity.`);
  }
  return {
    headline,
    detail:
      sentences.length > 0
        ? sentences.join(" ")
        : "Both scans returned the same findings.",
  };
}
