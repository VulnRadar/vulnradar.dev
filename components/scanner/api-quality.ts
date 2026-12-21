/**
 * The API quality report as the result shows it: result.apiQuality, written by
 * the scanner's API quality pass beside the findings and never read by the
 * security grade. Read back with checks rather than trusted, because a scan
 * from before the pass has none and the object comes back out of JSON. The
 * statuses, grades and the floor are the grader's own
 * (lib/scanner/api-quality/grade.ts, which is client-safe).
 */

import {
  API_QUALITY_STATUSES,
  GRADE_THRESHOLDS,
  MIN_CHECKED_ITEMS,
  type ApiQualityGrade,
  type ApiQualityStatus,
} from "@/lib/scanner/api-quality/grade";

/** Where the grade's own section of the docs lives. */
export const API_QUALITY_DOCS_ANCHOR = "api-quality";

/** The tab and the anchor the grade's "See the checks" link jumps to. */
export const API_QUALITY_PANEL_ID = "api-quality-checks";

export interface ApiQualityItem {
  id: string;
  title: string;
  state: ApiQualityStatus;
  /** What the pass saw, as plain text lines. Never markup. */
  evidence: string[];
  explanation: string;
  fixSteps: string[];
  /** Why a not-checked or not-applicable item was left out. */
  reason: string;
}

export interface ApiQualityReport {
  /** Null when fewer than MIN_CHECKED_ITEMS items were checked. */
  grade: ApiQualityGrade | null;
  version: number;
  items: ApiQualityItem[];
  /** Items that passed, warned or failed: the ones the grade is built from. */
  checked: number;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function strings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((line) => (typeof line === "string" ? line : asRecord(line)?.detail))
    .filter((line): line is string => typeof line === "string" && line !== "");
}

function isState(value: unknown): value is ApiQualityStatus {
  return (
    typeof value === "string" &&
    (API_QUALITY_STATUSES as readonly string[]).includes(value)
  );
}

function isApiGrade(value: unknown): value is ApiQualityGrade {
  return GRADE_THRESHOLDS.some(([grade]) => grade === value);
}

function readItem(raw: unknown): ApiQualityItem | null {
  const item = asRecord(raw);
  if (!item || typeof item.id !== "string" || typeof item.title !== "string") {
    return null;
  }
  // The engine stores status and why (lib/scanner/api-quality/items.ts).
  if (!isState(item.status)) return null;
  const reason = item.why;
  return {
    id: item.id,
    title: item.title,
    state: item.status,
    evidence: strings(item.evidence),
    explanation: typeof item.explanation === "string" ? item.explanation : "",
    fixSteps: strings(item.fixSteps),
    reason: typeof reason === "string" ? reason : "",
  };
}

/**
 * result.apiQuality, or null when the scan has none (a website, a scan from
 * before the pass, a pass that failed open) or none of its items is readable.
 */
export function readApiQuality(result: unknown): ApiQualityReport | null {
  const raw = asRecord(asRecord(result)?.apiQuality);
  if (!raw || !Array.isArray(raw.items)) return null;
  const items = raw.items
    .map(readItem)
    .filter((item): item is ApiQualityItem => item !== null);
  if (items.length === 0) return null;
  const checked = items.filter(
    (item) =>
      item.state === "pass" || item.state === "warn" || item.state === "fail",
  ).length;
  return {
    // The floor is enforced here too, so a stored grade built under an older
    // floor is never shown as a letter.
    grade:
      isApiGrade(raw.grade) && checked >= MIN_CHECKED_ITEMS ? raw.grade : null,
    version: typeof raw.version === "number" ? raw.version : 1,
    items,
    checked,
  };
}

/** Whether a not-checked reason is the one the person can fix by verifying a domain. */
export function needsActiveProbes(reason: string): boolean {
  return /active.probe|verified domain/i.test(reason);
}
