import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/database/db";
import { getClientIp } from "@/lib/api/request-utils";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import { parsePagination } from "@/lib/api/pagination";
import { requirePermission, logAction } from "@/lib/auth/authorization";
import { STAFF_PERMISSIONS } from "@/lib/auth/permissions-client";
import { getSession } from "@/lib/auth";
import { parseIdParam } from "@/lib/api/path-id";
import { escapeLikePattern } from "@/lib/utils/escape";

// Content moderation (purge cached host reputation, unlist/revoke public
// shares) -- gated by MODERATE_CONTENT so the content_manager and
// security_analyst specialist roles reach it, not just admin.
//
// Named for what it checks. It was called requireAdmin(), which is also the
// name of the real admin-tier gate this file does NOT use, so both call sites
// below read as admin-only while accepting two roles that sit well under
// admin. Its sibling blocked-data/route.ts keeps a local wrapper by that name
// and genuinely is admin-only, which is exactly how the pair misleads.
async function requireContentModerator() {
  return requirePermission(STAFF_PERMISSIONS.MODERATE_CONTENT);
}

/**
 * 401 for nobody signed in, 403 for a signed-in account that lacks
 * MODERATE_CONTENT, so a moderator's expired session and an ops account's
 * missing grant no longer read the same.
 */
async function refusal() {
  const signedIn = (await getSession()) !== null;
  return NextResponse.json(
    { error: signedIn ? "Forbidden" : "Unauthorized" },
    { status: signedIn ? 403 : 401 },
  );
}

/** Only a JSON number that is a positive INT4 names a scan: not true, null, "5" or 5.5. */
function scanIdOf(value: unknown): number | null {
  return typeof value === "number" ? parseIdParam(String(value)) : null;
}

/**
 * GET /api/v3/admin/content?type=hosts|shares&search=
 *
 * Browsable listings behind the two "delete by exact value" actions this
 * file's POST handler already had (purge_host, unlist_share, revoke_share) --
 * finding something to act on previously required already knowing its exact
 * host or scan id. type=hosts lists host_reputation (the public /host/
 * [hostname] cache); type=shares lists scan_history rows that have ever had
 * a share link (share_token IS NOT NULL), independent of whether that link
 * is still live or publicly listed -- see share_publicly_listed's own
 * instrumentation.ts comment for why that flag is a separate concept from
 * scan_history.is_public (the host_reputation feed, "hosts" above).
 */
