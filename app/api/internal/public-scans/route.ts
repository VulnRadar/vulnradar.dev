import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/database/db";
import { ApiResponse, withErrorHandling } from "@/lib/api/api-utils";
import { getSafetyRating } from "@/lib/scanner/safety-rating";
import {
  RATING_FINDINGS_SQL,
  type RatingFinding,
} from "@/lib/scanner/rating-findings-sql";
import { hostOfUrlSql } from "@/lib/database/sql-fragments";
import { countSeverities } from "@/lib/scanner/host-reputation";
import { ownerVerifiedSql } from "@/lib/shared/publishable-scan-sql";
import { strangerVisible } from "@/lib/shared/stranger-view";
import { publicRole } from "@/lib/auth/permissions-client";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limiting/rate-limit";
import { getClientIp, rateLimitIpKey } from "@/lib/api/request-utils";
import { parsePagination } from "@/lib/api/pagination";

interface PublicScanRow {
  url: string;
  scanned_at: string;
  share_token: string;
  summary: Record<string, number> | null;
  // Not the stored findings array: only the four fields getSafetyRating reads,
  // projected in SQL. See the SELECT below for why.
  findings: RatingFinding[] | null;
  findings_count: number;
  scanned_by: string | null;
  scanned_by_avatar: string | null;
  scanned_by_role: string | null;
  tags: { tag: string; source: "auto" | "user" }[];
  owner_verified: boolean;
}

/**
 * GET /api/v3/public-scans
 *
 * Unauthenticated, paginated, most-recent-first directory of scans someone
 * chose to list publicly (app/public-scans/page.tsx). A row appears here
 * only when its share is still live AND its own share_publicly_listed is
 * true -- see lib/scanner/share-privacy.ts's resolveSharePubliclyListed for
 * how that flag gets set, and this route's own WHERE clause below for the
 * exact "still live" definition (the same expiry condition GET
 * /api/v3/shared/[token] uses).
 *
 * Deliberately independent of scan_history.is_public / /host/[hostname]:
 * a scan can be public there and never listed here, or vice versa.
 *
 * Query params: page, limit (defaults/caps shared with every other
 * paginated route in this app, see lib/config/config-values.ts).
 */
export const GET = withErrorHandling(async (request: NextRequest) => {
  // Unauthenticated by design -- no session/API-key to fall back on, so
  // per-IP is the only throttle available in front of a paginated query
  // + per-row correlated subquery any anonymous visitor can hit.
  const ip = await getClientIp();
  const rateCheck = await checkRateLimit({
    key: `public-scans:${rateLimitIpKey(ip)}`,
    ...RATE_LIMITS.publicScans,
  });
  if (!rateCheck.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please slow down." },
      {
        status: 429,
        headers: { "Retry-After": String(rateCheck.retryAfterSeconds) },
      },
    );
  }

  const { searchParams } = new URL(request.url);
  const { page, limit, offset } = parsePagination(searchParams);

  const WHERE = `WHERE sh.share_token IS NOT NULL AND sh.share_publicly_listed = true
     AND (sh.share_expires_at IS NULL OR sh.share_expires_at > NOW())
     AND sh.status = 'completed'`;

  // perf: this route used to SELECT sh.findings, the fat TOASTed JSONB holding
  // every finding object with its description, explanation, fixSteps and
  // codeExamples, for up to 100 rows -- tens of MB detoasted and JSON-parsed
  // per page, on an unauthenticated crawler-reachable endpoint, purely to
  // produce one three-value verdict string per row. getSafetyRating reads only
  // title, severity, aiVerdict and aiConfidence, so project exactly those four
  // in SQL and leave the rest on disk. COALESCE guards a NULL findings column.
  // Scans can share a timestamp (a bulk run writes several in one go), and
  // without the id a row could repeat or vanish between two pages.
  //
  // The count and the page are also issued together rather than back to back:
  // they are independent, and this route holds pool connections that every
  // other request competes for (CONFIG_DB_POOL_MAX is 10).
  const [countRes, rowsRes] = await Promise.all([
    pool.query<{ count: string }>(
      `SELECT COUNT(*) FROM scan_history sh ${WHERE}`,
    ),
    pool.query<PublicScanRow>(
      `SELECT sh.url, sh.scanned_at, sh.share_token, sh.summary, sh.findings_count,
            ${RATING_FINDINGS_SQL} as findings,
            u.name as scanned_by, u.avatar_url as scanned_by_avatar, u.role as scanned_by_role,
            COALESCE(
              (SELECT json_agg(json_build_object('tag', st.tag, 'source', st.source) ORDER BY st.source, st.tag)
               FROM scan_tags st WHERE st.scan_id = sh.id),
              '[]'::json
            ) as tags,
            ${ownerVerifiedSql("sh.user_id", hostOfUrlSql("sh.url"))} AS owner_verified
     FROM scan_history sh
     JOIN users u ON sh.user_id = u.id
     ${WHERE}
     ORDER BY sh.scanned_at DESC, sh.id DESC
     LIMIT $1 OFFSET $2`,
      [limit, offset],
    ),
  ]);
  const total = parseInt(countRes.rows[0]?.count || "0", 10);
  const totalPages = Math.max(1, Math.ceil(total / limit));

  const scans = rowsRes.rows.map((row) => {
    // A listed link is open to anyone, so on a site its sharer never verified
    // the row counts only what the report behind it shows.
    const limited = row.owner_verified !== true;
    const shown = limited ? strangerVisible(row.findings || []) : null;
    return {
      token: row.share_token,
      url: row.url,
      scannedAt: row.scanned_at,
      verdict: getSafetyRating(row.findings || []),
      summary: shown ? countSeverities(shown) : row.summary || {},
      findingsCount: shown ? shown.length : row.findings_count,
      scannedBy: row.scanned_by || "Anonymous",
      scannedByAvatar: row.scanned_by_avatar || null,
      scannedByRole: publicRole(row.scanned_by_role),
      // An automatic tag names a finding ("Secrets Exposed"); a typed one does not.
      tags: (row.tags || []).filter((t) => !limited || t.source === "user"),
      ...(limited ? { limited } : {}),
    };
  });

  return ApiResponse.success({ scans, page, totalPages, total });
});
