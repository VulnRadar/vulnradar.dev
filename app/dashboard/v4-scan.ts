/**
 * The dashboard's edge with the v4 contract: what a scan create refuses with,
 * and a v4 Scan in the shape the result components read.
 *
 * The components under components/scanner take a ScanResult, which has every
 * severity count as a number. A v4 Scan keeps a count absent when the engine
 * never wrote it, so the one place that fills the gaps is here, at the
 * boundary, instead of every reader guarding for both.
 */
import { readErrorEnvelope } from "@/lib/api/client";
import type { V4Scan, V4ScanSummary } from "@/lib/api/v4/public-types";
import type { ScanResult } from "@/lib/scanner/types";

export function summaryWithCounts(
  summary: V4ScanSummary | undefined,
): ScanResult["summary"] {
  const critical = summary?.critical ?? 0;
  const high = summary?.high ?? 0;
  const medium = summary?.medium ?? 0;
  const low = summary?.low ?? 0;
  const info = summary?.info ?? 0;
  return {
    critical,
    high,
    medium,
    low,
    info,
    total: summary?.total ?? critical + high + medium + low + info,
  };
}

/**
 * A v4 Scan as a ScanResult. Everything else on the Scan (tags, crawl, the
 * login report, the diff against the previous scan) rides through under its
 * own name, because the dashboard and ScanResultDetail read those straight
 * off the result.
 */
export function scanResultFromV4(scan: Omit<V4Scan, "id">): ScanResult {
  return { ...scan, summary: summaryWithCounts(scan.summary) };
}

/** What a refused scan create comes to, read from the v4 error envelope. */
export type CreateRefusal =
  /** The plan's scans for the day are spent: the only refusal an upgrade fixes. */
  | { kind: "daily_limit" }
  /** The login in an authenticated scan could not sign in; nothing ran. */
  | { kind: "auth_failed"; reason: string }
  | {
      kind: "error";
      message: string;
      /** Why a blocked target is blocked (details.reason). */
      reason: string | null;
      status: number;
      code: string | null;
    };

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/**
 * Decide what a non-2xx answer to a scan create means. Branches on `code`,
 * never on the English in `error`. The authenticated route reports a login
 * that did not work as a 422 with its `authReport` in `details`, so that is
 * read as well as the AUTH_FAILED code the crawl discovery sends.
 */
export function readCreateRefusal(
  status: number,
  body: unknown,
  fallbackMessage = "An unexpected error occurred.",
): CreateRefusal {
  const envelope = readErrorEnvelope(body);
  const details = envelope.details ?? {};
  if (envelope.code === "DAILY_LIMIT") return { kind: "daily_limit" };

  const authReport = details.authReport as { reason?: unknown } | undefined;
  if (status === 422 && (envelope.code === "AUTH_FAILED" || authReport)) {
    return {
      kind: "auth_failed",
      reason:
        stringOrNull(authReport?.reason) ??
        stringOrNull(envelope.error) ??
        "The login could not sign in.",
    };
  }

  return {
    kind: "error",
    message: stringOrNull(envelope.error) ?? fallbackMessage,
    reason: stringOrNull(details.reason),
    status,
    code: stringOrNull(envelope.code),
  };
}
