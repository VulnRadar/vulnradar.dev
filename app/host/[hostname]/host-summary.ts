import pool from "@/lib/database/db";
import {
  countSeverities,
  normalizeHostForReputation,
} from "@/lib/scanner/host-reputation";
import { HOST_ROW_VERIFIED_SQL } from "@/lib/shared/publishable-scan-sql";
import { strangerVisible } from "@/lib/shared/stranger-view";
import { scoreOptionsOf } from "@/lib/scanner/score-findings";
import {
  getSiteGrade,
  isSiteGrade,
  NOT_GRADED_SQL,
  type SiteGrade,
} from "@/lib/scanner/site-grade";
import type { Vulnerability } from "@/lib/scanner/types";

/**
 * The head-and-social-card slice of a host report: the hostname, its current
 * danger score, and the severity breakdown. Read here rather than through
 * GET /api/v3/host/[hostname] because generateMetadata and opengraph-image.tsx
 * both run on the server before the page's client component has fetched
 * anything.
 *
 * host_reputation only ever reflects public scans (see the table's own
 * comment in lib/scanner/host-reputation.ts), so nothing this returns is
 * private to the account that ran the scan.
 */
export interface HostSummary {
  host: string;
  dangerScore: number | null;
  critical: number;
  high: number;
  medium: number;
  low: number;
  info: number;
  lastScannedAt: Date | null;
  /** The grade the host page shows, or null when the row carries none. */
  grade: SiteGrade | null;
  /** Nobody verified the site: the counts cover header, TLS and DNS results only. */
  limited: boolean;
}

function countOf(counts: unknown, key: string): number {
  if (!counts || typeof counts !== "object") return 0;
  const value = (counts as Record<string, unknown>)[key];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/**
 * The grade /api/internal/host/[hostname] serves for this row: the one stored
 * with the snapshot, or for a snapshot from before the grade was stored one
 * worked out from its findings. A row with neither gets none, and the card
 * leaves the tile out rather than grading an empty list an A+.
 */
function gradeOf(row: {
  site_grade: unknown;
  not_graded?: unknown;
  incomplete?: unknown;
  findings: unknown;
}): SiteGrade | null {
  if (isSiteGrade(row.site_grade)) return row.site_grade;
  return row.not_graded !== true &&
    Array.isArray(row.findings) &&
    row.findings.length > 0
    ? getSiteGrade(
        row.findings as Vulnerability[],
        scoreOptionsOf({ incomplete: row.incomplete }),
      )
    : null;
}

export function decodeHostParam(rawHostname: string): string {
  try {
    return decodeURIComponent(rawHostname);
  } catch {
    return rawHostname;
  }
}

export async function getHostSummary(
  rawHostname: string,
): Promise<HostSummary | null> {
  const host = normalizeHostForReputation(decodeHostParam(rawHostname));
  if (!host) return null;

  try {
    const result = await pool.query(
      `SELECT danger_score, severity_counts, last_scanned_at,
              result_meta->>'siteGrade' AS site_grade,
              ${NOT_GRADED_SQL} AS not_graded,
              result_meta->'incomplete' AS incomplete,
              CASE WHEN ${HOST_ROW_VERIFIED_SQL}
                    AND result_meta->>'siteGrade' IN ('A+', 'A', 'B', 'C', 'D', 'F')
                   THEN NULL ELSE findings END AS findings,
              ${HOST_ROW_VERIFIED_SQL} AS owner_verified
         FROM host_reputation hr
        WHERE host = $1`,
      [host],
    );
    const row = result.rows[0];
    if (!row) return null;

    const limited = row.owner_verified !== true;
    const counts = limited
      ? countSeverities(
          strangerVisible((row.findings ?? []) as Vulnerability[]),
        )
      : row.severity_counts;

    return {
      host,
      dangerScore:
        typeof row.danger_score === "number" ? row.danger_score : null,
      critical: countOf(counts, "critical"),
      high: countOf(counts, "high"),
      medium: countOf(counts, "medium"),
      low: countOf(counts, "low"),
      info: countOf(counts, "info"),
      lastScannedAt: row.last_scanned_at ? new Date(row.last_scanned_at) : null,
      grade: gradeOf(row),
      limited,
    };
  } catch {
    // A database problem must not turn the host page into a 500; both callers
    // fall back to the generic card.
    return null;
  }
}
