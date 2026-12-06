import { NextRequest, NextResponse } from "next/server";
import { createHash } from "node:crypto";
import pool from "@/lib/database/db";
import {
  getSafetyRating,
  type SafetyRating,
} from "@/lib/scanner/safety-rating";
import { getSiteGrade, isSiteGrade } from "@/lib/scanner/site-grade";
import type { Vulnerability } from "@/lib/scanner/types";
import { APP_NAME } from "@/lib/config/constants";
import { BRAND } from "@/lib/config/brand";
import { getSetting } from "@/lib/config/runtime-config";
import { withErrorHandling } from "@/lib/api/api-utils";
import { checkRateLimit } from "@/lib/rate-limiting/rate-limit";
import { getClientIp, rateLimitIpKey } from "@/lib/api/request-utils";
import {
  BADGE_SCAN_JOIN_SQL,
  LIVE_BADGE_SQL,
  LIVE_SHARE_LINK_SQL,
} from "@/lib/shared/publishable-scan-sql";

/**
 * Per-IP ceiling on how often one address can make this route do real work.
 *
 * The route is unauthenticated, and every uncached hit is a database lookup
 * (plus, for a scan that predates the stored rating and grade, a read and
 * parse of its whole findings array). The
 * cache headers soften that for a CDN, but nothing stopped one address from
 * walking past the cache with arbitrary tokens, and the sibling /host routes
 * already carry a per-IP cap.
 *
 * The number is deliberately far above theirs (60 a minute). Those routes
 * note that badge endpoints are fetched through image proxies whose entire
 * traffic arrives from a handful of addresses, and a tight cap here would
 * break legitimate embeds rather than stop anyone. 600 a minute is ten
 * requests a second from one address: no embed proxy gets near it, and it
 * still bounds the database and parse work a single caller can force. It is a
 * local constant, not a registry setting, so tuning it is a code change on
 * purpose until there is evidence that anyone needs the knob.
 */
const BADGE_IP_LIMIT = { maxAttempts: 600, windowSeconds: 60 } as const;

const SAFETY_RATINGS: readonly SafetyRating[] = ["safe", "caution", "unsafe"];

/**
 * The columns the lookups select. The rating and the grade are the values the
 * scan stored in result_meta, read out as text: null when the row predates the
 * key, so a malformed or missing value degrades to "recompute from findings"
 * rather than throwing on a public, cacheable image endpoint.
 */
const BADGE_COLUMNS = `sh.id, sh.scanned_at,
       sh.result_meta->>'safetyRating' AS safety_rating,
       sh.result_meta->>'siteGrade' AS site_grade`;

