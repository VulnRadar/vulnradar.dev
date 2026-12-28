import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/api/api-utils";
import { createHash } from "node:crypto";
import pool from "@/lib/database/db";
import { readScanScreenshot } from "@/lib/scanner/page-screenshot";
import {
  BADGE_LIMITED_SQL,
  BADGE_SCAN_JOIN_SQL,
  LIVE_BADGE_SQL,
  LIVE_SHARE_LINK_SQL,
  SHARE_LIMITED_SQL,
} from "@/lib/shared/publishable-scan-sql";

/**
 * GET /api/v3/shared/[token]/screenshot
 *
 * Serves the opt-in page screenshot bytes for a scan reached through a share
 * link, so the shared report page (app/shared/[token]/page.tsx) can render
 * the screenshot right where it already renders that scan's findings.
 *
 * The token is resolved to a scan id exactly the way the shared DATA route
 * (app/api/v3/shared/[token]/route.ts) resolves it -- the per-scan snapshot
 * token first, then the auto-updating host_badges token (only ever to a
 * public scan that did not run behind a login). The screenshot is therefore
 * visible only where the token already exposes the scan's findings; there is
 * no additional exposure. A private-but-shared scan's screenshot loads here
 * (unlike the public /scan/screenshot route, which gates on is_public),
 * because holding the share token is already proof of access to this scan.
 */
export const GET = withErrorHandling(
  async (
    _request: NextRequest,
    { params }: { params: Promise<{ token: string }> },
  ) => {
    const { token } = await params;
    if (!token || token.length !== 64) {
      return NextResponse.json(
        { error: "Invalid share link" },
        { status: 400 },
      );
    }

    const tokenHash = createHash("sha256").update(token).digest("hex");

    // Per-scan share token first (matches the data route's primary lookup:
    // an expired link is excluded, never served).
    let result = await pool.query<{ id: number; limited: boolean | null }>(
      `SELECT sh.id, ${SHARE_LIMITED_SQL}
     FROM scan_history sh
     WHERE ${LIVE_SHARE_LINK_SQL}
     LIMIT 1`,
      [tokenHash],
    );

    // Auto-updating host_badges token fallback, the same join as the data
    // route: only ever a publishable scan, the owner's own included.
    if (result.rows.length === 0) {
      result = await pool.query<{ id: number; limited: boolean | null }>(
        `SELECT sh.id, ${BADGE_LIMITED_SQL}
       FROM ${BADGE_SCAN_JOIN_SQL}
       WHERE ${LIVE_BADGE_SQL}
       ORDER BY sh.scanned_at DESC
       LIMIT 1`,
        [tokenHash],
      );
    }

    // A picture of the page can show anything on it, so the cut-down report has
    // none (lib/shared/stranger-view.ts).
    const scanId = result.rows[0]?.id;
    if (!scanId || result.rows[0].limited !== false) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const shot = await readScanScreenshot(scanId);
    if (!shot) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    return new NextResponse(shot.data, {
      headers: {
        "Content-Type": shot.contentType,
        "Cache-Control": "private, max-age=3600",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
);
