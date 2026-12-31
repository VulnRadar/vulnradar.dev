import "server-only";
import pool from "@/lib/database/db";
import { BILLING_ENABLED } from "@/lib/config/constants";
import { getSettings } from "@/lib/config/runtime-config";
import { isStaffRole } from "@/lib/auth/permissions-client";
import { getStripe } from "@/lib/billing/stripe";
import { trialHash, type TrialUsedReason } from "@/lib/billing/trial-claims";
import { emailDomain, normaliseEmail } from "@/lib/referrals/abuse";
import { isDisposableDomain } from "@/lib/referrals/disposable-domains";

export type TrialRefusal =
  | "trials_off"
  | "impersonating"
  | "disabled"
  | "staff"
  | "unverified"
  | "gifted"
  | "disposable_email"
  | "paid_before"
  | TrialUsedReason;

const ONE_TRIAL = "Each person gets one free trial, whichever plan it was for.";

export const TRIAL_REFUSAL_TEXT: Record<TrialRefusal, string> = {
  trials_off: "Free trials are not available right now.",
  impersonating:
    "You are signed in as this user from the admin panel. A free trial cannot be started through an impersonation session.",
  disabled: "This account is disabled, so it cannot start a free trial.",
  staff:
    "Staff accounts cannot start a free trial, because staff already hold a plan.",
  unverified:
    "Verify your email address first. Only verified accounts can start a free trial.",
  gifted: "You already have a gifted plan, so a trial cannot run on top of it.",
  disposable_email:
    "Free trials need a permanent email address. Change your address from a disposable one to start a trial.",
  paid_before:
    "Free trials are for accounts that have never paid. You can still subscribe to any plan.",
  used_account: `This account has already had its free trial. ${ONE_TRIAL}`,
  used_email: `This email address has already had a free trial. ${ONE_TRIAL}`,
  used_card: `This card has already been used for a free trial. ${ONE_TRIAL}`,
};

export type TrialCheck =
  { ok: true } | { ok: false; reason: TrialRefusal; message: string };

/**
 * TR10: trials run only while the compiled billing switch, the runtime one
 * and TRIALS_ENABLED are all on, so a self-hosted instance without billing
 * never offers one.
 */
export async function isTrialProgramOn(): Promise<boolean> {
  if (!BILLING_ENABLED) return false;
  const s = await getSettings(["BILLING_ENABLED", "TRIALS_ENABLED"]);
  return s.BILLING_ENABLED && s.TRIALS_ENABLED;
}

/**
 * TR1, TR2, TR9: whether this account may start a free trial, first refusal
 * wins. Without a card it answers the question the checkout asks before
 * collecting one; with the card's fingerprint it is the check the server
 * runs again before the trial starts. The used_* answers here are a read for
 * the message; the claim's UNIQUE indexes are what actually hold the line
 * when two checkouts race. An account staff allowed one more trial skips
 * them, since that trial exists for a person who has used theirs.
 *
 * Throws when the database or Stripe fails: the caller refuses the trial.
 */
export async function checkTrialEligibility(input: {
  userId: number;
  cardFingerprint?: string;
  impersonatedBy?: number | null;
}): Promise<TrialCheck> {
  const refuse = (reason: TrialRefusal): TrialCheck => ({
    ok: false,
    reason,
    message: TRIAL_REFUSAL_TEXT[reason],
  });
  if (!(await isTrialProgramOn())) return refuse("trials_off");
  if (input.impersonatedBy) return refuse("impersonating");

  const { rows } = await pool.query<{
    email: string;
    email_verified_at: Date | null;
    disabled_at: Date | null;
    role: string | null;
    stripe_customer_id: string | null;
    gifted: boolean;
    paid_before: boolean;
    used_account: boolean;
    has_extra: boolean;
  }>(
    `SELECT u.email, u.email_verified_at, u.disabled_at, u.role,
            u.stripe_customer_id,
            EXISTS (SELECT 1 FROM gifted_subscriptions g
                     WHERE g.user_id = u.id AND g.revoked_at IS NULL
                       AND g.expires_at > now()) AS gifted,
            (EXISTS (SELECT 1 FROM billing_events e
                      WHERE e.user_id = u.id AND e.kind = 'payment_succeeded'
                        AND e.amount_cents > 0)
             OR EXISTS (SELECT 1 FROM billing_history h
                         WHERE h.user_id = u.id AND h.status = 'succeeded'
                           AND h.amount_cents > 0)) AS paid_before,
            EXISTS (SELECT 1 FROM trial_claims t
                     WHERE t.user_id = u.id) AS used_account,
            EXISTS (SELECT 1 FROM trial_claims t
                     WHERE t.user_id = u.id AND t.state = 'granted') AS has_extra
       FROM users u
      WHERE u.id = $1`,
    [input.userId],
  );
  const user = rows[0];
  if (!user) throw new Error(`No account ${input.userId}`);

  if (user.disabled_at) return refuse("disabled");
  if (isStaffRole(user.role)) return refuse("staff");
  if (!user.email_verified_at) return refuse("unverified");
  if (user.gifted) return refuse("gifted");
  if (isDisposableDomain(emailDomain(user.email))) {
    return refuse("disposable_email");
  }
  if (user.paid_before) return refuse("paid_before");

  if (!user.has_extra) {
    if (user.used_account) return refuse("used_account");
    const used = await pool.query<{
      account: boolean;
      email: boolean;
      card: boolean;
    }>(
      // The account again: a start at the same moment can claim in between.
      `SELECT EXISTS (SELECT 1 FROM trial_claims WHERE user_id = $3) AS account,
              EXISTS (SELECT 1 FROM trial_claims WHERE email_hash = $1) AS email,
              EXISTS (SELECT 1 FROM trial_claims WHERE card_fp_hash = $2) AS card`,
      [
        trialHash(normaliseEmail(user.email)),
        input.cardFingerprint ? trialHash(input.cardFingerprint) : null,
        input.userId,
      ],
    );
    if (used.rows[0]?.account) return refuse("used_account");
    if (used.rows[0]?.email) return refuse("used_email");
    if (used.rows[0]?.card) return refuse("used_card");
  }

  // A payment made before the ledger or the webhook saw it still counts.
  const stripe = getStripe();
  if (stripe && user.stripe_customer_id) {
    const paid = await stripe.invoices.list({
      customer: user.stripe_customer_id,
      status: "paid",
      limit: 100,
    });
    if (paid.data.some((invoice) => invoice.amount_paid > 0)) {
      return refuse("paid_before");
    }
  }
  return { ok: true };
}
