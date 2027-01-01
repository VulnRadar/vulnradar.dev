import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import pool from "@/lib/database/db";
import { ApiResponse, withErrorHandling } from "@/lib/api/api-utils";
import { findOwnedScan, parseScanRef } from "@/lib/history/scan-ref";
import { resolveBadge } from "@/lib/badge/resolve";
import {
  isBadgeScope,
  issueSiteBadge,
  presetName,
  revokeSiteBadge,
  setBadgeOptions,
  setBadgeScope,
  storedOptions,
} from "@/lib/badge/site-badges";
import { renderLegacyBadgeFor } from "@/lib/badge/svg";

/**
 * The caller's own live badge for `url`, with what its image shows right now:
 * the same resolveBadge the public image calls, so the builder's preview and
 * the embed describe the same scan. `preview` is null when no publishable
 * scan resolves, where the image draws Link Expired. `legacySvg` is the
 * original badge for that scan, drawn here with the image route's own call so
 * its date is in the server's zone like the embed's, not the browser's.
 */
export const GET = withErrorHandling(async (req: NextRequest) => {
  const session = await getSession();
  if (!session?.userId) return ApiResponse.unauthorized();

  const url = new URL(req.url).searchParams.get("url");
  if (!url) {
    return NextResponse.json({ error: "Invalid url" }, { status: 400 });
  }

  const badge = await pool.query<{
    badge_token_hash: string;
    scope: string;
    options: unknown;
  }>(
    `SELECT badge_token_hash, scope, options FROM host_badges
     WHERE user_id = $1 AND url = $2 AND revoked_at IS NULL`,
    [session.userId, url],
  );
  if (badge.rows.length === 0) {
    return NextResponse.json({ error: "Badge not found" }, { status: 404 });
  }

  const row = badge.rows[0];
  const options = storedOptions(row.options);
  const resolved = await resolveBadge(row.badge_token_hash, {
    preview: true,
  });
  return NextResponse.json({
    scope: row.scope,
    options,
    preset: presetName(options),
    preview:
      resolved.kind === "ok"
        ? {
            data: resolved.data,
            scoreVersion: resolved.scoreVersion,
            legacySvg: renderLegacyBadgeFor(resolved.data),
          }
        : null,
  });
});

/**
 * Create (or return the already-issued) auto-updating badge token for one
 * of the caller's own scans' URL. Idempotent by (user_id, url): calling
 * this twice for the same URL returns the SAME token, so the embed code a
 * user pastes into their README/site never needs to change again -- the
 * image route always resolves it against whichever scan of that URL ran
 * most recently, by date (see app/api/badge/[token]/route.ts).
 *
 * The scan is named by `scanId`, either spelling: the 32 character public id
 * History lists, or the legacy numeric id. A page that only holds the public id
 * must not have to ask for the numeric one first.
 */
export const POST = withErrorHandling(async (req: NextRequest) => {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => ({}));
  const scanRef = parseScanRef((body as Record<string, unknown>)?.scanId);
  if (!scanRef) {
    return NextResponse.json({ error: "Invalid scanId" }, { status: 400 });
  }

  const scan = await findOwnedScan(scanRef, session.userId);
  if (!scan) {
    return NextResponse.json({ error: "Scan not found" }, { status: 404 });
  }
  const { url } = scan;

  const { token } = await issueSiteBadge(session.userId, url);
  return NextResponse.json({ token, url });
});

// PATCH { url, options } saves what the badge shows (patchOptions below).
// PATCH { url, scope } toggles a badge's scope. 'user' (the default) only ever resolves
// to the badge owner's own scans of that URL; 'global' resolves to whichever
// completed scan of that URL is newest, by anyone. Either scope only ever
// lands on a public scan that did not run behind a login -- see
// lib/shared/publishable-scan-sql.ts, which every badge reader joins through.
// Owner-toggleable at any time so someone who turns it on can turn it back
// off without regenerating the token or touching their embed code.
export const PATCH = withErrorHandling(async (req: NextRequest) => {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const raw: unknown = await req.json().catch(() => ({}));
  const body = (raw && typeof raw === "object" ? raw : {}) as Record<
    string,
    unknown
  >;
  const url = String(body.url ?? "");
  const scope = body.scope;
  if (!url) {
    return NextResponse.json({ error: "Invalid url" }, { status: 400 });
  }
  if ("options" in body) {
    if ("scope" in body) {
      return NextResponse.json(
        { error: "Send scope or options, not both" },
        { status: 400 },
      );
    }
    return patchOptions(session.userId, url, body.options);
  }
  if (!isBadgeScope(scope)) {
    return NextResponse.json({ error: "Invalid scope" }, { status: 400 });
  }

  if (!(await setBadgeScope(session.userId, url, scope))) {
    return NextResponse.json({ error: "Badge not found" }, { status: 404 });
  }

  return NextResponse.json({ scope });
});

const OPTION_STATUS = { plan: 403, invalid: 400, missing: 404 } as const;

async function patchOptions(
  userId: number,
  url: string,
  input: unknown,
): Promise<NextResponse> {
  const saved = await setBadgeOptions(userId, url, input);
  if (!saved.ok) {
    return NextResponse.json(
      { error: saved.error },
      { status: OPTION_STATUS[saved.reason] },
    );
  }
  return NextResponse.json({
    options: saved.options,
    preset: presetName(saved.options),
  });
}

// DELETE to revoke an auto-updating badge (stops the token from resolving;
// does not touch the underlying scan history).
export const DELETE = withErrorHandling(async (req: NextRequest) => {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = new URL(req.url);
  const scanRef = parseScanRef(url.searchParams.get("scanId"));
  if (!scanRef) {
    return NextResponse.json({ error: "Invalid scanId" }, { status: 400 });
  }

  const scan = await findOwnedScan(scanRef, session.userId);
  if (!scan) {
    return NextResponse.json({ error: "Scan not found" }, { status: 404 });
  }

  await revokeSiteBadge(session.userId, scan.url);

  return NextResponse.json({ success: true });
});
