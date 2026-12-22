import pool from "@/lib/database/db";
import { RATE_LIMIT_DEFAULTS } from "@/lib/config/constants";
import type { SettingKey } from "@/lib/config/registry";
import { getSettings } from "@/lib/config/runtime-config";
import { getClientIp } from "@/lib/api/request-utils";
import { emitAuditEvent } from "@/lib/audit/record";
import { globalSingleton } from "@/lib/runtime/global-singleton";

export type RateLimitName = keyof typeof RATE_LIMIT_DEFAULTS;

type RateLimitPair = { maxAttempts: number; windowSeconds: number };

/**
 * Named limits whose cap and window are admin-editable, mapped to their
 * registry keys as [attempts, window in minutes]. Every current named limit
 * has an entry; the lookup still falls back to the shipped default for any
 * future limit added to RATE_LIMITS before it gets a registry entry.
 */
const CONFIGURABLE_LIMITS: Partial<
  Record<RateLimitName, readonly [SettingKey, SettingKey]>
> = {
  login: ["RATE_LIMIT_LOGIN_ATTEMPTS", "RATE_LIMIT_LOGIN_WINDOW_MINUTES"],
  signup: ["RATE_LIMIT_SIGNUP_ATTEMPTS", "RATE_LIMIT_SIGNUP_WINDOW_MINUTES"],
  forgotPassword: [
    "RATE_LIMIT_FORGOT_PASSWORD_ATTEMPTS",
    "RATE_LIMIT_FORGOT_PASSWORD_WINDOW_MINUTES",
  ],
  signupEmail: [
    "RATE_LIMIT_SIGNUP_EMAIL_ATTEMPTS",
    "RATE_LIMIT_SIGNUP_EMAIL_WINDOW_MINUTES",
  ],
  forgotPasswordEmail: [
    "RATE_LIMIT_FORGOT_PASSWORD_EMAIL_ATTEMPTS",
    "RATE_LIMIT_FORGOT_PASSWORD_EMAIL_WINDOW_MINUTES",
  ],
  domainAdd: [
    "RATE_LIMIT_DOMAIN_ADD_ATTEMPTS",
    "RATE_LIMIT_DOMAIN_ADD_WINDOW_MINUTES",
  ],
  domainVerify: [
    "RATE_LIMIT_DOMAIN_VERIFY_ATTEMPTS",
    "RATE_LIMIT_DOMAIN_VERIFY_WINDOW_MINUTES",
  ],
  api: ["RATE_LIMIT_API_REQUESTS", "RATE_LIMIT_API_WINDOW_MINUTES"],
  scan: ["RATE_LIMIT_SCAN_REQUESTS", "RATE_LIMIT_SCAN_WINDOW_MINUTES"],
  bulkScan: [
    "RATE_LIMIT_BULK_SCAN_REQUESTS",
    "RATE_LIMIT_BULK_SCAN_WINDOW_MINUTES",
  ],
  browserSession: [
    "RATE_LIMIT_BROWSER_SESSION_ATTEMPTS",
    "RATE_LIMIT_BROWSER_SESSION_WINDOW_MINUTES",
  ],
  aiChat: ["RATE_LIMIT_AI_CHAT_ATTEMPTS", "RATE_LIMIT_AI_CHAT_WINDOW_MINUTES"],
  aiVerify: [
    "RATE_LIMIT_AI_VERIFY_ATTEMPTS",
    "RATE_LIMIT_AI_VERIFY_WINDOW_MINUTES",
  ],
  aiSummary: [
    "RATE_LIMIT_AI_SUMMARY_ATTEMPTS",
    "RATE_LIMIT_AI_SUMMARY_WINDOW_MINUTES",
  ],
  adminReauth: [
    "RATE_LIMIT_ADMIN_REAUTH_ATTEMPTS",
    "RATE_LIMIT_ADMIN_REAUTH_WINDOW_MINUTES",
  ],
  billingVerify: [
    "RATE_LIMIT_BILLING_VERIFY_ATTEMPTS",
    "RATE_LIMIT_BILLING_VERIFY_WINDOW_MINUTES",
  ],
  teamInvite: [
    "RATE_LIMIT_TEAM_INVITE_ATTEMPTS",
    "RATE_LIMIT_TEAM_INVITE_WINDOW_MINUTES",
  ],
  scanTags: [
    "RATE_LIMIT_SCAN_TAGS_ATTEMPTS",
    "RATE_LIMIT_SCAN_TAGS_WINDOW_MINUTES",
  ],
  publicScans: [
    "RATE_LIMIT_PUBLIC_SCANS_ATTEMPTS",
    "RATE_LIMIT_PUBLIC_SCANS_WINDOW_MINUTES",
  ],
  twoFactorVerify: [
    "RATE_LIMIT_2FA_VERIFY_ATTEMPTS",
    "RATE_LIMIT_2FA_VERIFY_WINDOW_MINUTES",
  ],
  supportTicketCreate: [
    "RATE_LIMIT_SUPPORT_TICKET_CREATE_ATTEMPTS",
    "RATE_LIMIT_SUPPORT_TICKET_CREATE_WINDOW_MINUTES",
  ],
  supportTicketStatus: [
    "RATE_LIMIT_SUPPORT_TICKET_STATUS_ATTEMPTS",
    "RATE_LIMIT_SUPPORT_TICKET_STATUS_WINDOW_MINUTES",
  ],
  contactForm: [
    "RATE_LIMIT_CONTACT_FORM_ATTEMPTS",
    "RATE_LIMIT_CONTACT_FORM_WINDOW_MINUTES",
  ],
  reputation: [
    "RATE_LIMIT_REPUTATION_REQUESTS",
    "RATE_LIMIT_REPUTATION_WINDOW_MINUTES",
  ],
  authMe: ["RATE_LIMIT_AUTH_ME_REQUESTS", "RATE_LIMIT_AUTH_ME_WINDOW_MINUTES"],
};

