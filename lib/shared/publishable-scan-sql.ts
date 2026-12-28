import { hostOfUrlSql } from "@/lib/database/sql-fragments";

/**
 * SQL fragments for the four readers of a share or badge token: the shared
 * report (app/api/v3/shared/[token]/route.ts), its screenshot, its head and
 * social card (app/shared/[token]/share-summary.ts) and the badge image
 * (app/api/badge/[token]/route.ts). They resolve a token to a scan the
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
 * A scan that graded the whole target, not a slice a person asked for: no
 * hand-picked categories (result_meta.scanners) and no target type a person
 * chose, at scan time or afterwards (target_type_source 'user', or
 * result_meta.target.source 'user' on a row whose column was never written,
 * such as a crawl's page rows). Either one
 * sets findings aside, so such a scan answers for its own account and never
 * for the host in public: anyone can scan any host as 'dns-only' and would
 * otherwise print a near-clean grade on its public report, the extension's
 * lookup and a global badge. The same rule as finalizeScanSuccess's
 * host_reputation write (lib/scanner/scan-jobs.ts).
 */
export function wholeScanSql(alias?: string): string {
  const col = alias ? `${alias}.` : "";
  return `${col}target_type_source IS DISTINCT FROM 'user' AND COALESCE(${col}result_meta->'target'->>'source', '') <> 'user' AND NOT (COALESCE(${col}result_meta, '{}'::jsonb) ? 'scanners')`;
}

/**
 * Whether the account `userId` verified a domain covering `host`: the zone
 * rule of lib/domains/covering.ts, for a query that reads many rows. Without
 * it a stranger gets the cut-down report (lib/shared/stranger-view.ts).
 */
export function ownerVerifiedSql(userId: string, host: string): string {
  return `EXISTS (SELECT 1 FROM domains vd
           WHERE vd.status = 'verified' AND vd.user_id = ${userId}
             AND (vd.domain = ${host} OR right(${host}, length(vd.domain) + 1) = '.' || vd.domain))`;
}

/** The same for a host_reputation row aliased `hr`: the account behind its scan. */
export const HOST_ROW_VERIFIED_SQL = `EXISTS (SELECT 1 FROM scan_history src
         WHERE src.id = hr.source_scan_id AND src.is_public = true
           AND ${ownerVerifiedSql("src.user_id", "hr.host")})`;

/**
 * Whether a token opens the cut-down report, as a `limited` column. A share
 * link is a hand-over to someone its owner picked and shows the whole scan,
 * unless it is also listed in the public directory. A badge is on a page
 * anyone can read, so either its owner or the scan's must have verified the
 * site. NULL (a URL with no readable host) reads as limited.
 */
export const SHARE_LIMITED_SQL = `(sh.share_publicly_listed IS TRUE
       AND ${ownerVerifiedSql("sh.user_id", hostOfUrlSql("sh.url"))} IS NOT TRUE) AS limited`;
export const BADGE_LIMITED_SQL = `NOT (${ownerVerifiedSql("sh.user_id", hostOfUrlSql("sh.url"))}
       OR ${ownerVerifiedSql("hb.user_id", hostOfUrlSql("sh.url"))}) AS limited`;

/** wholeScanSql for a query that reads scan_history without an alias. */
export const WHOLE_SCAN_SQL = wholeScanSql();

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
 * 'global' one follows anyone's, but only another account's whole scans
 * (wholeScanSql). Never a crawl's page row: it shares the crawl's URL and
 * timestamp but leaves out the DNS and TLS checks, so the badge could land on
 * a better grade than the site has. The caller selects its columns, may join
 * more tables after this, and adds `ORDER BY sh.scanned_at DESC LIMIT 1`.
 */
export const BADGE_SCAN_JOIN_SQL = `host_badges hb
       JOIN scan_history sh ON sh.url = hb.url
         AND (sh.user_id = hb.user_id OR (hb.scope = 'global' AND ${wholeScanSql("sh")}))
         AND ${PUBLISHABLE_SCAN_SQL}
         AND sh.crawl_parent_id IS NULL
         AND sh.status = 'completed'`;

/** The badge token filter, for the WHERE clause after BADGE_SCAN_JOIN_SQL. */
export const LIVE_BADGE_SQL = `hb.badge_token_hash = $1 AND hb.revoked_at IS NULL`;
