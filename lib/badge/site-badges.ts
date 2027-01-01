/**
 * An account's auto-updating site badges: making one, changing it, turning it
 * off. The /badge page (app/api/internal/badge/site) and API v4 (/badges) both
 * go through here, so a key can do what its owner can and nothing else.
 */
import crypto from "crypto";
import pool from "@/lib/database/db";
import { emitAuditEvent } from "@/lib/audit/record";
import {
  planFeatureMessage,
  userHasPlanFeature,
} from "@/lib/billing/plan-limits";
import { API } from "@/lib/config/constants";
import { serverAppUrl } from "@/lib/config/server-app-url";
import { urlForms } from "@/lib/scanner/previous-scan";
import {
  BADGE_PRESETS,
  DEFAULT_BADGE_PRESET,
  parseBadgeOptions,
  presetOf,
  type BadgeOptions,
} from "./options";
import { hostOf } from "./resolve";

export type BadgeScope = "user" | "global";

export const isBadgeScope = (value: unknown): value is BadgeScope =>
  value === "user" || value === "global";

/** Stored options as the API answers them: null for the legacy badge. */
export function storedOptions(raw: unknown): BadgeOptions | null {
  if (raw == null) return null;
  const parsed = parseBadgeOptions(raw);
  return parsed.ok ? parsed.options : null;
}

export const presetName = (options: BadgeOptions | null) =>
  options ? presetOf(options) : null;

/**
 * The live badge for `url`, made when there is none. Idempotent by (user_id,
 * url), so an embed never has to change. `url` is the address as a scan of the
 * caller's stored it.
 */
export async function issueSiteBadge(
  userId: number,
  url: string,
): Promise<{ token: string; created: boolean }> {
  const existing = await pool.query<{ badge_token: string }>(
    `SELECT badge_token FROM host_badges
     WHERE user_id = $1 AND url = $2 AND revoked_at IS NULL`,
    [userId, url],
  );
  if (existing.rows.length > 0) {
    return { token: existing.rows[0].badge_token, created: false };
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
    [userId, url, token, JSON.stringify(BADGE_PRESETS[DEFAULT_BADGE_PRESET])],
  );
  return { token, created: true };
}

/** False when the caller has no live badge for `url`. */
export async function setBadgeScope(
  userId: number,
  url: string,
  scope: BadgeScope,
): Promise<boolean> {
  const result = await pool.query(
    `UPDATE host_badges SET scope = $1
     WHERE user_id = $2 AND url = $3 AND revoked_at IS NULL
     RETURNING scope`,
    [scope, userId, url],
  );
  return result.rows.length > 0;
}

export type SetOptionsResult =
  | { ok: true; options: BadgeOptions | null }
  | { ok: false; reason: "plan" | "invalid" | "missing"; error: string };

/**
 * Save what the badge shows: a full option set (parsed, so only allow-listed
 * values are ever stored) or null for the legacy badge. The embed URL does not
 * change; the image picks the new look up within its cache lifetime.
 */
export async function setBadgeOptions(
  userId: number,
  url: string,
  input: unknown,
): Promise<SetOptionsResult> {
  let next: BadgeOptions | null = null;
  if (input !== null) {
    // The builder is a Pro feature from the 4.0 plan-changes date on. The
    // basic badge (no saved options) stays on every plan, and options already
    // saved keep rendering.
    // The Baseline badge as it comes is free on every plan, like the grade.
    const parsed = parseBadgeOptions(input);
    const free = parsed.ok && presetOf(parsed.options) === "baseline";
    if (!free && !(await userHasPlanFeature(userId, "badge_builder"))) {
      return {
        ok: false,
        reason: "plan",
        error: planFeatureMessage("The custom badge builder", "badge_builder"),
      };
    }
    if (!parsed.ok) {
      return { ok: false, reason: "invalid", error: parsed.error };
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
    return { ok: false, reason: "missing", error: "Badge not found" };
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
  return { ok: true, options: next };
}

/** Turn a badge off: its token stops resolving. The scans stay. */
export async function revokeSiteBadge(
  userId: number,
  url: string,
): Promise<void> {
  await pool.query(
    `UPDATE host_badges SET revoked_at = NOW()
     WHERE user_id = $1 AND url = $2`,
    [userId, url],
  );
}

// API v4 only, from here down.

export interface SiteBadge {
  token: string;
  url: string;
  scope: BadgeScope;
  options: BadgeOptions | null;
  preset: string | null;
  imageUrl: string;
  reportUrl: string;
  createdAt: string;
}

interface SiteBadgeRow {
  badge_token: string;
  url: string;
  scope: BadgeScope;
  options: unknown;
  created_at: string | Date;
}

const COLUMNS = "badge_token, url, scope, options, created_at";

function toSiteBadge(row: SiteBadgeRow, appUrl: string): SiteBadge {
  const options = storedOptions(row.options);
  return {
    token: row.badge_token,
    url: row.url,
    scope: row.scope,
    options,
    preset: presetName(options),
    imageUrl: `${appUrl}${API.BADGE_IMAGE(row.badge_token)}`,
    reportUrl: `${appUrl}/shared/${row.badge_token}`,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export const BADGE_LIST_MAX = 200;

export async function listSiteBadges(
  userId: number,
): Promise<{ badges: SiteBadge[]; truncated: boolean }> {
  const { rows } = await pool.query<SiteBadgeRow>(
    `SELECT ${COLUMNS} FROM host_badges
     WHERE user_id = $1 AND revoked_at IS NULL
     ORDER BY created_at DESC, id DESC
     LIMIT $2`,
    [userId, BADGE_LIST_MAX + 1],
  );
  const appUrl = await serverAppUrl();
  return {
    badges: rows
      .slice(0, BADGE_LIST_MAX)
      .map((row) => toSiteBadge(row, appUrl)),
    truncated: rows.length > BADGE_LIST_MAX,
  };
}

/** Somebody else's token answers like one that never existed. */
export async function findSiteBadge(
  userId: number,
  token: string,
): Promise<SiteBadge | null> {
  const { rows } = await pool.query<SiteBadgeRow>(
    `SELECT ${COLUMNS} FROM host_badges
     WHERE user_id = $1 AND badge_token = $2 AND revoked_at IS NULL`,
    [userId, token],
  );
  return rows[0] ? toSiteBadge(rows[0], await serverAppUrl()) : null;
}

/**
 * The address the caller's newest finished scan of `url` stored, or null when
 * they have none: a badge is only ever made for a site its owner has scanned.
 */
export async function scannedUrlOf(
  userId: number,
  url: string,
): Promise<string | null> {
  const { rows } = await pool.query<{ url: string }>(
    `SELECT url FROM scan_history
     WHERE user_id = $1 AND url = ANY($2::text[]) AND status = 'completed'
       AND crawl_parent_id IS NULL
     ORDER BY scanned_at DESC, id DESC
     LIMIT 1`,
    [userId, urlForms(url)],
  );
  return rows[0]?.url ?? null;
}