export const GET = withErrorHandling(async (request: NextRequest) => {
  try {
    const user = await requireContentModerator();
    if (!user) return await refusal();

    const { searchParams } = new URL(request.url);
    const type = searchParams.get("type");
    const { page, limit, offset } = parsePagination(searchParams);
    // A substring to look for, with LIKE's own wildcards taken literally.
    const search = (searchParams.get("search") ?? "").trim().slice(0, 255);
    const like = search ? [`%${escapeLikePattern(search)}%`] : [];

    if (type === "hosts") {
      // perf: COUNT(*) scans the whole table whatever the sibling LIMIT is,
      // so awaiting it before the page query doubled the wall time of every
      // page load for no reason. The two are independent.
      //
      // host (the primary key) breaks ties after last_scanned_at, and sh.id
      // does the same for shares below, where every page of a crawl shares
      // one scanned_at: on the timestamp alone OFFSET pages drop or repeat.
      const [countRes, rowsRes] = await Promise.all([
        pool.query<{ count: string }>(
          `SELECT COUNT(*) FROM host_reputation
           ${search ? "WHERE host ILIKE $1 ESCAPE '\\'" : ""}`,
          like,
        ),
        pool.query(
          `SELECT host, danger_score, severity_counts, last_scanned_at, source_scan_id, auto_tags
           FROM host_reputation
           ${search ? "WHERE host ILIKE $3 ESCAPE '\\'" : ""}
           ORDER BY last_scanned_at DESC, host
           LIMIT $1 OFFSET $2`,
          [limit, offset, ...like],
        ),
      ]);
      const total = parseInt(countRes.rows[0]?.count || "0", 10);
      return NextResponse.json({
        hosts: rowsRes.rows,
        page,
        totalPages: Math.max(1, Math.ceil(total / limit)),
        total,
      });
    }

    if (type === "shares") {
      // See the hosts branch above: count and page run together.
      const [countRes, rowsRes] = await Promise.all([
        pool.query<{ count: string }>(
          `SELECT COUNT(*)
           FROM scan_history sh
           LEFT JOIN users u ON sh.user_id = u.id
          WHERE sh.share_token IS NOT NULL
          ${search ? "AND (sh.url ILIKE $1 ESCAPE '\\' OR u.email ILIKE $1 ESCAPE '\\')" : ""}`,
          like,
        ),
        pool.query(
          `SELECT sh.id, sh.url, sh.scanned_at, sh.findings_count,
                sh.share_publicly_listed, sh.share_expires_at,
                u.email as user_email
           FROM scan_history sh
           LEFT JOIN users u ON sh.user_id = u.id
          WHERE sh.share_token IS NOT NULL
          ${search ? "AND (sh.url ILIKE $3 ESCAPE '\\' OR u.email ILIKE $3 ESCAPE '\\')" : ""}
          ORDER BY sh.scanned_at DESC, sh.id DESC
          LIMIT $1 OFFSET $2`,
          [limit, offset, ...like],
        ),
      ]);
      const total = parseInt(countRes.rows[0]?.count || "0", 10);
      return NextResponse.json({
        shares: rowsRes.rows,
        page,
        totalPages: Math.max(1, Math.ceil(total / limit)),
        total,
      });
    }

    return NextResponse.json(
      { error: "type must be 'hosts' or 'shares'" },
      { status: 400 },
    );
  } catch (error) {
    console.error("[Admin Content] Error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
});

export const POST = withErrorHandling(async (request: NextRequest) => {
  try {
    const user = await requireContentModerator();
    if (!user) return await refusal();

    const ip = await getClientIp();
    const parsed = await readJsonObject(request);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const { action } = body;

    switch (action) {
      case "purge_host": {
        const host = String(body.host || "")
          .trim()
          .toLowerCase();
        if (!host) {
          return NextResponse.json({ error: "Missing host" }, { status: 400 });
        }
        const result = await pool.query(
          `DELETE FROM host_reputation WHERE host = $1 RETURNING host`,
          [host],
        );
        const deleted = (result.rowCount ?? 0) > 0;
        await logAction(
          user.id,
          null,
          "purge_host_reputation",
          `Purged cached host reputation for "${host}".`,
          ip,
        );
        return NextResponse.json({ success: true, deleted, host });
      }

      // Removes the scan from the public directory (app/public-scans) while
      // leaving the share link itself live -- someone with the link can
      // still open it, it just stops appearing in the browsable list.
      case "unlist_share": {
        const scanId = scanIdOf(body.scanId);
        if (scanId === null) {
          return NextResponse.json(
            { error: "scanId must be a positive whole number" },
            { status: 400 },
          );
        }
        const result = await pool.query(
          `UPDATE scan_history SET share_publicly_listed = false
             WHERE id = $1 AND share_token IS NOT NULL
             RETURNING id, url`,
          [scanId],
        );
        const row = result.rows[0];
        if (!row) {
          return NextResponse.json(
            { error: "Share not found" },
            { status: 404 },
          );
        }
        await logAction(
          user.id,
          null,
          "unlist_public_share",
          `Removed scan #${scanId} (${row.url}) from the public scans directory.`,
          ip,
        );
        return NextResponse.json({ success: true });
      }

      // Fully revokes the link: anyone holding the URL gets the same
      // "not found" GET /api/v3/shared/[token] already returns for an
      // expired share -- share_token is cleared, not just the listing flag.
      case "revoke_share": {
        const scanId = scanIdOf(body.scanId);
        if (scanId === null) {
          return NextResponse.json(
            { error: "scanId must be a positive whole number" },
            { status: 400 },
          );
        }
        const result = await pool.query(
          `UPDATE scan_history
             SET share_token = NULL, share_publicly_listed = false, share_expires_at = NULL
             WHERE id = $1 AND share_token IS NOT NULL
             RETURNING id, url`,
          [scanId],
        );
        const row = result.rows[0];
        if (!row) {
          return NextResponse.json(
            { error: "Share not found" },
            { status: 404 },
          );
        }
        await logAction(
          user.id,
          null,
          "revoke_public_share",
          `Revoked the share link for scan #${scanId} (${row.url}).`,
          ip,
        );
        return NextResponse.json({ success: true });
      }

      default:
        return NextResponse.json({ error: "Invalid action" }, { status: 400 });
    }
  } catch (error) {
    console.error("[Admin Content] Error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
});
