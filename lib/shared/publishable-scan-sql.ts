/**
 * SQL fragments for the four readers of a share or badge token: the shared
 * report (app/api/v3/shared/[token]/route.ts), its screenshot, its head and
 * social card (app/shared/[token]/share-summary.ts) and the badge image
 * (app/api/v3/badge/[token]/route.ts). They resolve a token to a scan the
 * same way, so a badge, the report behind it and its preview card can never
 * describe different scans. Each expects scan_history aliased `sh`, host_badges
 * aliased `hb`, and the token's SHA-256 as $1.
 */

/**
 * A scan its owner left public and that did not run behind a login.
 *
 * A badge token is not a share of any one scan: it follows the newest scan of
 * its URL. The owner chose to publish the badge, not every later scan, and a
 * logged-in scan describes pages a stranger could never see. So the badge may
 * only ever land on a scan that could have been published on its own, the
 * owner's own scans included (sec-authz-1).
 */
export const PUBLISHABLE_SCAN_SQL = `sh.is_public = true AND sh.authenticated IS NOT TRUE`;

/**
 * A per-scan share link that is live: not revoked (the hash only exists while
 * share_token does), not expired, and pointing at a scan that finished. A
 * failed or unfinished scan has no findings, and a report or badge counting
 * them would show a clean result for a scan that never ran (bug-api-6). No
 * publishable check: the owner chose to share this one scan by link.
 */
export const LIVE_SHARE_LINK_SQL = `sh.share_token_hash = $1
       AND (sh.share_expires_at IS NULL OR sh.share_expires_at > NOW())
       AND sh.status = 'completed'`;

/**
 * The host_badges join and filter, newest completed publishable scan of the
 * badge's URL first. A 'user' scope badge follows its owner's scans; a
 * 'global' one follows anyone's. The caller selects its columns, may join
 * more tables after this, and adds `ORDER BY sh.scanned_at DESC LIMIT 1`.
 */
export const BADGE_SCAN_JOIN_SQL = `host_badges hb
       JOIN scan_history sh ON sh.url = hb.url
         AND (sh.user_id = hb.user_id OR hb.scope = 'global')
         AND ${PUBLISHABLE_SCAN_SQL}
         AND sh.status = 'completed'`;

/** The badge token filter, for the WHERE clause after BADGE_SCAN_JOIN_SQL. */
export const LIVE_BADGE_SQL = `hb.badge_token_hash = $1 AND hb.revoked_at IS NULL`;
