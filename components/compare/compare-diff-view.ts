/**
 * What the diff view says, as plain functions so the words are testable
 * without a DOM: the verdict card's sentence and the severity table's rows.
 */
import type { SeverityName } from "@/lib/config/client-constants";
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

/** What describeChange needs to speak in the reader's language. */
export interface ChangeContext {
  /** A translator scoped to the `compare` messages. */
  t: (key: string, values?: Record<string, string | number>) => string;
  locale: string;
  /** The severity word that agrees with its count, from `severity.severityWord*`. */
  severityWord: (severity: SeverityName, count: number) => string;
}

function countBySeverity(
  list: { severity: string }[],
  { t, locale, severityWord }: ChangeContext,
): string {
  const parts = SEVERITY_ROWS.map((s) => {
    const count = list.filter((f) => f.severity.toLowerCase() === s).length;
    return count > 0
      ? t("breakdownItem", {
          count,
          severity: severityWord(s, count),
        })
      : null;
  }).filter((p): p is string => p !== null);
  return new Intl.ListFormat(locale, { type: "unit", style: "short" }).format(
    parts,
  );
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
export function describeChange(
  result: DiffResult,
  ctx: ChangeContext,
): ChangeSentence {
  const { t } = ctx;
  const delta = result.scanB.findings_count - result.scanA.findings_count;
  const { added, removed, changed } = result.diff;
  const moved = Math.abs(delta);
  const headline =
    delta === 0
      ? t("changeSame")
      : t(delta < 0 ? "changeFewer" : "changeMore", { count: moved });
  const sentences: string[] = [];
  if (removed.length > 0) {
    sentences.push(
      t("changeClosed", {
        count: removed.length,
        breakdown: countBySeverity(removed, ctx),
      }),
    );
  }
  if (added.length > 0) {
    sentences.push(
      t("changeNew", {
        count: added.length,
        breakdown: countBySeverity(added, ctx),
      }),
    );
  }
  if (changed.length > 0) {
    sentences.push(t("changeSeverity", { count: changed.length }));
  }
  return {
    headline,
    // Sentences are joined with a plain space, which Japanese reads fine.
    detail: sentences.length > 0 ? sentences.join(" ") : t("changeNothing"),
  };
}
