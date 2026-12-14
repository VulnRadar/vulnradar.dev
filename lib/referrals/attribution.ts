import pool from "@/lib/database/db";
import { cookiesRequireHttps } from "@/lib/auth/cookie-secure";
import { HOST_COOKIE_PREFIX } from "@/lib/auth/cookie-names";
import { getSetting } from "@/lib/config/runtime-config";
import { logError } from "@/lib/logging/log";
import { canJoin } from "@/lib/referrals/eligibility";
import { isReferralProgramOn } from "@/lib/referrals/program";
import { normaliseReferralCode } from "@/lib/referrals/code";
import { referralHash } from "@/lib/referrals/ledger";
import {
  judgeSignup,
  networkPrefix,
  normaliseEmail,
} from "@/lib/referrals/abuse";

const REFERRAL_COOKIE_BASE = "vr_ref";

/**
 * `__Host-vr_ref` over HTTPS, as lib/auth/cookie-names.ts names the session:
 * a sibling subdomain must not be able to plant a code and collect the reward
 * for whoever signs up next.
 */
export function referralCookieName(): string {
  return cookiesRequireHttps()
    ? HOST_COOKIE_PREFIX + REFERRAL_COOKIE_BASE
    : REFERRAL_COOKIE_BASE;
}

export type ReferralSource = "link" | "form";

/** RF9: a link open is one more on the code's counter for today, and nothing
 *  else is stored about the visit. */
export async function countLinkOpen(code: string): Promise<void> {
  await pool.query(
    `INSERT INTO referral_click_days (code, day, clicks)
     VALUES ($1, CURRENT_DATE, 1)
     ON CONFLICT (code, day) DO UPDATE SET clicks = referral_click_days.clicks + 1`,
    [code],
  );
}

/**
 * Which code a new account is attributed to. The form's value wins when the
 * body carries one, so a visitor can type a friend's code or remove the one
 * shown ("" means no referral); otherwise the cookie a /r/<code> link set.
 * A typed code is resolved on the server like any other, never trusted.
 */
export function pickReferralCode(
  bodyRef: unknown,
  cookieRef: string | undefined,
): { code: string | null; source: ReferralSource } {
  const fromCookie = normaliseReferralCode(cookieRef);
  if (typeof bodyRef === "string") {
    const typed = normaliseReferralCode(bodyRef);
    return { code: typed, source: typed === fromCookie ? "link" : "form" };
  }
  return { code: fromCookie, source: "link" };
}

/**
 * The referral line /signup shows: the code it will use (the link's ?ref,
 * else the HttpOnly cookie no script can read) and the discount percent, an
 * admin setting. Null while the program is off or without a code. A code is
 * only shape-checked, never looked up, so the page cannot be used to test
 * which codes exist; the sign-up resolves it.
 */
export async function signupReferral(
  ref: unknown,
  cookieRef: string | undefined,
): Promise<{ code: string; discountPercent: number } | null> {
  try {
    if (!(await isReferralProgramOn())) return null;
    const code = normaliseReferralCode(ref) ?? normaliseReferralCode(cookieRef);
    if (!code) return null;
    return {
      code,
      discountPercent: await getSetting("REFERRAL_DISCOUNT_PERCENT"),
    };
  } catch (err) {
    logError("referrals", "reading the sign-up offer failed", err);
    return null;
  }
}

export interface AttachInput {
  userId: number;
  email: string;
  code: string | null;
  ip: string;
  source: ReferralSource;
}

/**
 * Attribute a just-created account to a referral code (RF3, RF8). Runs after
 * the users row exists and never fails the sign-up: every error is logged and
 * the account simply has no referral.
 *
 * Writes nothing when there is no code, the program is off, the code is not an
 * active one, or its owner no longer passes canJoin. Otherwise one referrals
 * row: rejected with its reason when a rule says so, or signed_up, on hold
 * when a hold rule fired. A second sign-up by the same mailbox meets the
 * UNIQUE on referee_email_hash and writes nothing (one referee, one row, ever).
 */
export async function attachReferral(input: AttachInput): Promise<void> {
  try {
    if (!input.code || !(await isReferralProgramOn())) return;

    const owner = await pool.query<{
      user_id: number;
      email: string;
      email_verified_at: Date | null;
      disabled_at: Date | null;
      role: string | null;
    }>(
      `SELECT rc.user_id, u.email, u.email_verified_at, u.disabled_at, u.role
         FROM referral_codes rc
         JOIN users u ON u.id = rc.user_id
        WHERE rc.code = $1 AND rc.disabled_at IS NULL AND rc.left_at IS NULL`,
      [input.code],
    );
    const referrer = owner.rows[0];
    if (!referrer) return;
    const eligible = await canJoin({
      emailVerifiedAt: referrer.email_verified_at,
      disabledAt: referrer.disabled_at,
      role: referrer.role,
    });
    if (!eligible.ok) return;

    const referee = await pool.query<{ role: string | null }>(
      "SELECT role FROM users WHERE id = $1",
      [input.userId],
    );

    const verdict = await judgeSignup({
      code: input.code,
      referrerId: referrer.user_id,
      referrerEmail: referrer.email,
      refereeId: input.userId,
      refereeEmail: input.email,
      refereeRole: referee.rows[0]?.role ?? null,
      refereeIp: input.ip,
    });
    const network = networkPrefix(input.ip);

    const holdReason = verdict.state === "signed_up" ? verdict.hold : null;
    const rejectReason = verdict.state === "rejected" ? verdict.reason : null;
    // One statement, so the row and its first event exist together or not at
    // all; a conflict inserts neither.
    await pool.query(
      `WITH ins AS (
         INSERT INTO referrals (referrer_user_id, referee_user_id, referee_email_hash,
                                code, state, on_hold, hold_reason, reject_reason,
                                source, signup_network_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT DO NOTHING
         RETURNING id
       )
       INSERT INTO referral_events (referral_id, from_state, to_state, actor_kind, reason)
       SELECT id, NULL, $5, 'system', COALESCE($8, $7) FROM ins`,
      [
        referrer.user_id,
        input.userId,
        referralHash(normaliseEmail(input.email)),
        input.code,
        verdict.state,
        holdReason !== null,
        holdReason,
        rejectReason,
        input.source,
        network ? referralHash(network) : null,
      ],
    );
  } catch (err) {
    logError("referrals", "attaching a referral at sign-up failed", err, {
      userId: input.userId,
    });
  }
}