/** Resolve a named limit through the admin settings resolver. */
export async function getRateLimit(
  name: RateLimitName,
): Promise<RateLimitPair> {
  const keys = CONFIGURABLE_LIMITS[name];
  if (!keys) return RATE_LIMIT_DEFAULTS[name];

  const resolved = await getSettings(keys);
  return {
    maxAttempts: Number(resolved[keys[0]]),
    windowSeconds: Number(resolved[keys[1]]) * 60,
  };
}

/**
 * Either name a limit and let the resolver supply the numbers, or pass the
 * numbers directly for a one-off gate that has no registry entry.
 */
type RateLimitConfig =
  | {
      key: string;
      limit: RateLimitName;
      maxAttempts?: number;
      windowSeconds?: number;
    }
  | {
      key: string;
      limit?: undefined;
      maxAttempts: number;
      windowSeconds: number;
    };

interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  /** The cap and window that were applied, admin overrides included. */
  limit: number;
  windowSeconds: number;
  /** Until the window rolls over, whether or not the attempt was allowed. */
  resetSeconds: number;
}

/**
 * One refusal is a client retrying too early; a run of them from one address
 * in one limit is somebody hammering it, and that is worth an audit row.
 * Counted in memory, per process, by the limit's class (the key's prefix,
 * never the key: the rest holds account ids and hashed addresses) and the
 * client address. The row goes out when the count reaches BURST_BLOCKS within
 * BURST_WINDOW_MS, so a flood writes at most one per window here, and the
 * registry's ten-minute window per class and address thins that further.
 */
const BURST_BLOCKS = 25;
const BURST_WINDOW_MS = 60_000;
const BURST_MAX_KEYS = 1000;
const bursts = globalSingleton(
  "vulnradar.rate-limit.bursts",
  () => new Map<string, { start: number; count: number }>(),
);

async function noteBlocked(key: string): Promise<void> {
  const colon = key.indexOf(":");
  const bucket = colon > 0 ? key.slice(0, colon) : "unnamed";
  let ip: string | null = null;
  try {
    ip = await getClientIp();
  } catch {
    // Outside a request (a worker's own limit): counted per class alone.
  }
  const id = `${bucket}|${ip ?? ""}`;
  const now = Date.now();
  let entry = bursts.get(id);
  if (!entry || now - entry.start >= BURST_WINDOW_MS) {
    if (!entry && bursts.size >= BURST_MAX_KEYS) {
      for (const [k, v] of bursts) {
        if (now - v.start >= BURST_WINDOW_MS) bursts.delete(k);
      }
      // Still full: forget the oldest rather than grow.
      if (bursts.size >= BURST_MAX_KEYS) {
        bursts.delete(bursts.keys().next().value as string);
      }
    }
    entry = { start: now, count: 0 };
    bursts.set(id, entry);
  }
  entry.count += 1;
  if (entry.count === BURST_BLOCKS) {
    emitAuditEvent({
      event: "security.rate_limit_burst",
      ip,
      metadata: {
        bucket,
        blocked: entry.count,
        windowSeconds: BURST_WINDOW_MS / 1000,
      },
    });
  }
}

