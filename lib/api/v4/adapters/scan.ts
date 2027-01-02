import { BOT_CHALLENGE_INCOMPLETE } from "@/lib/scanner/bot-challenge";
import { describeIncompleteAreas } from "@/lib/scanner/incomplete-labels";
import { PAGE_UNREACHABLE_INCOMPLETE } from "@/lib/scanner/target-failure";

import type { V4Scan, V4ScanOutcome } from "../public-types";
import type { V4Adapter } from "../types";

import { SCAN_ID_SOURCES, SCAN_KEPT_KEYS, type ScanKey } from "./scan-keys";
import { isRecord, pick, type JsonObject } from "./shape";

export interface ScanOutcomeFields {
  outcome: V4ScanOutcome;
  outcomeReason?: string;
}

function sentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/**
 * Whether a finished scan looked at what it was asked to, from what the
 * engine recorded: the areas in `incomplete`, and why the page could not be
 * fetched. "bot-challenge" and "page-unreachable" are the two areas the
 * scan gate in CI treats as "nothing was looked at", so a scan listing
 * either is never "complete": a clean result there is an unread page, not a
 * clean site. Any other listed area (a timed-out branch, a crawl that ran out
 * of time or quota) makes it "partial".
 */
export function scanOutcome(scan: JsonObject): ScanOutcomeFields {
  const areas = Array.isArray(scan.incomplete)
    ? scan.incomplete.filter((a): a is string => typeof a === "string")
    : [];
  if (areas.length === 0) return { outcome: "complete" };
  if (areas.includes(BOT_CHALLENGE_INCOMPLETE)) {
    return {
      outcome: "blocked",
      outcomeReason: sentence(
        describeIncompleteAreas([BOT_CHALLENGE_INCOMPLETE])[0],
      ),
    };
  }
  if (areas.includes(PAGE_UNREACHABLE_INCOMPLETE)) {
    const page = isRecord(scan.pageUnreachable) ? scan.pageUnreachable : {};
    return {
      outcome: "unreachable",
      outcomeReason: sentence(
        typeof page.message === "string" && page.message !== ""
          ? page.message
          : describeIncompleteAreas([PAGE_UNREACHABLE_INCOMPLETE])[0],
      ),
    };
  }
  return {
    outcome: "partial",
    outcomeReason: `Not checked: ${describeIncompleteAreas(areas).join("; ")}.`,
  };
}

/**
 * result_meta.target as anyone outside the engine reads it: v4, the shared
 * report and the host report. The runner-up, the evidence class and the
 * profile note are engine context.
 */
export function publicTarget(value: unknown): unknown {
  return isRecord(value)
    ? pick(value, [
        "type",
        "confidence",
        "label",
        "source",
        "evidence",
        "detected",
      ])
    : value;
}

/**
 * result_meta.notApplicable the same way. The engine keeps the whole finding
 * so a type change can bring it back; the public list names it.
 */
export function publicNotApplicable(value: unknown): unknown {
  return Array.isArray(value)
    ? value.map((entry: unknown) =>
        isRecord(entry) && isRecord(entry.finding)
          ? {
              id: entry.finding.id,
              title: entry.finding.title,
              reason: entry.reason,
            }
          : entry,
      )
    : value;
}

/** One level of reshaping for the kept keys whose v3 value carries a numeric id or a snake_case key. */
const RESHAPE: Partial<Record<ScanKey, (value: unknown) => unknown>> = {
  target: publicTarget,
  notApplicable: publicNotApplicable,
  // The reference object only, never anything a future writer adds to it.
  screenshot: (value) =>
    isRecord(value) ? pick(value, ["width", "height", "capturedAt"]) : value,
  // previousScanId is the numeric primary key of the earlier scan.
  diffAgainst: (value) =>
    isRecord(value)
      ? pick(value, ["newIds", "fixedIds", "previousScannedAt"])
      : value,
  // Page rows name their numeric row id and spell findings_count in snake case.
  crawl: (value) => {
    if (!isRecord(value)) return value;
    const crawl = pick(value, [
      "pagesDiscovered",
      "pagesScanned",
      "pagesSkipped",
      "pagesUnreachable",
    ]);
    crawl.pages = Array.isArray(value.pages)
      ? value.pages.map((page: unknown) =>
          isRecord(page)
            ? {
                ...pick(page, ["url", "findings"]),
                findingsCount: page.findingsCount ?? page.findings_count,
                ...pick(page, ["summary", "duration"]),
              }
            : page,
        )
      : [];
    return crawl;
  },
};

/** The scan's public id, from whichever key the v3 body used for it. */
export function scanIdOf(source: JsonObject): unknown {
  for (const key of SCAN_ID_SOURCES) {
    if (typeof source[key] === "string") return source[key];
  }
  return undefined;
}

/**
 * The closed v4 Scan (spec 7.3) from any v3 scan body: the history detail,
 * the `result` of a finished status poll, an authenticated scan. Only the
 * keys scan-keys.ts keeps are sent; everything nested inside them (findings,
 * headers, DNS records) is handed on as it is.
 */
export function projectScan(source: JsonObject, id: unknown): V4Scan {
  const scan: JsonObject = { id };
  for (const key of SCAN_KEPT_KEYS) {
    const value = source[key];
    if (value === undefined) continue;
    // A scan without a grade sends no siteGrade: the field was always optional.
    if (key === "siteGrade" && value === null) continue;
    const reshape = RESHAPE[key];
    scan[key] = reshape ? reshape(value) : value;
  }
  // A pending, running or failed history row has an empty incomplete list,
  // which would read as "complete": a clean result for a scan that never ran.
  if (typeof source.status === "string" && source.status !== "completed") {
    return scan as unknown as V4Scan;
  }
  return { ...scan, ...scanOutcome(source) } as unknown as V4Scan;
}

/** GET /history/{id}. */
export const scanAdapter: V4Adapter = (body) =>
  isRecord(body) ? { body: projectScan(body, scanIdOf(body)) } : { body };

/** PATCH /history/{id}: the single-team teamId alias is not sent. */
export const historyUpdateAdapter: V4Adapter = (body) =>
  isRecord(body)
    ? { body: pick(body, ["notes", "isPublic", "teamIds"]) }
    : { body };
