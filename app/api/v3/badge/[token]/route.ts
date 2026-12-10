import { NextRequest, NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { BRAND } from "@/lib/config/brand";
import { getSetting } from "@/lib/config/runtime-config";
import { withErrorHandling } from "@/lib/api/api-utils";
import { checkRateLimit } from "@/lib/rate-limiting/rate-limit";
import { getClientIp, rateLimitIpKey } from "@/lib/api/request-utils";
import { resolveBadge } from "@/lib/badge/resolve";
import { renderBadgeSvg, renderLegacyBadge } from "@/lib/badge/svg";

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

/**
 * The longest an embed may hold a badge (decision B7), whatever the setting
 * says, so an edit in the builder reaches every README within five minutes.
 * The ETag lets a cache revalidate for a 304 instead of the whole image.
 */
const BADGE_MAX_AGE_CAP_SECONDS = 300;

function svgResponse(
  svg: string,
  headers: Record<string, string>,
  status = 200,
): NextResponse {
  return new NextResponse(svg, {
    status,
    headers: {
      "Content-Type": "image/svg+xml",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}

/**
 * The options come only from the stored badge row: nothing here reads a query
 * parameter, a path suffix or a header other than If-None-Match, so an embed
 * cannot be restyled by editing its URL.
 */
export const GET = withErrorHandling(
  async (
    request: NextRequest,
    { params }: { params: Promise<{ token: string }> },
  ) => {
    const { token } = await params;

    if (!token || token.length !== 64) {
      return svgResponse(
        renderLegacyBadge("invalid", "Invalid Link", "#6b7280"),
        { "Cache-Control": "no-cache" },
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
      return svgResponse(
        renderLegacyBadge("limited", "Busy, retry later", "#6b7280"),
        {
          "Cache-Control": "no-store",
          "Retry-After": String(rl.retryAfterSeconds),
        },
        429,
      );
    }

    // Look up by SHA-256 hash so the plaintext token is never compared
    // directly in the DB (AUDIT-004#secrets-01). Excludes an expired link
    // the same way app/api/v3/shared/[token]/route.ts does -- without this,
    // the badge image would keep rendering current findings for a link the
    // owner intentionally let lapse, defeating the point of expiry.
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const badge = await resolveBadge(tokenHash);
    if (badge.kind === "expired") {
      return svgResponse(
        renderLegacyBadge("expired", "Link Expired", "#6b7280"),
        { "Cache-Control": "no-cache" },
      );
    }

    const svg = badge.options
      ? renderBadgeSvg(badge.options, badge.data)
      : legacySvg(badge.data);

    const maxAge = Math.min(
      await getSetting("BADGE_CACHE_MAX_AGE_SECONDS"),
      BADGE_MAX_AGE_CAP_SECONDS,
    );
    // Strong, from the bytes: it changes with the options, the scan and the data.
    const etag = `"${createHash("sha256").update(svg).digest("hex")}"`;
    const headers = {
      "Cache-Control": `public, max-age=${maxAge}, s-maxage=${maxAge}`,
      ETag: etag,
    };
    const ifNoneMatch = request.headers.get("if-none-match");
    if (
      ifNoneMatch &&
      ifNoneMatch.split(",").some((t) => t.trim().replace(/^W\//, "") === etag)
    ) {
      return new NextResponse(null, {
        status: 304,
        headers: { ...headers, "X-Content-Type-Options": "nosniff" },
      });
    }
    return svgResponse(svg, headers);
  },
);

/**
 * A badge with no saved options: every badge issued before options existed
 * and every per-scan share link. Drawn exactly as before, fills and date
 * formatting included (decision B2), so no embedded badge changes.
 *
 * The badge leads with the A+ to F grade rather than safe/caution/unsafe.
 * Every free peer a prospect compares this against grades a whole site on
 * that one scale, and the safety rating still picks the colour, so the
 * badge's at-a-glance meaning is unchanged (AUDIT-014#comp-03). The colours
 * come from BRAND rather than typed hex, the one surface that renders outside
 * the app entirely, where nothing else on the page can correct a drift.
 */
function legacySvg(data: {
  status: "safe" | "caution" | "unsafe";
  grade: string;
  scannedAt: string | null;
}): string {
  const color = {
    safe: BRAND.success,
    caution: BRAND.severity.medium,
    unsafe: BRAND.severity.critical,
  }[data.status];
  const scanDate = new Date(data.scannedAt ?? NaN).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  return renderLegacyBadge(data.status, `${data.grade} - ${scanDate}`, color);
}
