import { NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import pool from "@/lib/database/db";
import { ApiResponse, parseBody, withErrorHandling } from "@/lib/api/api-utils";
import { checkRateLimit } from "@/lib/rate-limiting/rate-limit";
import { resolveAppUrl } from "@/lib/config/runtime-config";
import { ERROR_MESSAGES, ROUTES } from "@/lib/config/constants";
import { refuseWhileImpersonating } from "@/lib/auth/impersonation-guard";
import {
  isReferralProgramOn,
  readReferralSettings,
} from "@/lib/referrals/program";
import { REFERRAL_TERMS_VERSION } from "@/lib/referrals/states";
import { canJoin } from "@/lib/referrals/eligibility";
import { joinWithNewCode, REFERRAL_BADGE } from "@/lib/referrals/code";

const JOIN_LEAVE_PER_HOUR = 5;

async function joinCandidate(userId: number) {
  const result = await pool.query<{
    email_verified_at: Date | null;
    disabled_at: Date | null;
    role: string | null;
  }>("SELECT email_verified_at, disabled_at, role FROM users WHERE id = $1", [
    userId,
  ]);
  const row = result.rows[0];
  return {
    emailVerifiedAt: row?.email_verified_at ?? null,
    disabledAt: row?.disabled_at ?? null,
    role: row?.role ?? null,
  };
}

function shareLink(baseUrl: string, code: string): string {
  return `${baseUrl}${ROUTES.REFERRAL_LINK}/${code}`;
}

/**
 * GET /api/internal/referrals: the signed-in member's own referral standing.
 * Counts and amounts only, computed from rows where they are the referrer;
 * nothing here identifies who signed up (RF11).
 */
export const GET = withErrorHandling(async (request: Request) => {
  const session = await getSession();
  if (!session) return ApiResponse.unauthorized(ERROR_MESSAGES.UNAUTHORIZED);
  if (!(await isReferralProgramOn())) return ApiResponse.notFound();

  const eligibility = await canJoin({
    ...(await joinCandidate(session.userId)),
    impersonatedBy: session.impersonatedBy,
  });

  const codeRow = (
    await pool.query<{
      code: string;
      left_at: Date | null;
      disabled_at: Date | null;
    }>(
      "SELECT code, left_at, disabled_at FROM referral_codes WHERE user_id = $1",
      [session.userId],
    )
  ).rows[0];

  const opens = codeRow
    ? await pool.query<{ n: string }>(
        "SELECT COALESCE(SUM(clicks), 0) AS n FROM referral_click_days WHERE code = $1",
        [codeRow.code],
      )
    : null;

  const totals = (
    await pool.query<{
      sign_ups: string;
      paid_conversions: string;
      pending_cents: string;
      earned_cents: string;
      not_qualified: string;
      next_expiry: Date | null;
    }>(
      `SELECT count(*) AS sign_ups,
              count(*) FILTER (WHERE state IN ('converted', 'pending_payout', 'paid')) AS paid_conversions,
              COALESCE(SUM(reward_cents) FILTER (WHERE state IN ('converted', 'pending_payout')), 0) AS pending_cents,
              COALESCE(SUM(reward_cents) FILTER (WHERE state = 'paid'), 0) AS earned_cents,
              count(*) FILTER (WHERE state IN ('rejected', 'reversed')) AS not_qualified,
              MIN(credit_expires_at) FILTER (WHERE state = 'paid' AND credit_expires_at > now()) AS next_expiry
         FROM referrals
        WHERE referrer_user_id = $1`,
      [session.userId],
    )
  ).rows[0];

  // A subscriber has the credit applied to the next invoice, so the date is
  // shown only to a member with none (the same rule as the earned mail), with
  // the credit that falls due on it.
  const expiring = totals?.next_expiry
    ? (
        await pool.query<{ n: string; cents: string }>(
          `SELECT count(*) AS n,
                  COALESCE(SUM(r.reward_cents - r.clawback_cents - r.expired_cents), 0) AS cents
             FROM referrals r
             JOIN users u ON u.id = r.referrer_user_id
            WHERE r.referrer_user_id = $1 AND r.state = 'paid'
              AND r.credit_expires_at = $2
              AND u.stripe_subscription_id IS NULL`,
          [session.userId, totals.next_expiry],
        )
      ).rows[0]
    : null;
  const expiringCents = Number(expiring?.cents ?? 0);

  const joined = !!codeRow && !codeRow.left_at;
  // Staff disabled the code (leaving sets disabled_at too, with left_at): the
  // member is still in the program, but the link no longer counts anyone, so
  // it is not handed out as if it worked.
  const codeDisabledAt = joined ? codeRow.disabled_at : null;
  const settings = await readReferralSettings();
  return ApiResponse.success({
    eligible: eligibility.ok,
    ...(eligibility.ok ? {} : { reason: eligibility.reason }),
    joined,
    ...(joined && !codeDisabledAt
      ? {
          code: codeRow.code,
          link: shareLink(await resolveAppUrl(request), codeRow.code),
        }
      : {}),
    ...(codeDisabledAt ? { codeDisabledAt } : {}),
    ...(codeRow?.left_at ? { leftAt: codeRow.left_at } : {}),
    termsVersion: REFERRAL_TERMS_VERSION,
    stats: {
      linkOpens: Number(opens?.rows[0]?.n ?? 0),
      signUps: Number(totals?.sign_ups ?? 0),
      paidConversions: Number(totals?.paid_conversions ?? 0),
      pendingCents: Number(totals?.pending_cents ?? 0),
      earnedCents: Number(totals?.earned_cents ?? 0),
      notQualified: Number(totals?.not_qualified ?? 0),
    },
    ...(totals?.next_expiry && Number(expiring?.n ?? 0) > 0
      ? {
          nextExpiry: totals.next_expiry,
          ...(expiringCents > 0 ? { nextExpiryCents: expiringCents } : {}),
        }
      : {}),
    // The admin's numbers, so the section and the billing and pricing lines
    // quote them instead of a copy typed into the client.
    program: {
      discountPercent: settings.discountPercent,
      rewardPercent: settings.rewardPercent,
    },
  });
});

/**
 * POST /api/internal/referrals { action: "join", termsVersion } or
 * { action: "leave" }. Joining records the terms version the member read;
 * leaving disables the code (links stop working, nobody else ever gets it) and
 * keeps the rewards already on their way. Joining again turns it back on.
 */
export const POST = withErrorHandling(async (request: NextRequest) => {
  const session = await getSession();
  if (!session) return ApiResponse.unauthorized(ERROR_MESSAGES.UNAUTHORIZED);
  const blocked = refuseWhileImpersonating(
    session,
    "Joining or leaving the referral program",
  );
  if (blocked) return blocked;
  if (!(await isReferralProgramOn())) return ApiResponse.notFound();

  const rl = await checkRateLimit({
    key: `referrals:${session.userId}`,
    maxAttempts: JOIN_LEAVE_PER_HOUR,
    windowSeconds: 60 * 60,
  });
  if (!rl.allowed) {
    return ApiResponse.tooManyRequests(
      "Too many referral program changes. Try again later.",
      rl.retryAfterSeconds,
    );
  }

  const parsed = await parseBody<{ action?: unknown; termsVersion?: unknown }>(
    request,
  );
  if (!parsed.success) return ApiResponse.badRequest(parsed.error);
  const { action, termsVersion } = parsed.data;

  if (action === "join") {
    if (termsVersion !== REFERRAL_TERMS_VERSION) {
      return ApiResponse.conflict(
        "The referral program terms changed since this page loaded. Reload it and read them again.",
      );
    }
    const eligibility = await canJoin(await joinCandidate(session.userId));
    if (!eligibility.ok) {
      return ApiResponse.forbidden(eligibility.message, {
        reason: eligibility.reason,
      });
    }
    const result = await joinWithNewCode(session.userId, termsVersion);
    if (!result.joined) {
      return ApiResponse.conflict(
        "Staff turned off your referral code, so you cannot join again yourself. Contact support if you think this is a mistake.",
      );
    }
    return ApiResponse.success({
      joined: true,
      code: result.code,
      link: shareLink(await resolveAppUrl(request), result.code),
    });
  }

  if (action === "leave") {
    const left = await pool.query(
      `WITH gone AS (
         UPDATE referral_codes
            SET left_at = now(),
                disabled_at = COALESCE(disabled_at, now()),
                disabled_reason = COALESCE(disabled_reason, 'left')
          WHERE user_id = $1 AND left_at IS NULL
          RETURNING user_id
       ), badge AS (
         DELETE FROM user_badges
          WHERE user_id IN (SELECT user_id FROM gone)
            AND badge_id IN (SELECT id FROM badges WHERE name = $2)
       )
       SELECT user_id FROM gone`,
      [session.userId, REFERRAL_BADGE],
    );
    if (left.rows.length === 0) {
      return ApiResponse.conflict("You are not in the referral program.");
    }
    return ApiResponse.success({ joined: false });
  }

  return ApiResponse.badRequest('action must be "join" or "leave".');
});
