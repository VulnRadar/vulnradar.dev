/**
 * Resolves whether a NEW share link should be listed in the public,
 * unauthenticated /public-scans directory.
 *
 * Separate from lib/scanner/scan-privacy.ts's resolveScanIsPublic, which
 * gates scan_history.is_public (the per-host cache at /host/[hostname]).
 * This one decides scan_history.share_publicly_listed, which gates
 * GET /api/internal/public-scans and the /public-scans page.
 *
 * Called from app/api/internal/history/[id]/share/route.ts's POST handler,
 * only when a share link is genuinely NEW. An existing share's listing only
 * changes through an explicit publiclyListed or the per-share toggle.
 *
 * A share is a private link. It is listed only when the request explicitly
 * says publiclyListed: true. The account column
 * users.share_publicly_listed_by_default is deliberately NOT read here:
 * accounts created before the default flipped still store true, and a stored
 * value nobody chose must never publish a scan. The column is kept only so
 * old rows and the profile setting keep working; it has no effect on listing.
 */
export function resolveSharePubliclyListed(
  requestedPubliclyListed: boolean | undefined,
): boolean {
  return requestedPubliclyListed === true;
}