export function _resetRateLimitBurstsForTests(): void {
  bursts.clear();
}

export async function checkRateLimit(
  config: RateLimitConfig,
): Promise<RateLimitResult> {
  const { key } = config;
  const { maxAttempts, windowSeconds } = config.limit
    ? await getRateLimit(config.limit)
    : { maxAttempts: config.maxAttempts, windowSeconds: config.windowSeconds };

  const now = new Date();
  const windowStart = new Date(now.getTime() - windowSeconds * 1000);

  // rate-limit: quantize `now` to the start of the current window
  // so the UPSERT's UNIQUE(key, window_start) constraint matches
  // requests that land in the same bucket. Without this, an
  // attacker firing N requests in 1 ms gets N distinct buckets each
  // starting at count=1, bypassing the cap entirely.
  //
  // Bucket boundary = floor(epoch_ms / window_ms) * window_ms.
  //
  // Read every shipped number as a ceiling of 2x maxAttempts, not
  // maxAttempts. This is a FIXED window, not a sliding one, so a caller who
  // spends the whole cap in the last instant of one bucket and the whole cap
  // in the first instant of the next gets 2 x maxAttempts inside one
  // window's duration: 10 login attempts in 15 minutes rather than 5
  // (AUDIT-012#abuse-13). That is the deliberate residual of the
  // quantisation, which fixes the strictly worse bug described above, and it
  // is not the only defence: the per-account counters (login-fail:<sha256 of the
  // address>, and the 2FA-verify equivalent) are what actually bound an attack on one
  // account. Tightening it means a two-bucket weighted sliding window,
  // reading the current and previous bucket in one statement and rejecting
  // when prev * (1 - elapsed/windowMs) + curr >= maxAttempts.
  const windowMs = windowSeconds * 1000;
  const bucketStart = new Date(Math.floor(now.getTime() / windowMs) * windowMs);

  const window = {
    limit: maxAttempts,
    windowSeconds,
    resetSeconds: Math.max(
      1,
      Math.ceil((bucketStart.getTime() + windowMs - now.getTime()) / 1000),
    ),
  };
  // Retry-after equals how long until the bucket rolls over.
  const denied = (): RateLimitResult => ({
    allowed: false,
    remaining: 0,
    retryAfterSeconds: window.resetSeconds,
    ...window,
  });

  // The upsert's guard only covers the DO UPDATE branch. A fresh INSERT is
  // not subject to it, so a cap of zero has to be refused before the write.
  if (maxAttempts <= 0) return denied();

  // One guarded statement. Either it inserts a fresh row (count 1), or it
  // increments an in-window row still under the cap, or the WHERE fails and
  // no row comes back. Postgres re-checks the WHERE against the locked row, so
  // concurrent attempts cannot both squeeze under the cap, and a refused
  // attempt writes nothing. This used to increment unconditionally and put
  // the count back with a second UPDATE, which turned every refusal into two
  // writes and left a window in which the bucket read as over its cap.
  const result = await pool.query<{ count: string }>(
    `INSERT INTO rate_limits (key, "count", window_start)
     VALUES ($1, 1, $2)
     ON CONFLICT (key, window_start)
     DO UPDATE SET "count" = rate_limits."count" + 1
       WHERE rate_limits."count" < $3
     RETURNING "count"`,
    [key, bucketStart, maxAttempts],
  );

  if (result.rows.length === 0) {
    await noteBlocked(key);
    return denied();
  }
  const count = Number(result.rows[0].count);

  // Trim this key's older buckets when this attempt opened a new one, which
  // is the only moment a new stale row can have appeared. Doing it first, on
  // every call, added a write to each request and to each refusal.
  if (count === 1) {
    await pool.query(
      "DELETE FROM rate_limits WHERE key = $1 AND window_start < $2",
      [key, windowStart],
    );
  }

  return {
    allowed: true,
    remaining: Math.max(0, maxAttempts - count),
    retryAfterSeconds: 0,
    ...window,
  };
}

