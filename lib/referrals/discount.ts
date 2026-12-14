import "server-only";
import type Stripe from "stripe";
import pool from "@/lib/database/db";
import { getPlanFromProductId, getPlanById } from "@/lib/billing/catalog";
import type { Product } from "@/lib/billing/catalog";
import {
  getOrCreateReferralCoupon,
  getOrCreateReferralTrialCoupon,
  referralDiscountCents,
} from "@/lib/billing/referral-coupon";
import { getSettings } from "@/lib/config/runtime-config";
import { isReferralProgramOn } from "@/lib/referrals/program";

export interface ReferralDiscount {
  referralId: string;
  couponId: string;
  amountCents: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The referee discount this account gets on `product`, or null (RF2).
 *
 * Only for an account that signed up through a referral still in signed_up
 * and not on hold, within the discount window, with a verified email, that
 * has never paid: no paid invoice in the ledger, in billing_history or at the
 * Stripe customer. The facts are read in one query and judged here, so each
 * rule is a line a test can reach. Everything comes from the session's own
 * rows; nothing from the client takes part.
 *
 * The window is judged now, which is when the caller creates the
 * subscription: a trial that starts inside it keeps the discount for the
 * first paid invoice even when that charge lands after the window (TR8).
 * `trial` picks the coupon that survives the $0 trial invoice.
 *
 * Throws when Stripe or the database fails. The caller treats that as "no
 * discount": a missing discount must never block a purchase.
 */
export async function referralDiscountFor(
  userId: number,
  opts: {
    stripe: Stripe;
    product: Product;
    customerId: string | null;
    trial?: boolean;
  },
): Promise<ReferralDiscount | null> {
  if (!(await isReferralProgramOn())) return null;
  const plan = getPlanById(getPlanFromProductId(opts.product.id));
  if (!plan) return null;

  const settings = await getSettings([
    "REFERRAL_DISCOUNT_PERCENT",
    "REFERRAL_DISCOUNT_WINDOW_DAYS",
  ]);
  if (referralDiscountCents(plan, settings.REFERRAL_DISCOUNT_PERCENT) <= 0) {
    return null;
  }

  const { rows } = await pool.query<{
    id: string;
    state: string;
    on_hold: boolean;
    created_at: Date;
    email_verified_at: Date | null;
    paid_before: boolean;
  }>(
    `SELECT r.id, r.state, r.on_hold, r.created_at, u.email_verified_at,
            (EXISTS (SELECT 1 FROM billing_events e
                      WHERE e.user_id = u.id AND e.kind = 'payment_succeeded'
                        AND e.amount_cents > 0)
             OR EXISTS (SELECT 1 FROM billing_history h
                         WHERE h.user_id = u.id AND h.status = 'succeeded'
                           AND h.amount_cents > 0)) AS paid_before
       FROM referrals r
       JOIN users u ON u.id = r.referee_user_id
      WHERE r.referee_user_id = $1`,
    [userId],
  );
  const row = rows[0];
  if (!row || row.state !== "signed_up" || row.on_hold) return null;
  const windowMs = settings.REFERRAL_DISCOUNT_WINDOW_DAYS * DAY_MS;
  if (Date.now() - new Date(row.created_at).getTime() >= windowMs) return null;
  if (!row.email_verified_at || row.paid_before) return null;

  // A payment made before the ledger or the webhook saw it still counts.
  if (opts.customerId) {
    const paid = await opts.stripe.invoices.list({
      customer: opts.customerId,
      status: "paid",
      limit: 100,
    });
    if (paid.data.some((invoice) => invoice.amount_paid > 0)) return null;
  }

  const coupon = await (
    opts.trial ? getOrCreateReferralTrialCoupon : getOrCreateReferralCoupon
  )(opts.stripe, plan, settings.REFERRAL_DISCOUNT_PERCENT);
  return { referralId: String(row.id), ...coupon };
}
