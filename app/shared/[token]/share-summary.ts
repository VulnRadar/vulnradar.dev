import { createHash } from "node:crypto";
import pool from "@/lib/database/db";
import { countSeverities } from "@/lib/scanner/host-reputation";
import { scoreOptionsOf } from "@/lib/scanner/score-findings";
import {
  getSiteGrade,
  isSiteGrade,
  type SiteGrade,
} from "@/lib/scanner/site-grade";
import type { Vulnerability } from "@/lib/scanner/types";
import {
  BADGE_LIMITED_SQL,
  BADGE_SCAN_JOIN_SQL,
  LIVE_BADGE_SQL,
  LIVE_SHARE_LINK_SQL,
  SHARE_LIMITED_SQL,
} from "@/lib/shared/publishable-scan-sql";

/**
 * The little bit of a shared report that the head and the social card need:
 * which host was scanned, when, and how the findings broke down by severity.
 *
 * Deliberately NOT a second copy of app/api/v3/shared/[token]/route.ts. That
 * route returns the whole report; this reads a few columns for the two things
 * that render before the page does (generateMetadata in ./layout.tsx and
 * ./opengraph-image.tsx), because both of those run on the server before the
 * client component has fetched anything.
 *
 * The privacy math is the same as the route's: whoever is asking already holds
 * the token, and the token grants the full report, so putting the hostname and
 * the severity counts in the head leaks nothing the link does not already
 * grant. A token that misses, has expired, or has been revoked resolves to
 * null and both callers fall back to generic copy, so an invalid link still
 * says nothing about whether it ever existed.
 */
export interface ShareSummary {
  hostname: string;
  url: string;
  critical: number;
  high: number;
  medium: number;
  low: number;
  info: number;
  total: number;
  scannedAt: Date | null;
  /** result_meta.siteGrade, which is what the shared page prints. Null when absent. */
  grade: SiteGrade | null;
  /** The page shows a stranger the header, TLS and DNS results only. */
  limited: boolean;
}

function countOf(summary: unknown, key: string): number {
  if (!summary || typeof summary !== "object") return 0;
  const value = (summary as Record<string, unknown>)[key];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export async function getShareSummary(
  token: string,
): Promise<ShareSummary | null> {
  if (!token || token.length !== 64) return null;

  // Same SHA-256 lookup the API route uses, against the same generated
  // share_token_hash column, with the same expiry and revocation gates. The
  // plaintext token is never compared directly (AUDIT-004#secrets-01).
  const tokenHash = createHash("sha256").update(token).digest("hex");

  try {
    let result = await pool.query(
      `SELECT sh.url, sh.summary, sh.scanned_at, sh.result_meta->>'siteGrade' AS site_grade,
              ${SHARE_LIMITED_SQL}
         FROM scan_history sh
        WHERE ${LIVE_SHARE_LINK_SQL}`,
      [tokenHash],
    );

    // Falls back to the auto-updating host_badges token by the same join the
    // API route uses: the card has to describe the scan the page will show.
    if (result.rows.length === 0) {
      result = await pool.query(
        `SELECT sh.url, sh.summary, sh.findings, sh.scanned_at, sh.user_id,
                sh.result_meta->>'siteGrade' AS site_grade,
                sh.result_meta->'incomplete' AS incomplete,
                hb.user_id AS badge_owner_id, ${BADGE_LIMITED_SQL}
           FROM ${BADGE_SCAN_JOIN_SQL}
          WHERE ${LIVE_BADGE_SQL}
          ORDER BY sh.scanned_at DESC
          LIMIT 1`,
        [tokenHash],
      );
    }

    const row = result.rows[0];
    if (!row) return null;

    // A global badge can resolve to a public scan someone else ran, and that
    // row's stored summary carries its owner's false-positive marks. The page
    // body recounts such a scan from its findings (app/api/v3/shared/[token]/
    // route.ts), so the description and the card recount it too, grade
    // included, or a stranger's verdicts would be published as the site's
    // numbers.
    const isForeignScan =
      row.badge_owner_id != null && row.user_id !== row.badge_owner_id;
    let summary: unknown = row.summary;
    let grade: SiteGrade | null = isSiteGrade(row.site_grade)
      ? row.site_grade
      : null;
    if (isForeignScan) {
      const findings: Vulnerability[] = Array.isArray(row.findings)
        ? row.findings
        : [];
      summary = { ...countSeverities(findings), total: findings.length };
      grade = getSiteGrade(
        findings,
        scoreOptionsOf({ incomplete: row.incomplete }),
      );
    }

    const url = String(row.url ?? "");
    return {
      hostname: hostnameOf(url),
      url,
      critical: countOf(summary, "critical"),
      high: countOf(summary, "high"),
      medium: countOf(summary, "medium"),
      low: countOf(summary, "low"),
      info: countOf(summary, "info"),
      total: countOf(summary, "total"),
      scannedAt: row.scanned_at ? new Date(row.scanned_at) : null,
      grade,
      limited: row.limited !== false,
    };
  } catch {
    // A database problem must not turn a share link into a 500. Both callers
    // treat null as "use the generic card", which is what shipped before this
    // existed at all.
    return null;
  }
}
