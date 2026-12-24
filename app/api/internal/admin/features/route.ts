import { NextRequest, NextResponse } from "next/server";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import pool from "@/lib/database/db";
import { getClientIp } from "@/lib/api/request-utils";
import { parseRowId } from "@/lib/teams/parse-id";
import {
  requireAdmin as _requireAdmin,
  isSuperAdminRole,
  logAction,
} from "@/lib/auth/authorization";
import {
  hasGodMode,
  hasStaffPermission,
  STAFF_PERMISSIONS,
} from "@/lib/auth/permissions-client";
import {
  LOGO_URL,
  STAFF_ROLES,
  STAFF_ROLE_HIERARCHY,
} from "@/lib/config/constants";
import { CONFIG_BROADCAST_RESEND_COOLDOWN_MINUTES } from "@/lib/config/config-values";
import {
  sendEmail,
  isEmailConfigured,
  broadcastPreheader,
} from "@/lib/email/email";
import { htmlToText } from "@/lib/email/html-to-text";
import { claimBroadcastRecipients } from "@/lib/admin/broadcast-recipients";
import {
  countBroadcastAudience,
  emptyAudienceError,
  selectBroadcastAudience,
  specificAddressOf,
} from "@/lib/admin/broadcast-audience";
import { isValidIpRuleValue } from "@/lib/scanner/access-rules";
import { OWNER_BLOCK_DESCRIPTION_PREFIX } from "@/lib/scanner/access-refusal";
import { BROADCAST_FALLBACK_COLUMN } from "@/lib/notifications/columns";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limiting/rate-limit";
import {
  isSettingKey,
  isSecretSetting,
  isSuperAdminOnlySetting,
  isWritableSetting,
  saveMeansNoRow,
  validateSettingValue,
  SETTINGS_REGISTRY,
  type SettingKey,
} from "@/lib/config/registry";
import {
  invalidateSettingsCache,
  getSettings,
} from "@/lib/config/runtime-config";
import { sealSetting } from "@/lib/config/secret-settings";
import { instanceModelChoices } from "@/lib/ai/instance-model";
import { isValidModelId } from "@/lib/ai/model-catalog";

const INVALID_IP_RULE_MESSAGE =
  "That is not an IP address or a CIDR range, for example 203.0.113.7 or 203.0.113.0/24.";

/**
 * A refusal names a rule BLOCKED_BY_OWNER by this description alone
 * (lib/scanner/access-rules.ts): access_rules has no column saying which path
 * wrote a row. So staff may not write it, which would pass their block off as
 * the owner's, nor rewrite an owner's, which would pass theirs off as staff's.
 */
function isOwnerBlockDescription(value: unknown): boolean {
  return (
    typeof value === "string" &&
    value.startsWith(OWNER_BLOCK_DESCRIPTION_PREFIX)
  );
}

const OWNER_DESCRIPTION_MESSAGE =
  "That description marks a block a verified domain owner made. Staff rules cannot use it, and an owner's block keeps it.";

// Broadcast delivery. The send and resend actions used to carry two byte
// identical copies of this loop, each of which (a) selected the entire
// verified user base with no LIMIT into Node memory, (b) ran a dedupe SELECT
// per recipient against broadcast_recipients, and (c) awaited one SMTP
// handshake per recipient strictly in order. That is 1 + 2N round trips and N
// serial handshakes per broadcast.
//
// Now: recipients are walked with a keyset cursor a page at a time, each page
// is deduped with ONE query instead of one per row, and the page is delivered
// with bounded concurrency. Bounded rather than Promise.all over everything,
// for the same reason lib/scanner/scheduled-scans-worker.ts's runInBatches
// exists: an unbounded fan-out opens one SMTP connection per user and takes
// the transport (or the pool) down on the first large send.
/** Matches the broadcast_templates column widths in the boot schema. */
const TEMPLATE_NAME_MAX = 120;
const TEMPLATE_DESCRIPTION_MAX = 300;
const TEMPLATE_SUBJECT_MAX = 255;

const BROADCAST_PAGE_SIZE = 200;
const BROADCAST_SEND_CONCURRENCY = 5;

async function deliverBroadcast(messageId: number): Promise<void> {
  const messageResult = await pool.query(
    `SELECT id, title, content, segment_filter FROM broadcast_messages WHERE id = $1`,
    [messageId],
  );
  const message = messageResult.rows[0];
  if (!message) return;

  const {
    join,
    conditions,
    params: queryParams,
    unsubscribeColumn: broadcastUnsubscribeColumn,
  } = selectBroadcastAudience(message.segment_filter);

  // The plain-text part is made once for the whole send, not once per
  // recipient: it is the same message for everyone.
  const broadcastText = htmlToText(message.content);

  // Keyset, not OFFSET: the page query re-runs after each batch and OFFSET
  // would re-scan and discard every row already sent.
  let cursor = 0;
  for (;;) {
    const pageParams = [...queryParams, cursor, BROADCAST_PAGE_SIZE];
    const page = await pool.query<{
      id: number;
      email: string;
      unsubscribe_token: string | null;
    }>(
      `SELECT u.id, u.email, u.unsubscribe_token FROM users u
       ${join}
       WHERE ${conditions.join(" AND ")} AND u.id > $${queryParams.length + 1}
       ORDER BY u.id
       LIMIT $${queryParams.length + 2}`,
      pageParams,
    );
    if (page.rows.length === 0) return;
    cursor = page.rows[page.rows.length - 1].id;

    // Only the rows this call claims are mailed: see claimBroadcastRecipients
    // for why the INSERT is the guard and which rows a resend re-claims.
    const mine = new Set(
      await claimBroadcastRecipients(
        messageId,
        page.rows.map((r) => r.id),
      ),
    );
    const pending = page.rows.filter((r) => mine.has(r.id));

    for (let i = 0; i < pending.length; i += BROADCAST_SEND_CONCURRENCY) {
      const batch = pending.slice(i, i + BROADCAST_SEND_CONCURRENCY);
      await Promise.all(
        batch.map(async (recipient) => {
          try {
            // A broadcast is the one message class Gmail's and Yahoo's bulk
            // sender rules are actually written about, and it was the only
            // one sent with no unsubscribe token: no "Manage email
            // preferences" button in the body and no List-Unsubscribe
            // header, which is a spam signal on exactly the mail that can
            // least afford one. The admin preview even hardcoded the button,
            // so what an admin previewed was not what recipients received.
            await sendEmail({
              to: recipient.email,
              subject: message.title,
              text: broadcastText,
              html: message.content,
              preheader: broadcastPreheader(broadcastText, message.content),
              template: "broadcast",
              unsubscribeToken: recipient.unsubscribe_token ?? undefined,
              // The one-click link turns off the category this broadcast was
              // sent under, and only that one. Sent under a security
              // audience (Login Alerts), that would be the sign-in warnings,
              // so it falls back to the announcements column instead.
              unsubscribeColumn: broadcastUnsubscribeColumn,
            });
            await pool.query(
              `UPDATE broadcast_recipients SET status = 'sent'
                WHERE message_id = $1 AND user_id = $2`,
              [messageId, recipient.id],
            );
          } catch (err) {
            console.error(
              `[Broadcast] Failed to send to userId ${recipient.id}:`,
              err instanceof Error ? err.message : "non-Error thrown",
            );
            // Release the claim so a resend picks this recipient up again.
            await pool
              .query(
                `UPDATE broadcast_recipients SET status = 'failed'
                  WHERE message_id = $1 AND user_id = $2`,
                [messageId, recipient.id],
              )
              .catch(() => {});
          }
        }),
      );
    }
  }
}

