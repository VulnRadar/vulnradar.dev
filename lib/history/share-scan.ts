import crypto from "crypto";
import { NextResponse } from "next/server";
import pool from "@/lib/database/db";
import { resolveScanRow } from "@/lib/history/resolve-scan";
import { resolveSharePubliclyListed } from "@/lib/scanner/share-privacy";
import { getScanResourceAccess } from "@/lib/teams/scan-teams";

/** Share links may expire in 7, 30, or 90 days, or never (the default,
 *  unchanged from before this field existed). */
const ALLOWED_EXPIRY_DAYS = new Set([7, 30, 90]);

/** Resolve the request body's `expiresInDays` into an ISO expiry timestamp.
 *  Returns `undefined` when the field is absent entirely -- distinct from
 *  `null`, which means "explicitly never expires" -- so a caller that omits
 *  it (e.g. the existing one-click "Share this scan" action) leaves
 *  whatever expiry is already stored untouched instead of silently
 *  resetting it. Throws a plain string message for an invalid value; the
 *  caller turns that into a 400. */
function resolveExpiresAt(
  body: Record<string, unknown>,
): string | null | undefined {
  if (!("expiresInDays" in body)) return undefined;
  const raw = body.expiresInDays;
  if (raw === null || raw === "never") return null;
  const days = Number(raw);
  if (!ALLOWED_EXPIRY_DAYS.has(days)) {
    throw new Error("expiresInDays must be 7, 30, 90, or null");
  }
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

/** Make a scan's share link, or change the one it has. */
export async function shareScan(
  userId: number,
  id: string,
  body: Record<string, unknown>,
): Promise<NextResponse> {
  let expiresAt: string | null | undefined;
  try {
    expiresAt = resolveExpiresAt(body);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid expiresInDays" },
      { status: 400 },
    );
  }
  // Optional per-share override for the Public Scans directory listing,
  // resolved below (only for a genuinely new share) via
  // resolveSharePubliclyListed. Absent means not listed.
  const requestedPubliclyListed = body.publiclyListed;
  if (
    requestedPubliclyListed !== undefined &&
    typeof requestedPubliclyListed !== "boolean"
  ) {
    return NextResponse.json(
      { error: "publiclyListed must be a boolean" },
      { status: 400 },
    );
  }

  // Get the scan (by opaque public_id, or a legacy numeric id).
  const scan = await resolveScanRow(id);

  if (!scan) {
    return NextResponse.json({ error: "Scan not found" }, { status: 404 });
  }

  // Publishing a share link puts the scan on the internet (and, when the
  // owner ticks it, in the public directory) under its owner's name, so it
  // is the owner's call alone. A teammate who can manage the scan used to be
  // able to do it (sec-authz-2). Anyone without write access still gets the
  // same 404 as a missing id; only a teammate who already manages the scan
  // learns why.
  if (scan.user_id !== userId) {
    const access = await getScanResourceAccess(userId, scan);
    if (!access.canWrite) {
      return NextResponse.json({ error: "Scan not found" }, { status: 404 });
    }
    return NextResponse.json(
      { error: "Only the scan's owner can share it." },
      { status: 403 },
    );
  }

  // An unfinished or failed scan has no findings, and a link to it would
  // publish that emptiness as a clean report (bug-api-6).
  if (scan.status !== "completed") {
    return NextResponse.json(
      { error: "Only a finished scan can be shared." },
      { status: 409 },
    );
  }

  const isExpired = Boolean(
    scan.share_expires_at && new Date(scan.share_expires_at) <= new Date(),
  );

  // If already has a live (non-expired) share token, keep it -- only the
  // expiry may need updating, and only when the caller actually asked to
  // change it.
  if (scan.share_token && !isExpired) {
    // publiclyListed used to be validated at the top of this handler and then
    // silently dropped here, applied only when creating a genuinely new share.
    // Apply it, so a caller that sends it on an existing live share gets what
    // it asked for instead of a success response reporting the old value.
    //
    // Only an explicit boolean counts. An omitted field keeps the share's
    // current listing, so pressing Share again never changes a per-share
    // choice the owner made through PUT .../share/publicly-listed.
    const nextPubliclyListed =
      typeof requestedPubliclyListed === "boolean"
        ? requestedPubliclyListed
        : scan.share_publicly_listed;
    // expiresAt: undefined means "not sent, leave it alone"; null means
    // "explicitly never expires" and must actually be written. Two statements
    // rather than one COALESCE, which would swallow the explicit null.
    if (expiresAt !== undefined) {
      await pool.query(
        "UPDATE scan_history SET share_expires_at = $1 WHERE id = $2",
        [expiresAt, scan.id],
      );
    }
    if (nextPubliclyListed !== scan.share_publicly_listed) {
      await pool.query(
        "UPDATE scan_history SET share_publicly_listed = $1 WHERE id = $2",
        [nextPubliclyListed, scan.id],
      );
    }
    return NextResponse.json({
      token: scan.share_token,
      expiresAt:
        expiresAt !== undefined ? expiresAt : (scan.share_expires_at ?? null),
      publiclyListed: nextPubliclyListed,
    });
  }

  // Generate a new share token: either there wasn't one yet, or the
  // previous one expired -- a lapsed link should not keep coming back from
  // "Share", it should be replaced with a fresh one.
  const token = crypto.randomBytes(32).toString("hex");
  const finalExpiresAt = expiresAt !== undefined ? expiresAt : null;

  // Public Scans directory: decided exactly once, right here, for a
  // genuinely new share, and only listed when the request asks for it.
  const publiclyListed = resolveSharePubliclyListed(
    typeof requestedPubliclyListed === "boolean"
      ? requestedPubliclyListed
      : undefined,
  );

  await pool.query(
    "UPDATE scan_history SET share_token = $1, share_expires_at = $2, share_publicly_listed = $3 WHERE id = $4",
    [token, finalExpiresAt, publiclyListed, scan.id],
  );

  return NextResponse.json({
    token,
    expiresAt: finalExpiresAt,
    publiclyListed,
  });
}

/** Take a scan's share link away. */
export async function unshareScan(
  userId: number,
  id: string,
): Promise<NextResponse> {
  // Get the scan to check ownership (by opaque public_id, or a legacy id).
  const scan = await resolveScanRow(id);

  if (!scan) {
    return NextResponse.json({ error: "Scan not found" }, { status: 404 });
  }

  // Revoking a share link is a write action, scoped to the teams the scan is
  // shared with (owner-only for a personal scan). See shareScan above.
  if (scan.user_id !== userId) {
    const access = await getScanResourceAccess(userId, scan);
    if (!access.canWrite) {
      return NextResponse.json({ error: "Scan not found" }, { status: 404 });
    }
  }

  await pool.query("UPDATE scan_history SET share_token = NULL WHERE id = $1", [
    scan.id,
  ]);

  return NextResponse.json({ success: true });
}
