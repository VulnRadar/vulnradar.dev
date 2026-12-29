import { findBlockingTeams } from "@/lib/auth/team-ownership-guard";
import { getSession } from "@/lib/auth";
import { getUserApiKeys } from "@/lib/api/api-keys";
import pool from "@/lib/database/db";
import { BILLING_ENABLED } from "@/lib/config/constants";
import { getSettings } from "@/lib/config/runtime-config";
import { resolveEffectivePlan } from "@/lib/rate-limiting/daily-limits";
import { readReferralSettings } from "@/lib/referrals/program";
import type { AccountShape } from "@/components/profile/account-shape";
import { hasOwnAiConfig } from "@/lib/billing/github-review-usage";
import { isEmailConfigured } from "@/lib/email/email";

/** What app/profile/layout.tsx hands the skeletons. A hint only: the caller
 *  turns a slow or failed read into null and they draw a new account. */
export async function loadAccountShape(): Promise<AccountShape | null> {
  const session = await getSession();
  if (!session) return null;
  const [result, settings] = await Promise.all([
    pool.query(
      `SELECT u.totp_enabled, u.two_factor_method, u.backup_codes, u.plan,
              u.role, u.scans_private_by_default,
              (u.password_hash IS NOT NULL) AS has_password,
              (u.discord_id IS NOT NULL OR EXISTS (
                SELECT 1 FROM discord_connections d WHERE d.user_id = u.id
              )) AS discord,
              (SELECT g.plan FROM gifted_subscriptions g
                WHERE g.user_id = u.id AND g.revoked_at IS NULL
                  AND g.expires_at > NOW() LIMIT 1) AS gifted_plan,
              a.use_vulnradar_ai, a.ai_disabled
         FROM users u
         LEFT JOIN user_ai_configs a ON a.user_id = u.id
        WHERE u.id = $1`,
      [session.userId],
    ),
    getSettings(["BILLING_ENABLED", "REFERRALS_ENABLED"]),
  ]);
  const row = result.rows[0];
  if (!row) return null;
  const plan = resolveEffectivePlan(row);
  const referrals =
    BILLING_ENABLED && settings.BILLING_ENABLED && settings.REFERRALS_ENABLED;
  const [referral, ownKey, blockingTeams, keys] = await Promise.all([
    referrals ? readReferralSettings() : null,
    hasOwnAiConfig(session.userId),
    findBlockingTeams(pool, session.userId),
    getUserApiKeys(session.userId),
  ]);
  return {
    hasPassword: row.has_password ?? true,
    twoFactor: !row.totp_enabled
      ? null
      : row.two_factor_method === "email"
        ? "email"
        : "app",
    backupCodes: countCodes(row.backup_codes),
    discordConnected: Boolean(row.discord),
    discordBot: Boolean(
      process.env.DISCORD_BOT_TOKEN && process.env.DISCORD_GUILD_ID,
    ),
    plan: plan === "staff" ? "pro" : (plan ?? "free"),
    referral,
    scansPrivate: Boolean(row.scans_private_by_default),
    ownAi: row.use_vulnradar_ai === false,
    ownKey,
    aiDisabled: Boolean(row.ai_disabled),
    emailConfigured: isEmailConfigured(),
    blockingTeams,
    apiKeys: keys
      .filter((key) => !key.revoked_at)
      .map((key) => ({
        scopes: key.scopes ?? null,
        used: Boolean(key.last_used_at),
        expiresAt: key.expires_at
          ? new Date(key.expires_at).toISOString()
          : null,
        usageToday: key.usage_today,
        dailyLimit: key.daily_limit,
      })),
  };
}

function countCodes(json: string | null): number {
  try {
    const codes: unknown = JSON.parse(json ?? "[]");
    return Array.isArray(codes) ? codes.length : 0;
  } catch {
    return 0;
  }
}
