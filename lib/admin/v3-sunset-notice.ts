/**
 * Who the API v3 sunset notice goes to, and the send itself.
 *
 * Server-only. The stages and the message live in lib/email/campaigns.ts,
 * which the admin panel imports too; this is the half that reads the database.
 * Admin > API Versions (app/api/internal/admin/api-key-versions/route.ts) is
 * the only caller: the notice goes out when an admin clicks, never on a timer.
 */
import pool from "@/lib/database/db";
import { logError } from "@/lib/logging/log";
import { pluralize } from "@/lib/ui/plural";
import { sendNotificationEmail } from "@/lib/notifications/notifications";
import {
  V3_SUNSET_RECENT_DAYS,
  isV3SunsetStageId,
  type V3SunsetAudience,
  type V3SunsetKey,
  type V3SunsetStageId,
} from "@/lib/email/campaigns";
import { v3SunsetNotice } from "@/lib/email/v3-sunset-email";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";

export interface V3SunsetRecipient {
  userId: number;
  email: string;
  /** The keys of theirs that put them in the audience, most recently used first. */
  keys: V3SunsetKey[];
}

// Live keys on accounts that can still sign in. A disabled account cannot act
// on the notice, and a revoked or expired key will never call anything again.
const LIVE_KEYS = `FROM api_keys ak
       JOIN users u ON u.id = ak.user_id
      WHERE ak.revoked_at IS NULL
        AND (ak.expires_at IS NULL OR ak.expires_at > NOW())
        AND u.disabled_at IS NULL`;

export async function selectV3SunsetAudience(
  audience: V3SunsetAudience,
): Promise<V3SunsetRecipient[]> {
  const { rows } = await pool.query<{
    user_id: number;
    email: string;
    name: string;
    key_prefix: string;
    last_used_api_version: "v3" | "v4" | null;
    last_used_client: string | null;
  }>(
    `SELECT u.id AS user_id, u.email, ak.name, ak.key_prefix,
            ak.last_used_api_version, ak.last_used_client
       ${LIVE_KEYS}
        AND CASE $1::text
              WHEN 'recent'
                THEN ak.last_used_at >= NOW() - make_interval(days => $2::int)
              ELSE ak.last_used_api_version = 'v3'
            END
      ORDER BY u.id, ak.last_used_at DESC NULLS LAST, ak.id`,
    [audience, V3_SUNSET_RECENT_DAYS],
  );

  const byOwner = new Map<number, V3SunsetRecipient>();
  for (const row of rows) {
    let recipient = byOwner.get(row.user_id);
    if (!recipient) {
      recipient = { userId: row.user_id, email: row.email, keys: [] };
      byOwner.set(row.user_id, recipient);
    }
    recipient.keys.push({
      keyName: row.name,
      keyPrefix: row.key_prefix,
      lastUsedApiVersion: row.last_used_api_version,
      lastUsedClient: row.last_used_client,
    });
  }
  return [...byOwner.values()];
}

/** Owners in each audience, before preferences and unverified addresses. */
export async function countV3SunsetAudiences(): Promise<
  Record<V3SunsetAudience, number>
> {
  const { rows } = await pool.query<{ recent: number; v3: number }>(
    `SELECT COUNT(DISTINCT ak.user_id) FILTER (
              WHERE ak.last_used_at >= NOW() - make_interval(days => $1::int)
            )::int AS recent,
            COUNT(DISTINCT ak.user_id) FILTER (
              WHERE ak.last_used_api_version = 'v3'
            )::int AS v3
       ${LIVE_KEYS}`,
    [V3_SUNSET_RECENT_DAYS],
  );
  return { recent: rows[0]?.recent ?? 0, v3: rows[0]?.v3 ?? 0 };
}

/**
 * The audit row's details. The stage leads so lastV3SunsetSends can read it
 * back: the audit row is the record of a send, so it is also the one place
 * that says when each stage last went out.
 */
export function v3SunsetSendDetails(
  stage: V3SunsetStageId,
  owners: number,
): string {
  return `stage ${stage}, ${pluralize(owners, "key owner")}`;
}

/** When each stage last went out, newest first per stage. */
export async function lastV3SunsetSends(): Promise<
  Partial<Record<V3SunsetStageId, string>>
> {
  const { rows } = await pool.query<{
    details: string | null;
    created_at: Date;
  }>(
    `SELECT details, created_at FROM admin_audit_log
      WHERE action = 'api_v3_sunset_notice_sent'
      ORDER BY created_at DESC
      LIMIT 100`,
  );
  const out: Partial<Record<V3SunsetStageId, string>> = {};
  for (const row of rows) {
    const stage = /^stage (\S+),/.exec(row.details ?? "")?.[1];
    if (isV3SunsetStageId(stage) && !out[stage]) {
      out[stage] = new Date(row.created_at).toISOString();
    }
  }
  return out;
}

/**
 * Runs `send` while this process holds the lock for one stage, or returns null
 * when another admin's send of that stage is already in flight. The cooldown
 * check and the audit row both happen inside `send`, so two admins clicking
 * Send together cannot both pass the check and mail every owner twice.
 *
 * A session lock on a dedicated connection rather than a transaction one:
 * logAction writes through the pool, so its row has to be committed before
 * the lock is let go for the next admin's check to see it.
 */
export async function withV3SunsetSendLock<T>(
  stage: V3SunsetStageId,
  send: () => Promise<T>,
): Promise<T | null> {
  const key = `v3-sunset-send:${stage}`;
  const client = await pool.connect();
  let unlocked = true;
  try {
    const { rows } = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock(hashtext($1)) AS locked",
      [key],
    );
    if (!rows[0]?.locked) return null;
    unlocked = false;
    try {
      return await send();
    } finally {
      await client
        .query("SELECT pg_advisory_unlock(hashtext($1))", [key])
        .then(() => {
          unlocked = true;
        })
        .catch((err) =>
          logError("v3-sunset-notice", "could not release the send lock", err),
        );
    }
  } finally {
    // A connection that still holds the lock is destroyed, which drops it,
    // rather than handed back to the pool holding it.
    client.release(!unlocked);
  }
}

const SEND_CONCURRENCY = 5;

/**
 * One message per owner, naming their keys. Bounded concurrency for the same
 * reason the broadcast sender has it: one SMTP connection per recipient at
 * once takes the transport down on the first large send.
 *
 * sendNotificationEmail applies the API key activity preference, the
 * deployment's email switch and the verified-address rule, and carries the
 * one-click unsubscribe for that preference only. Never throws: a failed
 * recipient is logged and counted.
 */
export async function deliverV3SunsetNotice(
  stage: V3SunsetStageId,
  sunset: string,
  recipients: readonly V3SunsetRecipient[],
): Promise<{ sent: number; skipped: number; failed: number }> {
  const tally = { sent: 0, skipped: 0, failed: 0 };
  for (let i = 0; i < recipients.length; i += SEND_CONCURRENCY) {
    await Promise.all(
      recipients.slice(i, i + SEND_CONCURRENCY).map(async (recipient) => {
        try {
          const sent = await sendNotificationEmail({
            userId: recipient.userId,
            userEmail: recipient.email,
            type: "api_keys",
            emailContent: await v3SunsetNotice(
              stage,
              { sunset, keys: recipient.keys },
              await resolveRecipientLocale({ userId: recipient.userId }),
            ),
          });
          tally[sent ? "sent" : "skipped"]++;
        } catch (err) {
          tally.failed++;
          logError("v3-sunset-notice", "could not send the notice", err, {
            userId: recipient.userId,
            stage,
          });
        }
      }),
    );
  }
  return tally;
}
