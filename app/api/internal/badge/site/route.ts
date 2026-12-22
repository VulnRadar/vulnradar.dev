import { NextRequest, NextResponse } from "next/server";
import {
  planFeatureMessage,
  userHasPlanFeature,
} from "@/lib/billing/plan-limits";
import crypto from "crypto";
import { getSession } from "@/lib/auth";
import pool from "@/lib/database/db";
import { ApiResponse } from "@/lib/api/api-utils";
import { findOwnedScan, parseScanRef } from "@/lib/history/scan-ref";
import { emitAuditEvent } from "@/lib/audit/record";
import {
  BADGE_PRESETS,
  DEFAULT_BADGE_PRESET,
  parseBadgeOptions,
  presetOf,
  type BadgeOptions,
} from "@/lib/badge/options";
import { hostOf, resolveBadge } from "@/lib/badge/resolve";
import { renderLegacyBadgeFor } from "@/lib/badge/svg";

/** Stored options as the API answers them: null for the legacy badge. */
function storedOptions(raw: unknown): BadgeOptions | null {
  if (raw == null) return null;
  const parsed = parseBadgeOptions(raw);
  return parsed.ok ? parsed.options : null;
}

const presetName = (options: BadgeOptions | null) =>
  options ? presetOf(options) : null;

/**
 * The caller's own live badge for `url`, with what its image shows right now:
 * the same resolveBadge the public image calls, so the builder's preview and
 * the embed describe the same scan. `preview` is null when no publishable
 * scan resolves, where the image draws Link Expired. `legacySvg` is the
 * original badge for that scan, drawn here with the image route's own call so
 * its date is in the server's zone like the embed's, not the browser's.
 */
export async function GET(req: NextRequest) {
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
  const resolved = await resolveBadge(row.badge_token_hash);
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
}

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
export async function POST(req: NextRequest) {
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

  const existing = await pool.query<{ badge_token: string }>(
    `SELECT badge_token FROM host_badges
     WHERE user_id = $1 AND url = $2 AND revoked_at IS NULL`,
    [session.userId, url],
  );
  if (existing.rows.length > 0) {
    return NextResponse.json({ token: existing.rows[0].badge_token, url });
  }

  // A new badge starts on the grade and date preset (decision B1); only
  // badges issued before options existed draw the legacy bytes. Re-issuing a
  // turned-off badge keeps whatever options it had (decision B9), so the
  // conflict branch leaves the column alone.
  const token = crypto.randomBytes(32).toString("hex");
  await pool.query(
    `INSERT INTO host_badges (user_id, url, badge_token, options)
     VALUES ($1, $2, $3, $4::jsonb)
     ON CONFLICT (user_id, url) DO UPDATE SET
       badge_token = EXCLUDED.badge_token,
       revoked_at = NULL,
       created_at = NOW()`,
    [
      session.userId,
      url,
      token,
      JSON.stringify(BADGE_PRESETS[DEFAULT_BADGE_PRESET]),
    ],
  );

  return NextResponse.json({ token, url });
}

// PATCH { url, options } saves what the badge shows (patchOptions below).
// PATCH { url, scope } toggles a badge's scope. 'user' (the default) only ever resolves
// to the badge owner's own scans of that URL; 'global' resolves to whichever
// completed scan of that URL is newest, by anyone. Either scope only ever
// lands on a public scan that did not run behind a login -- see
// lib/shared/publishable-scan-sql.ts, which every badge reader joins through.
// Owner-toggleable at any time so someone who turns it on can turn it back
// off without regenerating the token or touching their embed code.
export async function PATCH(req: NextRequest) {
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
  if (scope !== "user" && scope !== "global") {
    return NextResponse.json({ error: "Invalid scope" }, { status: 400 });
  }

  const result = await pool.query<{ scope: string }>(
    `UPDATE host_badges SET scope = $1
     WHERE user_id = $2 AND url = $3 AND revoked_at IS NULL
     RETURNING scope`,
    [scope, session.userId, url],
  );
  if (result.rows.length === 0) {
    return NextResponse.json({ error: "Badge not found" }, { status: 404 });
  }

  return NextResponse.json({ scope: result.rows[0].scope });
}

/**
 * Save what the badge shows: a full option set (parsed, so only allow-listed
 * values are ever stored) or null for the legacy badge. The embed URL does not
 * change; the image picks the new look up within its cache lifetime.
 */
async function patchOptions(
  userId: number,
  url: string,
  input: unknown,
): Promise<NextResponse> {
  let next: BadgeOptions | null = null;
  if (input !== null) {
    // The builder is a Pro feature from the 4.0 plan-changes date on. The
    // basic badge (no saved options) stays on every plan, and options already
    // saved keep rendering.
    if (!(await userHasPlanFeature(userId, "badge_builder"))) {
      return NextResponse.json(
        {
          error: planFeatureMessage(
            "The custom badge builder",
            "badge_builder",
          ),
        },
        { status: 403 },
      );
    }
    const parsed = parseBadgeOptions(input);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }
    next = parsed.options;
  }

  // The FROM row is read before the update, so `before` is the old value.
  const result = await pool.query<{ id: string; before: unknown }>(
    `UPDATE host_badges hb SET options = $1::jsonb
     FROM (SELECT id, options AS before FROM host_badges
           WHERE user_id = $2 AND url = $3 AND revoked_at IS NULL) old
     WHERE hb.id = old.id
     RETURNING hb.id, old.before`,
    [next === null ? null : JSON.stringify(next), userId, url],
  );
  if (result.rows.length === 0) {
    return NextResponse.json({ error: "Badge not found" }, { status: 404 });
  }

  const before = storedOptions(result.rows[0].before);
  const beforeJson = before ? JSON.stringify(before) : null;
  const afterJson = next ? JSON.stringify(next) : null;
  if (beforeJson !== afterJson) {
    emitAuditEvent({
      event: "badge.options_changed",
      adminId: userId,
      targetUserId: userId,
      targetRef: result.rows[0].id,
      metadata: {
        host: hostOf(url) ?? url,
        before: presetName(before) ?? "legacy",
        after: presetName(next) ?? "legacy",
        beforeOptions: beforeJson ?? undefined,
        afterOptions: afterJson ?? undefined,
      },
    });
  }

  return NextResponse.json({ options: next, preset: presetName(next) });
}

// DELETE to revoke an auto-updating badge (stops the token from resolving;
// does not touch the underlying scan history).
export async function DELETE(req: NextRequest) {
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

  await pool.query(
    `UPDATE host_badges SET revoked_at = NOW()
     WHERE user_id = $1 AND url = $2`,
    [session.userId, scan.url],
  );

  return NextResponse.json({ success: true });
}
