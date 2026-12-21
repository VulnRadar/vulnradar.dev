import "server-only";
import type Stripe from "stripe";
import pool from "@/lib/database/db";
import { getStripe } from "@/lib/billing/stripe";
import { stripeKeyMode } from "@/lib/billing/stripe-mode";
import { ensureStripeCustomer } from "@/lib/billing/stripe-customer";
import type { BillingDetails } from "@/lib/billing/billing-details";
import { getOrCreateStripePriceId } from "@/lib/billing/stripe-catalog";
import { PRODUCTS, getPlanFromProductId } from "@/lib/billing/catalog";
import {
  TRIAL_REFUSAL_TEXT,
  checkTrialEligibility,
  type TrialRefusal,
} from "@/lib/billing/trial-eligibility";
import {
  claimTrial,
  markFailed,
  markTrialing,
  releaseClaim,
} from "@/lib/billing/trial-claims";
import { getSetting } from "@/lib/config/runtime-config";
import { emitAuditEvent } from "@/lib/audit/record";
import {
  referralDiscountFor,
  type ReferralDiscount,
} from "@/lib/referrals/discount";

/** A trial the server will not start, with the sentence the checkout shows. */
export interface TrialDenied {
  ok: false;
  reason: TrialRefusal | "card_not_confirmed" | "stripe_failed";
  message: string;
}

export type TrialSetupResult =
  { ok: true; clientSecret: string; setupIntentId: string } | TrialDenied;

export type TrialStartResult =
  | {
      ok: true;
      subscriptionId: string;
      /** Unix seconds, from Stripe. */
      trialEnd: number | null;
      /** The referral discount waiting on the first paid invoice. */
      discountCents?: number;
    }
  | TrialDenied;

const CARD_NOT_CONFIRMED: TrialDenied = {
  ok: false,
  reason: "card_not_confirmed",
  message:
    "That card was not confirmed for this account. Enter it again to start the trial.",
};

const STRIPE_FAILED: TrialDenied = {
  ok: false,
  reason: "stripe_failed",
  message:
    "Stripe could not start the trial. Nothing was charged, so you can try again in a moment.",
};

function requireStripe(): Stripe {
  const stripe = getStripe();
  if (!stripe) throw new Error("Stripe is not configured on this server.");
  return stripe;
}

function findProduct(productId: string) {
  const product = PRODUCTS.find((p) => p.id === productId);
  if (!product) throw new Error(`Product with id "${productId}" not found`);
  return product;
}

async function readUser(userId: number) {
  const { rows } = await pool.query<{
    email: string;
    name: string | null;
    stripe_customer_id: string | null;
  }>(`SELECT email, name, stripe_customer_id FROM users WHERE id = $1`, [
    userId,
  ]);
  if (!rows[0]) throw new Error("User not found");
  return rows[0];
}

/**
 * Step one of a trial checkout (TR3): a SetupIntent the client confirms with
 * Elements, so the card is verified before anything is granted. Nothing is
 * claimed here; eligibility without a card is asked first only so a person
 * who cannot trial is sent to the paid checkout before typing a card.
 */
export async function setupTrial(
  userId: number,
  productId: string,
  billing?: BillingDetails,
): Promise<TrialSetupResult> {
  const product = findProduct(productId);
  const eligibility = await checkTrialEligibility({ userId });
  if (!eligibility.ok) return eligibility;

  const stripe = requireStripe();
  const customerId = await ensureStripeCustomer(
    stripe,
    userId,
    await readUser(userId),
  );
  // On the customer before startTrial creates the subscription, so its
  // invoices (the $0 trial one included) carry the address.
  if (billing) await stripe.customers.update(customerId, billing);
  const intent = await stripe.setupIntents.create({
    customer: customerId,
    usage: "off_session",
    allowed_payment_method_types: ["card"],
    metadata: { userId: String(userId), productId: product.id },
  });
  if (!intent.client_secret) {
    throw new Error("Stripe returned a SetupIntent with no client secret");
  }
  return {
    ok: true,
    clientSecret: intent.client_secret,
    setupIntentId: intent.id,
  };
}

/**
 * Step two (TR3, TR4, TR8): with the SetupIntent the client confirmed, check
 * eligibility again with that card's fingerprint, claim the trial, and create
 * the trial subscription on that card.
 *
 * Everything that decides money comes from the server: the price from the
 * catalog, the length from TRIAL_DAYS, the card and its fingerprint from the
 * SetupIntent Stripe holds, the discount from the referral ledger. The client
 * names a product and a SetupIntent and nothing else. The claim is what makes
 * two attempts at once (one account, or two accounts with one card) end in
 * one subscription: the second claim hits a unique index and is refused.
 */
