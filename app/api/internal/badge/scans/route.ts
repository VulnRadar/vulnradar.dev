import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import pool from "@/lib/database/db";
import { withErrorHandling } from "@/lib/api/api-utils";

const BADGE_SCANS_MAX = 50;

export const GET = withErrorHandling(async () => {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // One row per unique URL, not one row per scan: a badge is keyed to a
  // URL (see app/api/v3/badge/site/route.ts), so re-scanning a URL that
  // already has an entry here should move it to the top with the new
  // scanned_at, not add a second, separate row for what's still the same
  // badge/token. DISTINCT ON (sh.url) picks the single newest scan per URL
  // (its own ORDER BY requires sh.url first, then scanned_at DESC to pick
  // "newest"); the outer query re-sorts that deduped set by recency for
  // display. Includes share_token if it exists, plus site_badge_token: the
  // stable, auto-updating badge token already issued for this URL (if any),
  // so the badge page can show "you already have a badge for this" instead
  // of offering to create a second, redundant one.
  //
  // The newest COMPLETED scan, not the newest row: a rescan that is still
  // pending, or that failed, has empty findings, and the builder rates each
  // row from them, so it labelled the URL "Clean" while its real latest result
  // had criticals. This matches what the badge image itself resolves to
  // (app/api/badge/[token] reads the latest completed scan of the URL), a
  // crawl's page rows left out there and here: they are not whole scans.
  // A badge is for a site, so a repo scan is only listed when it already has
  // one, which its owner has to be able to turn off.
  const result = await pool.query(
    `SELECT * FROM (
       SELECT DISTINCT ON (sh.url)
              sh.id, sh.url, sh.share_token, sh.findings_count, sh.scanned_at, sh.summary, sh.findings,
              hb.badge_token AS site_badge_token, hb.scope AS site_badge_scope
       FROM scan_history sh
       LEFT JOIN host_badges hb
         ON hb.user_id = sh.user_id AND hb.url = sh.url AND hb.revoked_at IS NULL
       WHERE sh.user_id = $1 AND sh.status = 'completed'
         AND sh.crawl_parent_id IS NULL
         AND (sh.scan_type IS DISTINCT FROM 'github' OR hb.badge_token IS NOT NULL)
       ORDER BY sh.url, sh.scanned_at DESC
     ) latest_per_url
     ORDER BY scanned_at DESC
     LIMIT $2`,
    // One past the cap, so `truncated` tells "exactly the cap" from "more".
    [session.userId, BADGE_SCANS_MAX + 1],
  );

  const scans = result.rows.slice(0, BADGE_SCANS_MAX).map((row) => ({
    id: row.id,
    url: row.url,
    share_token: row.share_token,
    site_badge_token: row.site_badge_token,
    site_badge_scope: row.site_badge_scope,
    findings_count: row.findings_count,
    scanned_at: row.scanned_at,
    summary:
      typeof row.summary === "string" ? JSON.parse(row.summary) : row.summary,
    findings:
      typeof row.findings === "string"
        ? JSON.parse(row.findings)
        : row.findings || [],
  }));

  // Named envelope, like every other collection route. A bare array leaves
  // nowhere to put a total or a cursor later without breaking callers.
  return NextResponse.json({
    scans,
    limit: BADGE_SCANS_MAX,
    truncated: result.rows.length > BADGE_SCANS_MAX,
  });
});