// TERMS_UPDATED_AT drives the ToS re-accept comparison directly (see
// components/auth/tos-gate.tsx and lib/api/api-keys.ts's
// hasAcceptedLatestTerms). SETTINGS_REGISTRY only knows "string" for it
// (length 10, matching "YYYY-MM-DD") — it has no "date" SettingType to check
// the value is a real calendar date — so a malformed write would pass
// validateSettingValue and only surface later as "nobody is ever asked to
// re-accept" (Date parsing produces Invalid Date, which no comparison ever
// matches). Validated here, one-off, rather than by adding a new registry
// type for a single setting. TERMS_REVISED_AT gets the same check: it is
// printed as the Terms' "last updated" date and compared against acceptance
// dates for the revision notice, so a malformed value would show "Invalid
// Date" on the legal pages and hide the notice from everyone.
const DATE_SHAPE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_SETTING_LABELS: Record<string, string> = {
  TERMS_UPDATED_AT: "Terms last updated",
  TERMS_REVISED_AT: "Terms last revised",
};

function dateShapeError(key: string, value: string): string | null {
  const label = DATE_SETTING_LABELS[key];
  if (!label) return null;
  if (!DATE_SHAPE.test(value)) {
    return `${label} (${key}): must be a date in YYYY-MM-DD form.`;
  }
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  // A rollover (e.g. "2026-02-30" -> March 2) means the calendar fields
  // Date.UTC was given don't match what comes back out.
  const isRealDate =
    !isNaN(parsed.getTime()) &&
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day;
  if (!isRealDate) {
    return `${label} (${key}): not a real calendar date.`;
  }
  return null;
}

// R3/D1: requireAdmin moved to lib/auth/authorization.ts (single source).
async function requireAdmin() {
  return _requireAdmin();
}

// A registry key marked superAdminOnly is saved and reset by the super admin
// alone. APP_URL decides where every OAuth sign-in and connect flow returns to
// (links that carry a token never read the saved row: secretLinkAppUrl() in
// lib/config/server-app-url.ts builds them from the environment). The four
// STAFF_OIDC_* keys decide which identity provider staff SSO trusts and
// whether it trusts an address the provider never vouched for: an admin who
// could point the issuer at a provider of their own could mint an ID token
// for the super admin's address and sign in as them, past this app's second
// factor. A refusal is audited too: an admin trying to change any of them is
// a row an insider review looks for.
async function refuseSuperAdminOnlyChange(
  user: { id: number; role: string },
  ip: string,
  key: string,
  attempt: "change" | "reset",
): Promise<NextResponse | null> {
  if (!isSuperAdminOnlySetting(key) || isSuperAdminRole(user.role)) {
    return null;
  }
  await logAction(
    user.id,
    null,
    "system_setting_refused",
    `Refused to ${attempt} "${key}": only the super admin can change it`,
    ip,
  );
  return NextResponse.json(
    { error: `Only the super admin can change ${key}.` },
    { status: 403 },
  );
}

/**
 * The four switches that open or close the service. They are the most
 * consequential settings in the product, so they get an event of their own
 * (a warning, with both values) instead of the generic setting row.
 */
const INCIDENT_SWITCHES = new Set<string>([
  "MAINTENANCE_MODE",
  "PAUSE_SIGNUPS",
  "PAUSE_LOGINS",
  "PAUSE_SCANNING",
]);

/**
 * An incident switch's change, filed as its own event with both values.
 * Resolves true when `key` is one of the four, so the caller files nothing
 * else for it.
 */
async function auditIncidentSwitch(
  userId: number,
  ip: string,
  key: string,
  from: unknown,
  to: unknown,
): Promise<boolean> {
  if (!INCIDENT_SWITCHES.has(key)) return false;
  await logAction(
    userId,
    null,
    "config.incident_switch_changed",
    undefined,
    ip,
    { switch: key, from: settingText(from), to: settingText(to) },
  );
  return true;
}

const settingText = (value: unknown) =>
  value === undefined ? "(not set)" : String(value);

/**
 * The same facts as the sentence of a setting row, as metadata, so nothing has
 * to parse the sentence back. A credential's value is in neither.
 */
function settingMetadata(key: string, from: unknown, to: unknown) {
  return isSecretSetting(key)
    ? { key, masked: true }
    : { key, from: settingText(from), to: settingText(to) };
}

const LOCAL_HTTP_HOSTS = new Set(["localhost", "127.0.0.1"]);

// The registry's url type accepts any scheme with any path. APP_URL is an
// origin that paths are appended to, so a path, query or fragment would land
// in the middle of every redirect_uri, and credentials in it would be handed
// to every provider. Plain http is only for an instance on this machine.
function appUrlShapeError(key: string, value: string): string | null {
  if (key !== "APP_URL") return null;
  const label = "Public application URL (APP_URL)";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return `${label}: not a valid URL.`;
  }
  if (url.username || url.password || value.includes("@")) {
    return `${label}: must not contain a user name or password.`;
  }
  const localHttp =
    url.protocol === "http:" && LOCAL_HTTP_HOSTS.has(url.hostname);
  if (url.protocol !== "https:" && !localHttp) {
    return `${label}: must start with https:// (http:// only for localhost or 127.0.0.1).`;
  }
  if (url.pathname !== "/" || url.search || url.hash || /[?#]/.test(value)) {
    return `${label}: must be an origin only, like https://scanner.example.com, with no path, query or fragment.`;
  }
  return null;
}

/**
 * Admin Features API
 * POST /api/v3/admin/features - Manage IP rules, security alerts, system settings, broadcasts, password policies
 */