interface BadgeRow {
  id: number;
  scanned_at: string | Date;
  safety_rating: string | null;
  site_grade: string | null;
  /** Only on the badge fallback: a 'global' badge landed on someone else's scan. */
  foreign_scan?: boolean;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export const GET = withErrorHandling(
  async (
    _request: NextRequest,
    { params }: { params: Promise<{ token: string }> },
  ) => {
    const { token } = await params;

    if (!token || token.length !== 64) {
      return new NextResponse(
        makeBadgeSvg("invalid", "Invalid Link", "#6b7280"),
        {
          headers: {
            "Content-Type": "image/svg+xml",
            "Cache-Control": "no-cache",
          },
        },
      );
    }

    // After the shape check, which costs nothing, and before the first query:
    // a token that is not 64 characters never reaches the limiter's own
    // writes, and one that is cannot reach the findings without paying for it.
    const ip = await getClientIp();
    const rl = await checkRateLimit({
      key: `badge-svg:${rateLimitIpKey(ip)}`,
      ...BADGE_IP_LIMIT,
    });
    if (!rl.allowed) {
      // Still an SVG, so an <img> that gets throttled draws something
      // readable where a JSON error would draw a broken-image icon. Never
      // cached: the next minute is a new bucket.
      return new NextResponse(
        makeBadgeSvg("limited", "Busy, retry later", "#6b7280"),
        {
          status: 429,
          headers: {
            "Content-Type": "image/svg+xml",
            "Cache-Control": "no-store",
            "Retry-After": String(rl.retryAfterSeconds),
          },
        },
      );
    }

    // Look up by SHA-256 hash so the plaintext token is never compared
    // directly in the DB (AUDIT-004#secrets-01). Excludes an expired link
    // the same way app/api/v3/shared/[token]/route.ts does -- without this,
    // the badge image would keep rendering current findings for a link the
    // owner intentionally let lapse, defeating the point of expiry.
    const tokenHash = createHash("sha256").update(token).digest("hex");

    // result_meta carries the siteGrade and safetyRating the scan itself
    // computed and stored. The badge used to recompute both from the findings,
    // which is exactly the drift execute-scan.ts stores them to prevent, and
    // detoasted and parsed a whole findings array to print a colour and a
    // letter. Only the two keys are selected; the findings are read below
    // only for a row that predates them.
    let result = await pool.query<BadgeRow>(
      `SELECT ${BADGE_COLUMNS}
     FROM scan_history sh
     WHERE ${LIVE_SHARE_LINK_SQL}`,
      [tokenHash],
    );

    // Not a per-scan snapshot token -- try the auto-updating host_badges
    // token instead. Unlike the lookup above (pinned to one scan_history
    // row forever), this always resolves to whichever scan ran most recently
    // BY DATE, not the best-ever result, so the same embedded badge keeps
    // reflecting reality without the owner ever having to regenerate or swap
    // the embed code. Scoped to the owner's own scans unless they've opted
    // into hb.scope = 'global', and either way only to a publishable scan
    // (lib/shared/publishable-scan-sql.ts): public, and not run behind a
    // login. The shared report behind the badge resolves it the same way.
    if (result.rows.length === 0) {
      result = await pool.query<BadgeRow>(
        `SELECT ${BADGE_COLUMNS}, sh.user_id <> hb.user_id AS foreign_scan
       FROM ${BADGE_SCAN_JOIN_SQL}
       WHERE ${LIVE_BADGE_SQL}
       ORDER BY sh.scanned_at DESC
       LIMIT 1`,
        [tokenHash],
      );
    }

    if (result.rows.length === 0) return expiredBadge();

    const row = result.rows[0];
    // A stranger's stored rating counts only the findings they did not mark
    // false positive. The report behind a global badge recounts their scan
    // from its findings, so the colour does too.
    const storedRating = row.foreign_scan
      ? undefined
      : SAFETY_RATINGS.find((r) => r === row.safety_rating);
    const storedGrade = isSiteGrade(row.site_grade) ? row.site_grade : null;

    let findings: Vulnerability[] = [];
    if (!storedRating || !storedGrade) {
      const legacy = await pool.query<{ findings: unknown }>(
        `SELECT findings FROM scan_history WHERE id = $1`,
        [row.id],
      );
      // Deleted between the two reads: no findings is not a clean A+.
      if (legacy.rows.length === 0) return expiredBadge();
      const raw = legacy.rows[0].findings;
      findings = typeof raw === "string" ? JSON.parse(raw) : raw || [];
    }

    const safetyRating = storedRating ?? getSafetyRating(findings);

    // The badge leads with the A+ to F grade rather than safe/caution/unsafe.
    // Every free peer a prospect compares this against grades a whole site on
    // that one scale, so a badge speaking a private three-state vocabulary
    // could not be compared with them at all, and "caution" on a README is
    // something an owner removes rather than keeps. The safety rating is still
    // what picks the colour, so the badge's at-a-glance meaning is unchanged.
    // ref: AUDIT-014#comp-03
    //
    // Taken from BRAND rather than typed out. These three were hand-written
    // hex, and two of them happened to match the palette exactly while the
    // middle one did not: `caution` was #eab308, stock Tailwind yellow-500,
    // where the product's amber is #e7b008. Small enough to look identical
    // beside each other and still a real mismatch, in the one surface that
    // renders outside the app entirely - a cacheable SVG embedded in other
    // people's READMEs, where nothing else on the page can correct it.
    const ratingConfig = {
      safe: { color: BRAND.success },
      caution: { color: BRAND.severity.medium },
      unsafe: { color: BRAND.severity.critical },
    };

    const { color } = ratingConfig[safetyRating];
    // Stored grade first, recompute only for a scan that predates it being
    // stored. See the SELECT comment above.
    const grade = storedGrade ?? getSiteGrade(findings);

    const scanDate = new Date(row.scanned_at).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });

    const svg = makeBadgeSvg(safetyRating, `${grade} - ${scanDate}`, color);

    const cacheMaxAge = await getSetting("BADGE_CACHE_MAX_AGE_SECONDS");
    return new NextResponse(svg, {
      headers: {
        "Content-Type": "image/svg+xml",
        "Cache-Control": `public, max-age=${cacheMaxAge}, s-maxage=${cacheMaxAge}`,
      },
    });
  },
);

function expiredBadge(): NextResponse {
  return new NextResponse(makeBadgeSvg("expired", "Link Expired", "#6b7280"), {
    headers: {
      "Content-Type": "image/svg+xml",
      "Cache-Control": "no-cache",
    },
  });
}

function makeBadgeSvg(
  status: string,
  rightText: string,
  color: string,
): string {
  const leftText = `Secured by ${APP_NAME}`;
  const leftWidth = leftText.length * 6.5 + 20;
  const rightWidth = rightText.length * 6.2 + 20;
  const totalWidth = leftWidth + rightWidth;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="24" role="img" aria-label="${escapeXml(leftText)}: ${escapeXml(rightText)}">
  <title>${escapeXml(leftText)}: ${escapeXml(rightText)}</title>
  <linearGradient id="s" x2="0" y2="100%">
    <stop offset="0" stop-color="#fff" stop-opacity=".1"/>
    <stop offset="1" stop-opacity=".15"/>
  </linearGradient>
  <clipPath id="r">
    <rect width="${totalWidth}" height="24" rx="6" fill="#fff"/>
  </clipPath>
  <g clip-path="url(#r)">
    <rect width="${leftWidth}" height="24" fill="#1a1a2e"/>
    <rect x="${leftWidth}" width="${rightWidth}" height="24" fill="${color}"/>
    <rect width="${totalWidth}" height="24" fill="url(#s)"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="11">
    <text x="${leftWidth / 2}" y="16" fill="#fff">${escapeXml(leftText)}</text>
    <text x="${leftWidth + rightWidth / 2}" y="16" fill="#fff" font-weight="bold">${escapeXml(rightText)}</text>
  </g>
</svg>`;
}
