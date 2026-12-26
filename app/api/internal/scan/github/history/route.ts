import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/api/api-utils";
import { getSession } from "@/lib/auth";
import pool from "@/lib/database/db";
import { purgeRepoScans } from "@/lib/admin/purge-user-scans";
import { visibleHistoryDays } from "@/lib/billing/plan-limits";

/**
 * The AI review coverage a repo scan stored in result_meta. v4's Scan is
 * closed and does not carry these, so a scan reopened from the timeline would
 * lose the "AI review covered 3 of 9 files" notice and read as a complete
 * review. The timeline rows carry them instead, by name: result_meta also
 * holds the owner's check overrides, which are not a client's business.
 */
const AI_REVIEW_META_KEYS = [
  "filesScanned",
  "aiReviewSkipped",
  "aiReviewKeyUnreadable",
  "aiReviewDisabled",
  "aiReviewStoppedAtBudget",
  "aiReviewStoppedAtRunCap",
  "aiReviewCoverage",
] as const;

function aiReviewOf(resultMeta: unknown): Record<string, unknown> {
  const meta =
    resultMeta && typeof resultMeta === "object"
      ? (resultMeta as Record<string, unknown>)
      : {};
  const out: Record<string, unknown> = {};
  for (const key of AI_REVIEW_META_KEYS) {
    if (meta[key] !== undefined) out[key] = meta[key];
  }
  return out;
}

/**
 * GitHub repo scan history -- deliberately separate from GET /api/v3/history
 * (see that route's exclusion of scan_type = 'github'). This is the backing
 * data for app/repos: past scans of a repo you connected, not mixed into
 * the URL-scan history list.
 *
 * Two shapes depending on whether `repo` is given:
 *   - No `repo`: one row per repo (the latest scan + a total count), for
 *     the repo list view's "last scanned" glance.
 *   - `repo=<owner/name>`: every past scan of that one repo, newest first,
 *     for the per-repo timeline view.
 *
 * Session-only, same as POST /api/v3/scan/github -- no API-key path for
 * this feature yet.
 */
export const GET = withErrorHandling(async (request: NextRequest) => {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const repo = request.nextUrl.searchParams.get("repo")?.trim() || null;

  try {
    const retentionDays = await visibleHistoryDays(session.userId);
    const hasWindow = retentionDays > 0;

    if (repo) {
      const result = await pool.query(
        hasWindow
          ? `SELECT id, public_id, summary, findings_count, duration, scanned_at, result_meta
             FROM scan_history
             WHERE user_id = $1 AND scan_type = 'github' AND url = $2
               AND scanned_at > NOW() - ($3 * INTERVAL '1 day')
             ORDER BY scanned_at DESC
             LIMIT 100`
          : `SELECT id, public_id, summary, findings_count, duration, scanned_at, result_meta
             FROM scan_history
             WHERE user_id = $1 AND scan_type = 'github' AND url = $2
             ORDER BY scanned_at DESC
             LIMIT 100`,
        hasWindow
          ? [session.userId, repo, Math.floor(retentionDays)]
          : [session.userId, repo],
      );
      const scans = result.rows.map((row) => ({
        id: row.id,
        // The id v4 calls a scan by; the numeric id above stays the row key.
        public_id: row.public_id ?? null,
        summary: row.summary,
        findingsCount: row.findings_count,
        duration: row.duration,
        scannedAt: row.scanned_at,
        aiReview: aiReviewOf(row.result_meta),
      }));
      return NextResponse.json({ scans });
    }

    // Grouped view: latest scan per repo plus how many scans it has on
    // record. ROW_NUMBER/COUNT window functions rather than N queries, one
    // per selected repo.
    const result = await pool.query(
      hasWindow
        ? `WITH ranked AS (
             SELECT id, public_id, url, summary, findings_count, duration, scanned_at,
                    COUNT(*) OVER (PARTITION BY url) AS scan_count,
                    ROW_NUMBER() OVER (PARTITION BY url ORDER BY scanned_at DESC) AS rn
             FROM scan_history
             WHERE user_id = $1 AND scan_type = 'github'
               AND scanned_at > NOW() - ($2 * INTERVAL '1 day')
           )
           SELECT id, public_id, url, summary, findings_count, duration, scanned_at, scan_count
           FROM ranked WHERE rn = 1
           ORDER BY scanned_at DESC`
        : `WITH ranked AS (
             SELECT id, public_id, url, summary, findings_count, duration, scanned_at,
                    COUNT(*) OVER (PARTITION BY url) AS scan_count,
                    ROW_NUMBER() OVER (PARTITION BY url ORDER BY scanned_at DESC) AS rn
             FROM scan_history
             WHERE user_id = $1 AND scan_type = 'github'
           )
           SELECT id, public_id, url, summary, findings_count, duration, scanned_at, scan_count
           FROM ranked WHERE rn = 1
           ORDER BY scanned_at DESC`,
      hasWindow
        ? [session.userId, Math.floor(retentionDays)]
        : [session.userId],
    );
    const summaries = result.rows.map((row) => ({
      repo: row.url,
      lastScan: {
        id: row.id,
        public_id: row.public_id ?? null,
        summary: row.summary,
        findingsCount: row.findings_count,
        duration: row.duration,
        scannedAt: row.scanned_at,
      },
      scanCount: Number(row.scan_count),
    }));
    return NextResponse.json({ summaries });
  } catch (error) {
    console.error("GitHub repo scan history error:", error);
    return NextResponse.json(
      { error: "Failed to load repo scan history." },
      { status: 500 },
    );
  }
});

/** As many as the list on /repos can hold (account/github/repos). */
const MAX_REPOS = 300;

/**
 * DELETE { repos: ["owner/name"] }: every scan of those repos, for a repo taken
 * off the list on /repos. "Clear history" leaves repo scans alone, so this is
 * the way to be rid of them.
 */
export const DELETE = withErrorHandling(async (request: NextRequest) => {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as {
    repos?: unknown;
  } | null;
  const repos = body?.repos;
  if (
    !Array.isArray(repos) ||
    repos.length === 0 ||
    repos.length > MAX_REPOS ||
    !repos.every((repo) => typeof repo === "string" && repo !== "")
  ) {
    return NextResponse.json(
      { error: `repos must be a list of 1 to ${MAX_REPOS} repo names.` },
      { status: 400 },
    );
  }

  const { scans } = await purgeRepoScans(session.userId, repos);
  return NextResponse.json({ success: true, deleted: scans });
});