/**
 * Drop every bucket for `key`, so the next attempt starts from zero.
 *
 * Exists for counters that record FAILURES and should be forgiven by a
 * success: the per-account failed-login counter is the only such case today.
 * Without it a lockout window had to expire on its own even after the real
 * owner proved they hold the password.
 *
 * Best-effort by design: the caller is on a success path, so a transient DB
 * error here must never turn a valid sign-in into an error.
 */
export async function resetRateLimit(key: string): Promise<void> {
  try {
    await pool.query("DELETE FROM rate_limits WHERE key = $1", [key]);
  } catch (err) {
    console.error("[rate-limit] failed to reset key:", err);
  }
}

/**
 * Rate limit configs, each tagged with its own name. Spreading one into
 * checkRateLimit (`...RATE_LIMITS.login`) carries the name along, which is
 * what lets the call resolve the live admin value. The numbers stay on the
 * object so a caller that reads them for a message still gets something
 * sensible.
 *
 * Prefer this over the identically named export in lib/config/constants.ts:
 * that one is the shipped default table and is not resolver-aware.
 */
export const RATE_LIMITS = {
  login: { limit: "login", ...RATE_LIMIT_DEFAULTS.login },
  forgotPassword: {
    limit: "forgotPassword",
    ...RATE_LIMIT_DEFAULTS.forgotPassword,
  },
  signup: { limit: "signup", ...RATE_LIMIT_DEFAULTS.signup },
  signupEmail: { limit: "signupEmail", ...RATE_LIMIT_DEFAULTS.signupEmail },
  forgotPasswordEmail: {
    limit: "forgotPasswordEmail",
    ...RATE_LIMIT_DEFAULTS.forgotPasswordEmail,
  },
  domainAdd: { limit: "domainAdd", ...RATE_LIMIT_DEFAULTS.domainAdd },
  domainVerify: { limit: "domainVerify", ...RATE_LIMIT_DEFAULTS.domainVerify },
  api: { limit: "api", ...RATE_LIMIT_DEFAULTS.api },
  scan: { limit: "scan", ...RATE_LIMIT_DEFAULTS.scan },
  bulkScan: { limit: "bulkScan", ...RATE_LIMIT_DEFAULTS.bulkScan },
  browserSession: {
    limit: "browserSession",
    ...RATE_LIMIT_DEFAULTS.browserSession,
  },
  aiChat: { limit: "aiChat", ...RATE_LIMIT_DEFAULTS.aiChat },
  aiVerify: { limit: "aiVerify", ...RATE_LIMIT_DEFAULTS.aiVerify },
  aiSummary: { limit: "aiSummary", ...RATE_LIMIT_DEFAULTS.aiSummary },
  adminReauth: { limit: "adminReauth", ...RATE_LIMIT_DEFAULTS.adminReauth },
  billingVerify: {
    limit: "billingVerify",
    ...RATE_LIMIT_DEFAULTS.billingVerify,
  },
  teamInvite: { limit: "teamInvite", ...RATE_LIMIT_DEFAULTS.teamInvite },
  scanTags: { limit: "scanTags", ...RATE_LIMIT_DEFAULTS.scanTags },
  publicScans: { limit: "publicScans", ...RATE_LIMIT_DEFAULTS.publicScans },
  twoFactorVerify: {
    limit: "twoFactorVerify",
    ...RATE_LIMIT_DEFAULTS.twoFactorVerify,
  },
  supportTicketCreate: {
    limit: "supportTicketCreate",
    ...RATE_LIMIT_DEFAULTS.supportTicketCreate,
  },
  supportTicketStatus: {
    limit: "supportTicketStatus",
    ...RATE_LIMIT_DEFAULTS.supportTicketStatus,
  },
  contactForm: { limit: "contactForm", ...RATE_LIMIT_DEFAULTS.contactForm },
  reputation: { limit: "reputation", ...RATE_LIMIT_DEFAULTS.reputation },
  authMe: { limit: "authMe", ...RATE_LIMIT_DEFAULTS.authMe },
} as const satisfies Record<RateLimitName, RateLimitPair & { limit: string }>;