export async function startTrial(
  userId: number,
  productId: string,
  setupIntentId: string,
): Promise<TrialStartResult> {
  const product = findProduct(productId);
  const stripe = requireStripe();
  const user = await readUser(userId);

  const intent = await stripe.setupIntents.retrieve(setupIntentId, {
    expand: ["payment_method"],
  });
  const intentCustomer =
    typeof intent.customer === "string"
      ? intent.customer
      : (intent.customer?.id ?? null);
  const method =
    intent.payment_method && typeof intent.payment_method !== "string"
      ? intent.payment_method
      : null;
  if (
    intent.status !== "succeeded" ||
    !intentCustomer ||
    intentCustomer !== user.stripe_customer_id ||
    intent.metadata?.userId !== String(userId) ||
    !method?.card?.fingerprint
  ) {
    return CARD_NOT_CONFIRMED;
  }
  const cardFingerprint = method.card.fingerprint;

  const plan = getPlanFromProductId(product.id);
  // The admin billing card sends staff here for why a trial was refused.
  const refused = (denied: TrialDenied): TrialDenied => {
    emitAuditEvent({
      event: "billing.trial_refused",
      adminId: userId,
      targetUserId: userId,
      metadata: { reason: denied.reason, plan },
    });
    return denied;
  };

  const eligibility = await checkTrialEligibility({ userId, cardFingerprint });
  if (!eligibility.ok) return refused(eligibility);

  const claim = await claimTrial({
    userId,
    email: user.email,
    cardFingerprint,
    plan,
    billingInterval: product.interval,
  });
  if (!claim.ok) {
    return refused({
      ok: false,
      reason: claim.reason,
      message: TRIAL_REFUSAL_TEXT[claim.reason],
    });
  }

  // A failed lookup costs the discount, never the trial, as in createSubscription.
  let referral: ReferralDiscount | null = null;
  try {
    referral = await referralDiscountFor(userId, {
      stripe,
      product,
      customerId: intentCustomer,
      trial: true,
    });
  } catch (err) {
    console.error("[Stripe] trial referral discount skipped:", err);
  }

  let subscription: Stripe.Subscription;
  try {
    const priceId = await getOrCreateStripePriceId(stripe, product);
    const trialDays = await getSetting("TRIAL_DAYS");
    subscription = await stripe.subscriptions.create(
      {
        customer: intentCustomer,
        items: [{ price: priceId }],
        trial_period_days: trialDays,
        default_payment_method: method.id,
        trial_settings: {
          end_behavior: { missing_payment_method: "cancel" },
        },
        ...(referral && { discounts: [{ coupon: referral.couponId }] }),
        metadata: {
          planId: plan,
          productId: product.id,
          userId: String(userId),
          scansPerDay: product.scansPerDay.toString(),
          trialClaimId: String(claim.id),
          ...(referral && { referral_id: referral.referralId }),
        },
      },
      // A retried request replays this one subscription instead of creating
      // a second. The SetupIntent is in it as well because an extra trial's
      // released claim keeps its id for the next attempt.
      {
        idempotencyKey: `trial-subscription-${stripeKeyMode()}-${claim.id}-${intent.id}`,
      },
    );
  } catch (err) {
    // Returned rather than thrown: Next replaces a thrown server-action
    // message with a generic one in production.
    console.error("[Stripe] trial subscription not created:", err);
    await releaseClaim(claim.id);
    return STRIPE_FAILED;
  }

  try {
    await markTrialing(claim.id, {
      subscriptionId: subscription.id,
      trialEnd: new Date((subscription.trial_end ?? 0) * 1000),
    });
  } catch (err) {
    // Stripe has a live trial the ledger does not show yet. Keeping the claim
    // as failed with the subscription id lets the webhook link it later;
    // releasing it would let the same person claim a second trial.
    console.error("[Stripe] trial claim not marked trialing:", err);
    await markFailed(claim.id, subscription.id).catch((markErr) =>
      console.error("[Stripe] trial claim not marked failed:", markErr),
    );
  }

  return {
    ok: true,
    subscriptionId: subscription.id,
    trialEnd: subscription.trial_end ?? null,
    ...(referral && { discountCents: referral.amountCents }),
  };
}
