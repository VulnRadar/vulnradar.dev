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

/** The trial variant's id: a different coupon, so neither is edited into the other. */
export function referralTrialCouponId(plan: Plan, amountCents: number): string {
  return `vr_referral_trial_${plan.id}_${amountCents}`;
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
  await findOrCreate(stripe, couponId, {
    id: couponId,
    name: "Referral discount",
    amount_off: amountCents,
    currency: "usd",
    duration: "once",
    metadata: { plan: plan.id, referral: "true" },
  });
  return { couponId, amountCents };
}

/**
 * The same discount for a subscription that starts with a trial (TR8). A once
 * coupon is spent on the first invoice, which for a trial is the $0 one, so
 * this one repeats for a single month: Stripe counts that month from the
 * subscription's start and the first paid invoice, a trial length later,
 * still falls inside it, and the second one a month after that does not.
 * shortcut: a trial longer than 28 days can end after a February month has
 * run out and lose the discount; TRIAL_DAYS allows up to 30, cap it at 28 or
 * attach the coupon when the trial converts if longer trials are ever used.
 */
export async function getOrCreateReferralTrialCoupon(
  stripe: Stripe,
  plan: Plan,
  percent: number,
): Promise<{ couponId: string; amountCents: number }> {
  const amountCents = referralDiscountCents(plan, percent);
  const couponId = referralTrialCouponId(plan, amountCents);
  await findOrCreate(stripe, couponId, {
    id: couponId,
    name: "Referral discount",
    amount_off: amountCents,
    currency: "usd",
    duration: "repeating",
    duration_in_months: 1,
    metadata: { plan: plan.id, referral: "true", trial: "true" },
  });
  return { couponId, amountCents };
}

async function findOrCreate(
  stripe: Stripe,
  couponId: string,
  params: Stripe.CouponCreateParams,
): Promise<void> {
  try {
    await stripe.coupons.retrieve(couponId);
    return;
  } catch (err) {
    if (!isMissingStripeResource(err)) throw err;
  }
  try {
    await stripe.coupons.create(params, {
      idempotencyKey: `referral-coupon-${stripeKeyMode()}-${couponId}`,
    });
  } catch (err) {
    // Another checkout created it between the lookup and here.
    if ((err as { code?: unknown })?.code !== "resource_already_exists") {
      throw err;
    }
  }
}
