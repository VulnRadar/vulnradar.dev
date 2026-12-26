import { NextResponse } from "next/server";
import type { ScanHistoryRow } from "@/lib/history/resolve-scan";
import { readScanScreenshot } from "@/lib/scanner/page-screenshot";
import { getScanResourceAccess } from "@/lib/teams/scan-teams";

/**
 * The stored picture of a scan, or null when there is none or the caller may
 * not see the scan: a public scan is anyone's to look at, a private one its
 * owner's and the teams' it is shared with.
 */
export async function scanScreenshot(
  scan: ScanHistoryRow,
  userId: number | null,
): Promise<NextResponse | null> {
  const mayRead =
    scan.is_public === true ||
    (userId !== null && (await getScanResourceAccess(userId, scan)).canRead);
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
