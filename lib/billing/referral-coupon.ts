import "server-only";
import type Stripe from "stripe";
import type { Plan } from "@/lib/billing/catalog";
import { isMissingStripeResource } from "@/lib/billing/stripe-errors";
import { stripeKeyMode } from "@/lib/billing/stripe-mode";

/**
 * The referee discount in cents: a share of the plan's MONTHLY price, whatever
 * interval is being bought, so a yearly signup never gets more off than a
 * monthly one (RF2).
 */
export function referralDiscountCents(plan: Plan, percent: number): number {
  return Math.round((plan.priceInCents * percent) / 100);
}

/** The coupon's id. The amount is part of it, so a settings change makes a new
 *  coupon and an existing one is never edited under a live subscription. */
export function referralCouponId(plan: Plan, amountCents: number): string {
  return `vr_referral_${plan.id}_${amountCents}`;
}

/**
 * Finds the plan's referral coupon, creating it once if Stripe does not have
 * it yet, the way getOrCreateStripePriceId finds prices.
 *
 * Looked up by id first. Only a genuine resource_missing leads to a create; a
 * timeout is thrown, and createSubscription then goes ahead without the
 * discount rather than without the purchase. Test and live mode are separate
 * Stripe accounts as far as objects go, so each mode's key finds or makes its
 * own coupon; the mode is in the idempotency key too, so a key reused across
 * modes never replays the other mode's answer.
 */
export async function getOrCreateReferralCoupon(
  stripe: Stripe,
  plan: Plan,
  percent: number,
): Promise<{ couponId: string; amountCents: number }> {
  const amountCents = referralDiscountCents(plan, percent);
  const couponId = referralCouponId(plan, amountCents);
  try {
    await stripe.coupons.retrieve(couponId);
    return { couponId, amountCents };
  } catch (err) {
    if (!isMissingStripeResource(err)) throw err;
  }
  try {
    await stripe.coupons.create(
      {
        id: couponId,
        name: "Referral discount",
        amount_off: amountCents,
        currency: "usd",
        duration: "once",
        metadata: { plan: plan.id, referral: "true" },
      },
      { idempotencyKey: `referral-coupon-${stripeKeyMode()}-${couponId}` },
    );
  } catch (err) {
    // Another checkout created it between the lookup and here.
    if ((err as { code?: unknown })?.code !== "resource_already_exists") {
      throw err;
    }
  }
  return { couponId, amountCents };
}
