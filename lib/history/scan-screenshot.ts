import { NextResponse } from "next/server";
import pool from "@/lib/database/db";
import { hostOfUrlSql } from "@/lib/database/sql-fragments";
import type { ScanHistoryRow } from "@/lib/history/resolve-scan";
import { readScanScreenshot } from "@/lib/scanner/page-screenshot";
import { ownerVerifiedSql } from "@/lib/shared/publishable-scan-sql";
import { getScanResourceAccess } from "@/lib/teams/scan-teams";

/** A picture of the page can show anything on it, so a stranger needs a verified site. */
async function strangerMayRead(scan: ScanHistoryRow): Promise<boolean> {
  if (scan.is_public !== true) return false;
  const res = await pool.query<{ ok: boolean }>(
    `SELECT ${ownerVerifiedSql("$1::int", hostOfUrlSql("$2::text"))} AS ok`,
    [scan.user_id, scan.url],
  );
  return res.rows[0]?.ok === true;
}

/**
 * The stored picture of a scan, or null when there is none or the caller may
 * not see the scan: its owner and the teams it is shared with, and anyone when
 * it is a public scan of a site its owner verified.
 */
export async function scanScreenshot(
  scan: ScanHistoryRow,
  userId: number | null,
): Promise<NextResponse | null> {
  const mayRead =
    (userId !== null && (await getScanResourceAccess(userId, scan)).canRead) ||
    (await strangerMayRead(scan));
  if (!mayRead) return null;

  const shot = await readScanScreenshot(scan.id);
  if (!shot) return null;

  return new NextResponse(shot.data, {
    headers: {
      "Content-Type": shot.contentType,
      // The image never changes for a given scan id, so it's safe to cache.
      // Kept private: a public scan's screenshot could turn private later
      // (the owner toggles visibility), and a shared CDN copy must not
      // outlive that.
      "Cache-Control": "private, max-age=3600",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