export const POST = withErrorHandling(async (req: NextRequest) => {
  try {
    const user = await requireAdmin();
    if (!user)
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const parsed = await readJsonObject(req);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const { action, section } = body;
    const ip = await getClientIp();

    if (section === "access_rules") {
      if (action === "create") {
        const {
          rule_type,
          value_type,
          ip_address,
          description,
          reason,
          expires_at,
        } = body;

        // Normalize URL/domain values by stripping protocol and trailing slashes
        let normalizedValue =
          typeof ip_address === "string" ? ip_address.trim() : "";
        if (value_type === "url") {
          normalizedValue = normalizedValue.toLowerCase();

          // Remove protocol using indexOf instead of regex
          const protoEnd = normalizedValue.indexOf("://");
          if (protoEnd !== -1) {
            normalizedValue = normalizedValue.substring(protoEnd + 3);
          }

          // Remove trailing slashes using a while loop instead of regex
          while (normalizedValue.endsWith("/")) {
            normalizedValue = normalizedValue.slice(0, -1);
          }

          // Remove paths (keep domain only) using indexOf
          const pathIndex = normalizedValue.indexOf("/");
          if (pathIndex !== -1) {
            normalizedValue = normalizedValue.substring(0, pathIndex);
          }
        }

        // The matcher ignores an ip value it cannot read rather than failing
        // every scan closed, so a typo here would make an inert rule that
        // looks live in the list. Refused at write time instead.
        if (value_type === "ip" && !isValidIpRuleValue(normalizedValue)) {
          return NextResponse.json(
            { error: INVALID_IP_RULE_MESSAGE },
            { status: 400 },
          );
        }

        if (isOwnerBlockDescription(description)) {
          return NextResponse.json(
            { error: OWNER_DESCRIPTION_MESSAGE },
            { status: 400 },
          );
        }

        const result = await pool.query(
          `INSERT INTO access_rules (rule_type, value_type, value, description, reason, created_by, expires_at) 
           VALUES ($1, $2, $3, $4, $5, $6, $7) 
           RETURNING id, rule_type, value_type, value as ip_address, description, is_active, created_at`,
          [
            rule_type,
            value_type,
            normalizedValue,
            description,
            reason,
            user.id,
            expires_at,
          ],
        );

        await logAction(
          user.id,
          null,
          "access_rule_created",
          `Created ${value_type} ${rule_type} rule: ${normalizedValue}`,
          ip,
        );

        return NextResponse.json({ rule: result.rows[0], success: true });
      }

      if (action === "list") {
        // include_inactive is opt-in so existing callers that only care about
        // enforced rules keep their behaviour. The access-rules panel passes
        // it: without inactive rows a paused rule vanished from the UI
        // entirely and could never be resumed.
        const includeInactive = body.include_inactive === true;
        // created_by, and the name behind it, because a domain's verified
        // owner can now block their own domain from the Attack surface page
        // (lib/domains/owner-control.ts). Those rows land in this same table
        // and were previously indistinguishable from a staff block: an admin
        // saw a domain blocked with nothing to say who did it or why. LEFT
        // JOIN so a rule whose creator has since been deleted still lists.
        const result = await pool.query(
          `SELECT ar.id, ar.rule_type, ar.value_type, ar.value as ip_address,
                  ar.description, ar.reason, ar.hit_count, ar.is_active,
                  ar.created_at, ar.expires_at, ar.created_by,
                  u.name AS created_by_name
           FROM access_rules ar
           LEFT JOIN users u ON u.id = ar.created_by
           ${includeInactive ? "" : "WHERE ar.is_active = true"}
           ORDER BY ar.created_at DESC`,
        );
        return NextResponse.json({ rules: result.rows });
      }

      if (action === "delete") {
        const { id } = body;

        // Fetch the rule first for logging
        const result = await pool.query(
          `SELECT value as ip_address, value_type FROM access_rules WHERE id = $1`,
          [id],
        );

        if (result.rows.length > 0) {
          const { ip_address, value_type } = result.rows[0];
          await logAction(
            user.id,
            null,
            "access_rule_deleted",
            `Deleted ${value_type} rule: ${ip_address}`,
            ip,
          );
        }

        // Actually delete the row
        await pool.query(`DELETE FROM access_rules WHERE id = $1`, [id]);

        return NextResponse.json({ success: true });
      }

      if (action === "update") {
        const { id, ...updates } = body;
        // Map ip_address to value for the database
        const mappedUpdates = { ...updates };
        if (mappedUpdates.ip_address) {
          mappedUpdates.value = mappedUpdates.ip_address;
          delete mappedUpdates.ip_address;
        }
        // Whitelist allowed columns — anything else is silently dropped to
        // prevent SQL injection via dynamic column names.
        const ALLOWED_COLUMNS = new Set([
          "value",
          "description",
          "reason",
          "is_active",
          "expires_at",
        ]);
        const safeEntries = Object.entries(mappedUpdates).filter(([k]) =>
          ALLOWED_COLUMNS.has(k),
        );
        if (safeEntries.length === 0) {
          return NextResponse.json(
            { error: "No updatable fields provided" },
            { status: 400 },
          );
        }
        if ("description" in mappedUpdates) {
          const current = await pool.query<{ description: string | null }>(
            `SELECT description FROM access_rules WHERE id = $1`,
            [id],
          );
          if (
            isOwnerBlockDescription(mappedUpdates.description) ||
            isOwnerBlockDescription(current.rows[0]?.description)
          ) {
            return NextResponse.json(
              { error: OWNER_DESCRIPTION_MESSAGE },
              { status: 400 },
            );
          }
        }
        if ("value" in mappedUpdates) {
          const current = await pool.query<{ value_type: string }>(
            `SELECT value_type FROM access_rules WHERE id = $1`,
            [id],
          );
          const nextValue = mappedUpdates.value;
          if (
            current.rows[0]?.value_type === "ip" &&
            !isValidIpRuleValue(
              typeof nextValue === "string" ? nextValue.trim() : nextValue,
            )
          ) {
            return NextResponse.json(
              { error: INVALID_IP_RULE_MESSAGE },
              { status: 400 },
            );
          }
        }
        const fields = safeEntries
          .map(([k], i) => `${k} = $${i + 2}`)
          .join(", ");

        await pool.query(`UPDATE access_rules SET ${fields} WHERE id = $1`, [
          id,
          ...safeEntries.map(([, v]) => v),
        ]);
        await logAction(
          user.id,
          null,
          "access_rule_updated",
          `Updated access rule ID: ${id}`,
          ip,
        );
        return NextResponse.json({ success: true });
      }
    }

    if (section === "security_alerts") {
      if (action === "list") {
        const {
          limit: rawLimit = 50,
          offset: rawOffset,
          severity,
          user_id,
        } = body;
        const limit = Math.min(500, Math.max(1, Number(rawLimit) || 50));
        // OFFSET takes a bigint, so "abc" or 1.5 reached Postgres as a cast
        // error and a 500, and a negative one as a different 500.
        const offset = rawOffset === undefined ? 0 : rawOffset;
        if (
          typeof offset !== "number" ||
          !Number.isSafeInteger(offset) ||
          offset < 0
        ) {
          return NextResponse.json(
            { error: "offset must be a whole number of at least 0." },
            { status: 400 },
          );
        }

        // The panel asks for unresolved alerts only. It used to fetch the
        // newest 100 of every alert and filter out the resolved ones itself,
        // so an unresolved alert older than 100 resolved ones was never in
        // the page at all and the header read "All clear" over it.
        const unresolvedOnly = body.unresolved_only === true;

        // The account each alert is about. The panel's "Block user" action
        // blocks this user, and the row used to show only the alert type, an
        // IP and a time, so an operator confirmed a block without seeing who.
        let query = `SELECT sa.*, u.email AS user_email, u.name AS user_name
          FROM security_alerts sa
          LEFT JOIN users u ON u.id = sa.user_id
          WHERE 1=1`;
        const params: unknown[] = [];
        // The header counts are every unresolved alert, whichever severity
        // or page is on screen: they are what says whether anything is left.
        let countQuery = `SELECT sa.severity, COUNT(*)::int AS n
          FROM security_alerts sa
          WHERE sa.resolved_at IS NULL`;
        const countParams: unknown[] = [];

        if (unresolvedOnly) {
          query += ` AND sa.resolved_at IS NULL`;
        }

        if (severity) {
          query += ` AND sa.severity = $${params.length + 1}`;
          params.push(severity);
        }

        if (user_id) {
          query += ` AND sa.user_id = $${params.length + 1}`;
          params.push(user_id);
          countQuery += ` AND sa.user_id = $${countParams.length + 1}`;
          countParams.push(user_id);
        }
        countQuery += ` GROUP BY sa.severity`;

        // One row past the page says whether there is another page, without a
        // second COUNT over the filtered set.
        query += ` ORDER BY sa.created_at DESC, sa.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
        params.push(limit + 1, offset);

        const [counts, result] = await Promise.all([
          pool.query<{ severity: string; n: number }>(countQuery, countParams),
          pool.query(query, params),
        ]);
        const unresolved = {
          total: 0,
          critical: 0,
          high: 0,
          medium: 0,
          low: 0,
        };
        for (const row of counts.rows) {
          unresolved.total += row.n;
          if (row.severity in unresolved && row.severity !== "total") {
            unresolved[row.severity as keyof typeof unresolved] += row.n;
          }
        }
        return NextResponse.json({
          alerts: result.rows.slice(0, limit),
          hasMore: result.rows.length > limit,
          unresolved,
        });
      }

      if (action === "resolve") {
        const { id, action_taken } = body;
        const alertResult = await pool.query(
          `SELECT alert_type, severity, user_id FROM security_alerts WHERE id = $1`,
          [id],
        );
        if (!alertResult.rows[0]) {
          return NextResponse.json(
            { error: "Alert not found" },
            { status: 404 },
          );
        }
        const alertType = alertResult.rows[0].alert_type || "Unknown";
        const severity = alertResult.rows[0].severity || "Unknown";
        const alertUserId: number = alertResult.rows[0].user_id;

        // "Block User" used to be a label and nothing else.
        //
        // The dialog said "This will block the user and mark the alert as
        // resolved", the button said "Block & Resolve", and the handler
        // wrote the phrase block_user into action_taken and stopped. No
        // UPDATE users, no session eviction, nothing: the account carried on
        // doing whatever raised the alert. Worse, the audit row then recorded
        // "Action: block_user", so anyone reading the trail later concluded
        // the account had been blocked. The control and the record of the
        // control were both false, which is the worst state a security
        // action can be in.
        let blocked = false;
        if (action_taken === "block_user") {
          // The same three guards the disable action in
          // app/api/v3/admin/route.ts applies, because this is that action
          // reached by another door: an alert on the god-mode account, or on
          // a peer, must not become a way around them.
          const targetRes = await pool.query(
            "SELECT email, role, disabled_at FROM users WHERE id = $1",
            [alertUserId],
          );
          const target = targetRes.rows[0];
          if (!target) {
            return NextResponse.json(
              { error: "The account this alert names no longer exists." },
              { status: 404 },
            );
          }
          if (alertUserId === user.id) {
            return NextResponse.json(
              { error: "Cannot block your own account." },
              { status: 400 },
            );
          }
          if (hasGodMode(target.role)) {
            return NextResponse.json(
              { error: "This account cannot be modified." },
              { status: 403 },
            );
          }
          if (
            user.role !== STAFF_ROLES.SUPER_ADMIN &&
            (STAFF_ROLE_HIERARCHY[target.role] || 0) >=
              (STAFF_ROLE_HIERARCHY[user.role] || 0)
          ) {
            return NextResponse.json(
              { error: "You cannot act on an account at or above your rank." },
              { status: 403 },
            );
          }
          if (!hasStaffPermission(user.role, STAFF_PERMISSIONS.DISABLE_USER)) {
            return NextResponse.json(
              { error: "You do not have permission to disable an account." },
              { status: 403 },
            );
          }

          await pool.query(
            "UPDATE users SET disabled_at = NOW() WHERE id = $1 AND disabled_at IS NULL",
            [alertUserId],
          );
          await pool.query("DELETE FROM sessions WHERE user_id = $1", [
            alertUserId,
          ]);
          blocked = true;
          // Its own row, under the action name the disable card writes, so
          // an account disabled from an alert appears in the audit log the
          // same way as one disabled from the user panel.
          await logAction(
            user.id,
            alertUserId,
            "disable_user",
            `Disabled account for ${target.email} while resolving ${severity} ${alertType} alert (ID: ${id})`,
            ip,
          );
        }

        await pool.query(
          `UPDATE security_alerts SET resolved_at = NOW(), resolved_by = $1, action_taken = $2 WHERE id = $3`,
          [user.id, action_taken, id],
        );
        await logAction(
          user.id,
          null,
          "security_alert_resolved",
          `Resolved ${severity} ${alertType} alert (ID: ${id}). Action: ${action_taken || "None specified"}`,
          ip,
        );
        return NextResponse.json({ success: true, blocked });
      }
    }

    if (section === "system_settings") {
      if (action === "get") {
        const { key } = body;
        const result = await pool.query(
          `SELECT value FROM system_settings WHERE key = $1`,
          [key],
        );
        const value = result.rows[0]?.value;
        if (typeof key === "string" && isSecretSetting(key)) {
          return NextResponse.json({ value: null, isSet: Boolean(value) });
        }
        return NextResponse.json({ value });
      }

      if (action === "set") {
        const { key, value, description } = body;
        if (typeof key !== "string" || key.length === 0) {
          return NextResponse.json(
            { error: "A setting key is required" },
            { status: 400 },
          );
        }
        const refused = await refuseSuperAdminOnlyChange(
          user,
          ip,
          key,
          "change",
        );
        if (refused) return refused;

        // Keys the registry knows about are validated against their declared
        // type and bounds. Keys it does not (maintenance_mode and friends)
        // are legacy free-form rows and pass through as before.
        let storedValue = value;
        let deletesRow = false;
        if (isSettingKey(key)) {
          // A build-tier value is compiled into the app and nothing reads the
          // saved row, so accepting the write would record a change that never
          // happens and show it back as "Customized". APP_URL is the one
          // exception: the OAuth redirect_uri is built from it live.
          if (!isWritableSetting(key)) {
            return NextResponse.json(
              {
                error: `${key} is compiled into the app, so saving it here would change nothing. Change CONFIG_${key} in lib/config/config-values.ts and redeploy.`,
              },
              { status: 400 },
            );
          }
          const validated = validateSettingValue(key, value);
          if (!validated.ok) {
            return NextResponse.json(
              { error: validated.error },
              { status: 400 },
            );
          }
          const checked = validated.value;

          const dateError = dateShapeError(key, checked);
          if (dateError) {
            return NextResponse.json({ error: dateError }, { status: 400 });
          }
          const appUrlError = appUrlShapeError(key, checked);
          if (appUrlError) {
            return NextResponse.json({ error: appUrlError }, { status: 400 });
          }
          if (
            key === "AI_MODEL" &&
            checked !== "" &&
            !isValidModelId(checked)
          ) {
            return NextResponse.json(
              {
                error:
                  "AI model (AI_MODEL): that is not a model ID. Use the ID from the provider's model list, for example gpt-5.4 or openai/gpt-oss-120b.",
              },
              { status: 400 },
            );
          }
          storedValue = key === "APP_URL" ? new URL(checked).origin : checked;
          // A credential is sealed at rest (enc-1), and only after the checks
          // above: the registry max describes the plaintext, and the
          // ciphertext is longer.
          if (isSecretSetting(key)) storedValue = sealSetting(checked);
          deletesRow = saveMeansNoRow(key, checked);
        }

        const oldResult = await pool.query(
          `SELECT value FROM system_settings WHERE key = $1`,
          [key],
        );
        const oldValue = oldResult.rows[0]?.value;
        if (deletesRow) {
          await pool.query(`DELETE FROM system_settings WHERE key = $1`, [key]);
        } else {
          await pool.query(
            `INSERT INTO system_settings (key, value, description, updated_by)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (key) DO UPDATE SET value = $2, updated_by = $4, updated_at = NOW()`,
            [key, storedValue, description, user.id],
          );
        }
        invalidateSettingsCache();
        // A credential's value never reaches the audit log. The log is read by
        // every admin and kept for a year, and "who changed the OIDC secret,
        // and when" is the whole of what it needs to answer.
        if (
          !(await auditIncidentSwitch(
            user.id,
            ip,
            key,
            oldValue || undefined,
            storedValue,
          ))
        ) {
          await logAction(
            user.id,
            null,
            "system_setting_changed",
            isSecretSetting(key)
              ? `Changed "${key}" (${storedValue ? "set" : "cleared"}; secret values are not logged)`
              : `Changed "${key}" from "${oldValue || "(not set)"}" to "${storedValue}"`,
            ip,
            settingMetadata(key, oldValue || undefined, storedValue),
          );
        }
        return NextResponse.json({ success: true, stored: !deletesRow });
      }

      if (action === "list") {
        const result = await pool.query(
          `SELECT key, value, description, updated_at FROM system_settings`,
        );
        return NextResponse.json({
          settings: result.rows.map((row) =>
            isSecretSetting(row.key)
              ? { ...row, value: null, isSet: Boolean(row.value) }
              : row,
          ),
        });
      }

      if (action === "effective") {
        // The admin settings UI's read path: the resolver's actual effective
        // value for every registry key (database, then env, then shipped
        // default), plus which keys have a database row at all. The two are
        // kept separate on purpose: "overridden" drives the reset-to-default
        // control, and it must mean "there is a row to delete", not "differs
        // from the shipped default" (an env override with no database row is
        // neither). The Customized badge needs both, and the client has both.
        const keys = Object.keys(SETTINGS_REGISTRY) as SettingKey[];
        const [effective, overriddenResult] = await Promise.all([
          getSettings(keys),
          pool.query<{ key: string }>(
            `SELECT key FROM system_settings WHERE key = ANY($1)`,
            [keys],
          ),
        ]);
        // Credentials go back as "is one stored", never as the value. The
        // settings page renders them write-only.
        const secretsSet: SettingKey[] = [];
        for (const key of keys) {
          if (!isSecretSetting(key)) continue;
          if (effective[key]) secretsSet.push(key);
          delete effective[key];
        }
        const overridden = overriddenResult.rows.map((r) => r.key);
        // Shown as unset while it is unset. The environment's model is what
        // "Default" stands for here, and aiModel.fallback names it.
        if (effective.AI_MODEL && !overridden.includes("AI_MODEL")) {
          effective.AI_MODEL = "";
        }
        return NextResponse.json({
          effective,
          overridden,
          secretsSet,
          aiModel: instanceModelChoices(),
        });
      }

      if (action === "reset") {
        const { key } = body;
        if (typeof key !== "string" || !isSettingKey(key)) {
          return NextResponse.json(
            { error: "Unknown setting key" },
            { status: 400 },
          );
        }
        const refused = await refuseSuperAdminOnlyChange(
          user,
          ip,
          key,
          "reset",
        );
        if (refused) return refused;

        const oldResult = await pool.query(
          `SELECT value FROM system_settings WHERE key = $1`,
          [key],
        );
        const oldValue = oldResult.rows[0]?.value;
        // Delete the row rather than writing the default value back, so a
        // future release that changes the shipped default keeps applying to
        // this instance automatically.
        await pool.query(`DELETE FROM system_settings WHERE key = $1`, [key]);
        invalidateSettingsCache();
        if (
          !(await auditIncidentSwitch(
            user.id,
            ip,
            key,
            oldValue,
            SETTINGS_REGISTRY[key].default,
          ))
        ) {
          await logAction(
            user.id,
            null,
            "system_setting_reset",
            isSecretSetting(key)
              ? `Reset "${key}" to its default (secret values are not logged)`
              : `Reset "${key}" to its default (was "${oldValue ?? "(not set)"}")`,
            ip,
            settingMetadata(key, oldValue, SETTINGS_REGISTRY[key].default),
          );
        }
        return NextResponse.json({
          success: true,
          default: SETTINGS_REGISTRY[key].default,
        });
      }
    }

    if (section === "broadcast") {
      if (action === "create") {
        const { title, content, message_type, scheduled_at } = body;
        let segment_filter = body.segment_filter;

        // A single address is stored the way it is compared: trimmed and
        // lower-cased. Stored as typed, " Alice@Example.com" matched no row
        // and the send still reported success.
        if (
          segment_filter &&
          typeof segment_filter === "object" &&
          !Array.isArray(segment_filter)
        ) {
          const address = specificAddressOf(
            (segment_filter as { segment?: unknown }).segment,
          );
          if (address !== null) {
            if (!address) {
              return NextResponse.json(
                { error: "Enter the address to send this broadcast to." },
                { status: 400 },
              );
            }
            segment_filter = { ...segment_filter, segment: `email:${address}` };
          }
        }

        const result = await pool.query(
          `INSERT INTO broadcast_messages (title, content, message_type, segment_filter, created_by, scheduled_at, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id, title, status, created_at`,
          [
            title,
            content,
            message_type,
            segment_filter,
            user.id,
            scheduled_at,
            "draft",
          ],
        );

        await logAction(
          user.id,
          null,
          "broadcast_created",
          `Created broadcast draft: ${title}`,
          ip,
        );

        return NextResponse.json({ message: result.rows[0], success: true });
      }

      /**
       * Send the composed broadcast to the admin composing it, and to nobody
       * else.
       *
       * There was no way to do this. An admin could preview the body in a
       * sandboxed iframe, which shows the shared shell but cannot show what
       * Gmail, Outlook or Apple Mail will actually do with it, and then the
       * only remaining button sent it to everyone. The nearest workaround was
       * to pick the "specific address" segment, type your own email, and press
       * the real Send, which creates a broadcast row, marks it sent, and
       * leaves a delivered broadcast in the history that was never meant to be
       * one.
       *
       * So this deliberately writes nothing. No broadcast_messages row, no
       * broadcast_recipients claim, no status. It takes the composer's live
       * title and content rather than an id, which is the point: the draft
       * being tested does not have to be saved first.
       *
       * It does go through the same sendEmail with the same layout and the
       * admin's own unsubscribe token, so the footer button is the real one
       * and the List-Unsubscribe header is present. What a recipient gets and
       * what arrives here differ in exactly one way, the subject prefix, which
       * is worth the fidelity: without it a test of a promotional send is
       * indistinguishable in the admin's own inbox from the real thing.
       */
      if (action === "test") {
        const { title, content } = body;
        if (typeof title !== "string" || !title.trim()) {
          return NextResponse.json(
            { error: "A subject is required to send a test." },
            { status: 400 },
          );
        }
        if (typeof content !== "string" || !content.trim()) {
          return NextResponse.json(
            { error: "There is no content to send." },
            { status: 400 },
          );
        }
        if (!isEmailConfigured()) {
          return NextResponse.json(
            {
              error:
                "Email is not configured on this deployment, so nothing can be sent.",
            },
            { status: 503 },
          );
        }

        // Reuses the admin re-auth budget under its own key rather than
        // introducing a second number nobody would ever tune separately. This
        // is an unauthenticated-by-content mail sender reachable by an admin,
        // and a held-down button should not be able to flood the transport.
        const testRl = await checkRateLimit({
          key: `broadcast-test:${user.id}:${ip || "unknown"}`,
          ...RATE_LIMITS.adminReauth,
        });
        if (!testRl.allowed) {
          return NextResponse.json(
            {
              error: `Too many test sends. Try again in ${Math.ceil(
                testRl.retryAfterSeconds / 60,
              )} minute(s).`,
            },
            {
              status: 429,
              headers: { "Retry-After": String(testRl.retryAfterSeconds) },
            },
          );
        }

        const me = await pool.query<{
          email: string;
          unsubscribe_token: string | null;
        }>("SELECT email, unsubscribe_token FROM users WHERE id = $1", [
          user.id,
        ]);
        const recipient = me.rows[0];
        if (!recipient?.email) {
          return NextResponse.json(
            { error: "Your account has no email address to send to." },
            { status: 400 },
          );
        }

        try {
          const testText = htmlToText(content);
          await sendEmail({
            to: recipient.email,
            subject: `[TEST] ${title}`,
            text: testText,
            html: content,
            preheader: broadcastPreheader(testText, content),
            template: "broadcastTest",
            unsubscribeToken: recipient.unsubscribe_token ?? undefined,
            unsubscribeColumn: BROADCAST_FALLBACK_COLUMN,
          });
        } catch (err) {
          console.error("[Broadcast] test send failed:", err);
          return NextResponse.json(
            {
              error:
                "The transport rejected the message. Check the mail settings and the error log.",
            },
            { status: 502 },
          );
        }

        // Logged like any other staff action that sends mail, even though it
        // reaches one inbox: "who was testing what, and when" is the question
        // asked after a broadcast goes out wrong.
        await logAction(
          user.id,
          null,
          "broadcast_tested",
          `Sent a test of "${title}" to themselves`,
          ip,
        );

        return NextResponse.json({ success: true, sentTo: recipient.email });
      }

      /**
       * Templates an admin writes, as opposed to the seven in
       * lib/email/campaigns.ts.
       *
       * Those are a compiled-in `const` array imported directly into a client
       * component, so adding to them is a source edit and a release. That is
       * the whole of "we cannot even add more": the picker was never the
       * problem, the list behind it being code was.
       *
       * These are not a data version of those. The built-ins carry typed
       * fields and subject/body FUNCTIONS, and storing those would mean
       * inventing a placeholder language and an editor for it. A saved
       * template is the simpler thing: a subject and a body you start from and
       * then edit, which is what a built-in becomes anyway once its fields are
       * filled in.
       */
      if (action === "template_list") {
        const result = await pool.query(
          `SELECT t.id, t.name, t.description, t.subject, t.content,
                  t.updated_at, u.name AS created_by_name
             FROM broadcast_templates t
             LEFT JOIN users u ON u.id = t.created_by
            ORDER BY LOWER(t.name)`,
        );
        return NextResponse.json({ templates: result.rows });
      }

      if (action === "template_save") {
        const { name, description, subject, content } = body;
        const cleanName = typeof name === "string" ? name.trim() : "";
        if (!cleanName) {
          return NextResponse.json(
            { error: "A template needs a name." },
            { status: 400 },
          );
        }
        if (cleanName.length > TEMPLATE_NAME_MAX) {
          return NextResponse.json(
            { error: `Keep the name under ${TEMPLATE_NAME_MAX} characters.` },
            { status: 400 },
          );
        }
        if (typeof subject !== "string" || !subject.trim()) {
          return NextResponse.json(
            { error: "A template needs a subject." },
            { status: 400 },
          );
        }
        if (typeof content !== "string" || !content.trim()) {
          return NextResponse.json(
            { error: "A template needs a body." },
            { status: 400 },
          );
        }
        const cleanDescription =
          typeof description === "string"
            ? description.trim().slice(0, TEMPLATE_DESCRIPTION_MAX)
            : null;

        // Upsert on the case-insensitive unique index, so saving a name that
        // already exists updates it. The alternative is a second entry in the
        // picker differing only in capitalisation, which is not a choice
        // anyone wants to be offered.
        const result = await pool.query(
          `INSERT INTO broadcast_templates (name, description, subject, content, created_by)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (LOWER(name)) DO UPDATE
             SET name = EXCLUDED.name,
                 description = EXCLUDED.description,
                 subject = EXCLUDED.subject,
                 content = EXCLUDED.content,
                 updated_at = NOW()
           RETURNING id, name, description, subject, content, updated_at,
                     -- How an upsert tells the caller which half it did, for
                     -- the audit entry's wording and nothing else. Both
                     -- columns default to NOW() on an insert and NOW() is
                     -- transaction-start time, so they are equal on a row this
                     -- statement created and never on one it overwrote, whose
                     -- created_at came from an earlier transaction. (The usual
                     -- idiom is xmax = 0; this says the same thing without
                     -- depending on system-column semantics.)
                     (created_at = updated_at) AS created`,
          [
            cleanName.slice(0, TEMPLATE_NAME_MAX),
            cleanDescription,
            subject.trim().slice(0, TEMPLATE_SUBJECT_MAX),
            content,
            user.id,
          ],
        );
        const saved = result.rows[0];

        await logAction(
          user.id,
          null,
          saved.created
            ? "broadcast_template_created"
            : "broadcast_template_updated",
          `${saved.created ? "Created" : "Updated"} the broadcast template "${saved.name}"`,
          ip,
        );

        return NextResponse.json({ success: true, template: saved });
      }

      if (action === "template_delete") {
        const { id } = body;
        if (!Number.isInteger(id)) {
          return NextResponse.json(
            { error: "Invalid template id" },
            { status: 400 },
          );
        }
        const result = await pool.query(
          `DELETE FROM broadcast_templates WHERE id = $1 RETURNING name`,
          [id],
        );
        if (result.rows.length === 0) {
          return NextResponse.json(
            { error: "Template not found" },
            { status: 404 },
          );
        }
        await logAction(
          user.id,
          null,
          "broadcast_template_deleted",
          `Deleted the broadcast template "${result.rows[0].name}"`,
          ip,
        );
        return NextResponse.json({ success: true });
      }

      if (action === "list") {
        // Each broadcast's audience and what became of it. A sent broadcast
        // used to show only "Sent" and a time, so nobody could tell whether it
        // reached 3 people or 3,000, or that 40 of them failed.
        //
        // state is 'sending' while a send or resend is still being delivered:
        // a queued draft (sent_at stamped, status still 'draft') or a sent one
        // with claimed rows outstanding. Both expire after the resend cooldown,
        // because a process that died mid-delivery leaves exactly that shape
        // behind and it must not read as "sending" forever.
        const result = await pool.query(
          `SELECT
             bm.id,
             bm.title,
             bm.status,
             bm.created_at,
             bm.sent_at,
             bm.segment_filter,
             cu.name as created_by_name,
             su.name as sent_by_name,
             COALESCE(r.recipients, 0) AS recipients,
             COALESCE(r.sent_count, 0) AS sent_count,
             COALESCE(r.failed_count, 0) AS failed_count,
             COALESCE(r.pending_count, 0) AS pending_count,
             CASE
               WHEN bm.sent_at > NOW() - make_interval(mins => $1)
                    AND (bm.status = 'draft' OR COALESCE(r.pending_count, 0) > 0)
                 THEN 'sending'
               ELSE bm.status
             END AS state
           FROM broadcast_messages bm
           LEFT JOIN users cu ON bm.created_by = cu.id
           LEFT JOIN users su ON bm.sent_by = su.id
           LEFT JOIN LATERAL (
             SELECT COUNT(*)::int AS recipients,
                    COUNT(*) FILTER (WHERE br.status = 'sent')::int AS sent_count,
                    COUNT(*) FILTER (WHERE br.status = 'failed')::int AS failed_count,
                    COUNT(*) FILTER (WHERE br.status = 'pending')::int AS pending_count
               FROM broadcast_recipients br
              WHERE br.message_id = bm.id
           ) r ON true
           ORDER BY bm.created_at DESC`,
          [CONFIG_BROADCAST_RESEND_COOLDOWN_MINUTES],
        );
        // The logo the mail itself carries (lib/email/email.ts), so a custom
        // LOGO_URL, which only the server can read, previews as it is mailed.
        return NextResponse.json({ messages: result.rows, logoUrl: LOGO_URL });
      }

      // The numbers the Send and Resend confirms state before anything goes
      // out: who the audience is today and what a send started now would mail.
      if (action === "audience") {
        const id = parseRowId(body.id);
        if (id === null) {
          return NextResponse.json(
            { error: "Invalid broadcast id" },
            { status: 400 },
          );
        }
        const message = await pool.query<{ segment_filter: unknown }>(
          `SELECT segment_filter FROM broadcast_messages WHERE id = $1`,
          [id],
        );
        if (message.rows.length === 0) {
          return NextResponse.json(
            { error: "Broadcast not found" },
            { status: 404 },
          );
        }
        const counts = await countBroadcastAudience(
          id,
          message.rows[0].segment_filter,
        );
        return NextResponse.json({ counts });
      }

      if (action === "send") {
        const id = parseRowId(body.id);
        if (id === null) {
          return NextResponse.json(
            { error: "Invalid broadcast id" },
            { status: 400 },
          );
        }

        const check = await pool.query<{
          title: string;
          segment_filter: unknown;
        }>(
          `SELECT title, segment_filter FROM broadcast_messages WHERE id = $1 AND status = 'draft'`,
          [id],
        );
        if (check.rows.length === 0) {
          return NextResponse.json(
            { error: "Broadcast not found or already sent" },
            { status: 404 },
          );
        }
        const broadcastTitle = check.rows[0].title || "Unknown";

        // A send that can reach nobody is refused here rather than queued.
        // It used to go through, mail nobody and be marked sent, which is how
        // a mistyped address looked exactly like a delivered broadcast.
        const counts = await countBroadcastAudience(
          id,
          check.rows[0].segment_filter,
        );
        if (counts.audience === 0) {
          return NextResponse.json(
            { error: emptyAudienceError(check.rows[0].segment_filter) },
            { status: 422 },
          );
        }

        // NOTE: status is flipped to 'sent' only AFTER the send loop below
        // finishes, not here. Marking it sent up front meant a crash or a
        // partial failure during delivery still showed the broadcast as fully
        // sent when many recipients never got it.
        //
        // sent_at is stamped here and is what the list reads as "sending": a
        // draft that was queued used to look like any other draft, Send now
        // and all, for as long as delivery took. The stamp is also the claim.
        // Two clicks cannot both queue the draft, and a draft whose delivery
        // died can be queued again once the resend cooldown has passed, which
        // resumes it (the recipient claim skips everyone already mailed).
        //
        // sent_by is set here too. Only the resend branch used to write it, so
        // a broadcast's first send left the column NULL and the list showed no
        // "sent by" until someone happened to resend it.
        const claimed = await pool.query(
          `UPDATE broadcast_messages SET sent_by = $1, sent_at = NOW()
            WHERE id = $2
              AND status = 'draft'
              AND (sent_at IS NULL
                   OR sent_at <= NOW() - make_interval(mins => $3))
            RETURNING id`,
          [user.id, id, CONFIG_BROADCAST_RESEND_COOLDOWN_MINUTES],
        );
        if (claimed.rows.length === 0) {
          return NextResponse.json(
            { error: "This broadcast is already being sent." },
            { status: 409 },
          );
        }

        await logAction(
          user.id,
          null,
          "broadcast_sent",
          `Sent broadcast: ${broadcastTitle}`,
          ip,
        );

        // Queue background job to send emails
        setTimeout(async () => {
          try {
            await deliverBroadcast(id);
            // Only now is the broadcast actually sent. A crash before this
            // leaves it 'draft', so sending it again once the cooldown has
            // passed resumes it (the per-page claim in deliverBroadcast means
            // already-delivered recipients aren't emailed again).
            await pool.query(
              `UPDATE broadcast_messages SET status = 'sent', sent_at = NOW() WHERE id = $1`,
              [id],
            );
          } catch (err) {
            console.error("[Broadcast] Background job failed:", err);
          }
        }, 100);

        return NextResponse.json({
          success: true,
          message: "Broadcast queued for sending",
          recipients: counts.toReach,
        });
      }

      if (action === "delete") {
        const { id } = body;
        // Get title for audit before deleting
        const titleResult = await pool.query<{
          title: string;
          status: string;
        }>(`SELECT title, status FROM broadcast_messages WHERE id = $1`, [id]);
        const broadcastTitle = titleResult.rows[0]?.title || "Unknown";

        // Only drafts, and not one that is being delivered right now: the
        // cascade would take its delivery rows with it mid-send. A queued
        // draft whose delivery died is deletable again once the list stops
        // showing it as sending (the same cooldown).
        const result = await pool.query(
          `DELETE FROM broadcast_messages
            WHERE id = $1
              AND status = 'draft'
              AND (sent_at IS NULL
                   OR sent_at <= NOW() - make_interval(mins => $2))
            RETURNING id`,
          [id, CONFIG_BROADCAST_RESEND_COOLDOWN_MINUTES],
        );
        if (result.rows.length === 0) {
          // A draft that missed the DELETE is one being delivered. Calling it
          // "sent" sent the operator looking for a broadcast that was not.
          if (titleResult.rows[0]?.status === "draft") {
            return NextResponse.json(
              {
                error:
                  "This broadcast is being sent. It can be deleted once delivery finishes.",
              },
              { status: 409 },
            );
          }
          return NextResponse.json(
            { error: "Cannot delete sent broadcasts" },
            { status: 400 },
          );
        }

        await logAction(
          user.id,
          null,
          "broadcast_deleted",
          `Deleted broadcast draft: ${broadcastTitle}`,
          ip,
        );

        return NextResponse.json({ success: true });
      }

      if (action === "resend") {
        const id = parseRowId(body.id);
        if (id === null) {
          return NextResponse.json(
            { error: "Invalid broadcast id" },
            { status: 400 },
          );
        }

        const existing = await pool.query<{
          status: string;
          segment_filter: unknown;
        }>(
          `SELECT status, segment_filter FROM broadcast_messages WHERE id = $1`,
          [id],
        );
        if (existing.rows[0]?.status !== "sent") {
          return NextResponse.json(
            { error: "Can only resend sent broadcasts" },
            { status: 400 },
          );
        }

        // What a resend does: it retries the deliveries that failed and
        // reaches anyone who has joined the audience since. Nobody who already
        // has it is mailed again, because the recipient claim in
        // deliverBroadcast only takes a row that is missing or 'failed'. The
        // panel used to say a resend went to everyone again, which it never
        // did, so "Send again" looked like a silent no-op. When there is
        // nothing to retry and nobody new, the resend is refused with that
        // reason instead of being queued to do nothing.
        const counts = await countBroadcastAudience(
          id,
          existing.rows[0].segment_filter,
        );
        if (counts.toReach === 0) {
          return NextResponse.json(
            {
              error:
                counts.audience === 0
                  ? emptyAudienceError(existing.rows[0].segment_filter)
                  : "Nothing to resend: every delivery succeeded and nobody has joined the audience since.",
            },
            { status: 409 },
          );
        }

        // Claim the resend, rather than checking then writing.
        //
        // A resend leaves status = 'sent', so a status guard alone is
        // satisfied every time: a double-clicked button queued the same
        // delivery twice, and there was no rate limit either. The cooldown
        // lives in the UPDATE's WHERE, so two concurrent requests cannot both
        // win it, and the row itself is the lock. The status was read above,
        // so a claim that loses here lost to the cooldown.
        const claimed = await pool.query<{ id: number; title: string }>(
          `UPDATE broadcast_messages
              SET sent_by = $1, sent_at = NOW()
            WHERE id = $2
              AND status = 'sent'
              AND (sent_at IS NULL
                   OR sent_at <= NOW() - make_interval(mins => $3))
            RETURNING id, title`,
          [user.id, id, CONFIG_BROADCAST_RESEND_COOLDOWN_MINUTES],
        );

        if (claimed.rows.length === 0) {
          return NextResponse.json(
            {
              error: `This broadcast was sent within the last ${CONFIG_BROADCAST_RESEND_COOLDOWN_MINUTES} minutes. Try the resend again after that.`,
            },
            { status: 429 },
          );
        }

        const broadcastTitle = claimed.rows[0]?.title || "Unknown";

        await logAction(
          user.id,
          null,
          "broadcast_resent",
          `Resent broadcast: ${broadcastTitle} (retrying ${counts.failed} failed, ${counts.newRecipients} new)`,
          ip,
        );

        // Queue background job to send emails again
        setTimeout(async () => {
          try {
            await deliverBroadcast(id);
          } catch (err) {
            console.error("[Broadcast] Background job failed:", err);
          }
        }, 100);

        return NextResponse.json({
          success: true,
          message: "Broadcast resent",
          retried: counts.failed,
          newRecipients: counts.newRecipients,
        });
      }
    }

    return NextResponse.json({ error: "Unknown section" }, { status: 400 });
  } catch (error) {
    console.error("[Admin API] Error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
});
