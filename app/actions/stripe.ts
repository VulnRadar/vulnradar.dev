"use server";

import type Stripe from "stripe";
import { getStripe } from "@/lib/billing/stripe";
import { isMissingStripeResource } from "@/lib/billing/stripe-errors";
import { ensureStripeCustomer } from "@/lib/billing/stripe-customer";
import {
  parseBillingDetails,
  type BillingDetails,
} from "@/lib/billing/billing-details";
import {
  getOrCreateStripePriceId,
  resolvePlanFromStripeSubscription,
} from "@/lib/billing/stripe-catalog";
import {
  PRODUCTS,
  getPlanById,
  getPlanFromProductId,
  type Product,
} from "@/lib/billing/catalog";
import { getOrCreateReferralTrialCoupon } from "@/lib/billing/referral-coupon";
import { getSetting } from "@/lib/config/runtime-config";
import { getAiCreditTier } from "@/lib/billing/ai-credit-catalog";
import {
  creditAiCreditPurchase,
  getAiCreditBalance,
} from "@/lib/billing/ai-usage";
import { getGithubCreditTier } from "@/lib/billing/github-credit-catalog";
import {
  creditGithubCreditPurchase,
  getGithubCreditBalance,
} from "@/lib/billing/github-review-usage";
import { getBrowserbaseCreditTier } from "@/lib/billing/browserbase-credit-catalog";
import {
  creditBrowserbaseCreditPurchase,
  getBrowserbaseCreditBalanceSeconds,
} from "@/lib/billing/browserbase-usage";
import {
  ACTIVE_SUBSCRIPTION_STATUSES,
  LIVE_SUBSCRIPTION_STATUSES,
} from "@/lib/billing/subscription-status";
import { grantPremiumBadge, revokePremiumBadge } from "@/lib/billing/badges";
import { getSession } from "@/lib/auth/auth";
import { throwIfImpersonating } from "@/lib/auth/impersonation-guard";
import { isStaffRole } from "@/lib/auth/permissions-client";
import { planMeetsMinimum, planRank } from "@/lib/billing/plan-limits";
import { syncPreStaffPlanForManualPlanChange } from "@/lib/billing/staff-plan";
import { APP_URL, ROUTES } from "@/lib/config/constants";
import pool from "@/lib/database/db";
import { sendEmail, creditPurchaseReceiptEmail } from "@/lib/email/email";
import { normalizeLocale } from "@/lib/i18n/recipient-locale";
import { createFormatters } from "@/lib/i18n/format";
import type { CreditKind } from "@/lib/billing/credit-reversal-ledger";
import {
  referralDiscountFor,
  type ReferralDiscount,
} from "@/lib/referrals/discount";
import {
  setupTrial,
  startTrial,
  type TrialSetupResult,
  type TrialStartResult,
} from "@/lib/billing/trial-subscription";

/** A billing period's length in days, for comparing one against another. */
function periodDays(
  interval: string | null | undefined,
  count: number | null | undefined,
): number | null {
  const unit = { day: 1, week: 7, month: 30, year: 365 }[interval ?? ""];
  return unit ? unit * (count || 1) : null;
}

/**
 * Whether moving `subscription` to `product` has to be invoiced, and paid,
 * before it applies: a higher plan, or any change of billing period. Stripe
 * resets the billing cycle and invoices on the spot whenever the interval
 * changes, so a lower plan on a different period is charged now as well, and
 * without pending_if_incomplete that charge may fail while the new price
 * applies anyway (past_due, which still grants the plan). Only a lower plan on
 * the same period is a pure credit that can wait for the next invoice.
 * Anything this cannot read counts as invoiced now, because the cost of
 * guessing wrong is lopsided: invoicing a downgrade now only moves its credit
 * forward, while deferring an upgrade hands out the higher tier until a
 * renewal that a cancel can prevent.
 */
async function switchInvoicedNow(
  stripe: Stripe,
  subscription: Stripe.Subscription,
  planId: string,
  product: Product,
): Promise<boolean> {
  const currentPlan = await resolvePlanFromStripeSubscription(
    stripe,
    subscription,
  );
  if (!currentPlan) return true;
  if (planRank(planId) > planRank(currentPlan)) return true;
  const recurring = subscription.items?.data?.[0]?.price?.recurring;
  const current = periodDays(recurring?.interval, recurring?.interval_count);
  const next = periodDays(product.interval, 1);
  if (current === null || next === null) return true;
  return next !== current;
}

export type CreateSubscriptionResult =
  | {
      kind: "new";
      clientSecret: string;
      subscriptionId: string;
      /** The referral discount on this first invoice, when one applied. */
      discountCents?: number;
    }
  | { kind: "switched"; subscriptionId: string }
  // An upgrade whose charge did not go through. Stripe keeps the old price
  // and the plan is unchanged; see the switch branch of createSubscription.
  | { kind: "upgrade_unpaid"; subscriptionId: string }
  // A staff account changing to a plan at/below its free staff floor: a direct
  // DB plan update, no Stripe subscription or charge. See createSubscription.
  | { kind: "db_updated"; plan: string }
  // A new subscription asked for with no billing address. Only a staff
  // account's form can send that: it submits before Stripe validates the form.
  | { kind: "address_required" };

/**
 * `billing` is the checkout's Address Element value. Only a new subscription
 * needs it, and it is written to the Stripe customer before the subscription
 * exists, because the first invoice is finalized (and its address copied from
 * the customer) inside subscriptions.create. A switch bills the customer as
 * it already is.
 */
export async function createSubscription(
  productId: string,
  billing?: BillingDetails | null,
): Promise<CreateSubscriptionResult> {
  // auth: userId is derived from the session — client-supplied userId
  // is never trusted (any session could otherwise upgrade a victim).
  const sessionUser = await getSession();
  if (!sessionUser) {
    throw new Error("User must be logged in to subscribe");
  }
  // Every path below spends the customer's money or moves their plan. A
  // switch prorates against the card on file with nothing to confirm, and a
  // new subscription goes active on its own when a credit balance, a coupon
  // or a zero amount covers the invoice (otherwise it leaves an incomplete
  // subscription and an open invoice on their Stripe customer). The staff
  // floor path rewrites users.plan directly.
  throwIfImpersonating(sessionUser, "Changing the account's plan");
  const userId = sessionUser.userId;

  const product = PRODUCTS.find((p) => p.id === productId);
  if (!product) {
    throw new Error(`Product with id "${productId}" not found`);
  }

  const planId = getPlanFromProductId(productId);
  // Refused here, before anything is written, when it cannot be an address.
  const billingDetails = billing ? parseBillingDetails(billing) : null;

  // billing: staff (lib/billing/staff-plan.ts) already hold a real,
  // non-Stripe pro_supporter floor granted on promotion -- see that file
  // and scripts/migrate/versions/2.0.0-to-3.0.0.mjs's header comment on
  // users.pre_staff_plan. They are NOT allowed to self-downgrade below
  // that floor by buying a cheaper plan (that would undercut the plan
  // their staff role guarantees them), but they ARE allowed to pay for
  // real if they want Elite Supporter on top of it -- a genuine purchase,
  // let it through normally. Checked server-side, not just hidden in the
  // UI, since a staff member could otherwise call this action directly.
  if (
    isStaffRole(sessionUser.role) &&
    !planMeetsMinimum(planId, "pro_supporter")
  ) {
    throw new Error(
      "Staff accounts already have Pro Supporter access and cannot downgrade below it. You can still upgrade to Elite Supporter if you want to pay for it.",
    );
  }

  const stripe = getStripe();
  if (!stripe) {
    throw new Error("Stripe is not configured on this server.");
  }

  // Get or create Stripe customer
  const userResult = await pool.query(
    `SELECT email, name, stripe_customer_id, stripe_subscription_id, subscription_status
     FROM users WHERE id = $1`,
    [userId],
  );
  const user = userResult.rows[0];
  if (!user) throw new Error("User not found");

  // billing: a staff account holds its plan floor for FREE, with no Stripe
  // customer or subscription (lib/billing/staff-plan.ts grants pro_supporter,
  // or elite_supporter for super_admin). Changing to a plan at or below that
  // floor is not a purchase -- there is nothing to bill -- so move users.plan
  // in the DB directly and skip Stripe, instead of opening a checkout that
  // would charge a staff member for a tier their role already grants (e.g. a
  // super_admin "downgrading" their staff Elite to Pro). Staff genuinely buying
  // UP past the floor (an admin paying for Elite) still falls through to the
  // Stripe flow below. Gated on having no active subscription so a staff member
  // who DID buy up and later switches still goes through Stripe.
  const roleIsStaff =
    isStaffRole(sessionUser.role) || sessionUser.role === "super_admin";
  const hasActiveStripeSub =
    !!user.stripe_subscription_id &&
    LIVE_SUBSCRIPTION_STATUSES.includes(user.subscription_status);
  if (roleIsStaff && !hasActiveStripeSub) {
    const staffFloor =
      sessionUser.role === "super_admin" ? "elite_supporter" : "pro_supporter";
    if (planRank(planId) <= planRank(staffFloor)) {
      await pool.query(
        "UPDATE users SET plan = $1, updated_at = NOW() WHERE id = $2",
        [planId, userId],
      );
      // Keep the staff-plan bookkeeping (pre_staff_plan) consistent with this
      // manual change, same as an admin editing a staff user's plan.
      await syncPreStaffPlanForManualPlanChange(
        userId,
        sessionUser.role,
        planId,
      );
      return { kind: "db_updated", plan: planId };
    }
  }

  const customerId = await ensureStripeCustomer(stripe, userId, user);

  const metadata = {
    planId,
    productId: product.id,
    userId: String(userId),
    scansPerDay: product.scansPerDay.toString(),
  };

  // billing: a user who already has an active paid subscription and picks a
  // different plan (upgrade or downgrade) must have their EXISTING Stripe
  // subscription switched to the new price, not a second one created
  // alongside it. Without this check, every plan change created a parallel
  // subscription and the customer was billed for both.
  const existingSubscriptionId = user.stripe_subscription_id as string | null;
  // 'canceling' (cancel-at-period-end) still has a live, billing Stripe
  // subscription and keeps stripe_subscription_id, so it MUST count as switchable
  // here -- otherwise re-subscribing/switching tier creates a second parallel
  // subscription billed alongside the first (the exact double-bill this guards).
  if (
    existingSubscriptionId &&
    LIVE_SUBSCRIPTION_STATUSES.includes(user.subscription_status)
  ) {
    // Swallowing the error here (this was `.catch(() => null)`) turned every
    // transient Stripe failure into "there is no existing subscription", and
    // the only thing below that answer is the code that creates a second one.
    // A timeout on the plan-change screen therefore billed the customer twice,
    // for two live subscriptions, and nothing in the app would say so. Only a
    // subscription Stripe genuinely does not have is safe to treat as absent.
    let existingSubscription: Stripe.Subscription | null = null;
    try {
      existingSubscription = await stripe.subscriptions.retrieve(
        existingSubscriptionId,
      );
    } catch (err) {
      if (!isMissingStripeResource(err)) throw err;
    }
    if (
      existingSubscription &&
      ACTIVE_SUBSCRIPTION_STATUSES.includes(existingSubscription.status)
    ) {
      const priceId = await getOrCreateStripePriceId(stripe, product);
      const items = [
        { id: existingSubscription.items.data[0].id, price: priceId },
      ];

      // A switch during a trial keeps the trial's end and never starts a new
      // one (TR7). Nothing has been paid yet, so there is nothing to prorate,
      // and the invoice-now path below would charge the card mid-trial. Leaving
      // trial_end out of the update is what keeps it.
      if (existingSubscription.status === "trialing") {
        // The trial's referral coupon is a fixed amount for the plan it was
        // made for and has not been spent yet, so the new plan gets its own
        // (TR8): a yearly plan's amount would otherwise cover a cheaper
        // monthly plan's whole first invoice.
        const newPlan = getPlanById(planId);
        const discounts =
          existingSubscription.metadata?.referral_id && newPlan
            ? [
                {
                  coupon: (
                    await getOrCreateReferralTrialCoupon(
                      stripe,
                      newPlan,
                      await getSetting("REFERRAL_DISCOUNT_PERCENT"),
                    )
                  ).couponId,
                },
              ]
            : undefined;
        const updated = await stripe.subscriptions.update(
          existingSubscriptionId,
          {
            items,
            ...(discounts && { discounts }),
            proration_behavior: "none",
            cancel_at_period_end: false,
            metadata,
          },
        );
        return { kind: "switched", subscriptionId: updated.id };
      }

      // create_prorations grants the new price now and puts the difference on
      // the NEXT renewal invoice, so an upgrade followed by a cancel before
      // that renewal never paid for the higher tier at all. An upgrade or a
      // change of billing period is invoiced now instead, and
      // pending_if_incomplete keeps the old price in place until that invoice
      // is paid. A lower plan on the same period only ever produces a credit,
      // which can wait for the next invoice.
      if (
        await switchInvoicedNow(stripe, existingSubscription, planId, product)
      ) {
        // A pending update accepts only the item and proration fields, so the
        // metadata and the cancel flag go in a second call, made only once
        // the charge has gone through.
        const upgraded = await stripe.subscriptions.update(
          existingSubscriptionId,
          {
            items,
            proration_behavior: "always_invoice",
            payment_behavior: "pending_if_incomplete",
          },
        );
        // Returned rather than thrown: Next replaces a thrown server-action
        // message with a generic one in a production build, and this is the
        // one outcome the customer has to be told plainly.
        if (upgraded.pending_update) {
          return { kind: "upgrade_unpaid", subscriptionId: upgraded.id };
        }
        await stripe.subscriptions.update(existingSubscriptionId, {
          // Switching plans means the user is staying, so undo any pending
          // cancel-at-period-end from a prior 'canceling' state.
          cancel_at_period_end: false,
          metadata,
        });
        return { kind: "switched", subscriptionId: upgraded.id };
      }

      const updated = await stripe.subscriptions.update(
        existingSubscriptionId,
        {
          items,
          proration_behavior: "create_prorations",
          cancel_at_period_end: false,
          metadata,
        },
      );

      return { kind: "switched", subscriptionId: updated.id };
    }
  }

  if (!billingDetails) return { kind: "address_required" };
  await stripe.customers.update(customerId, billingDetails);

  const priceId = await getOrCreateStripePriceId(stripe, product);

  // Only a brand new subscription can carry the referee discount; a switch
  // never does. A failure here costs the discount, never the purchase: the
  // referral still converts on payment and the referrer still earns.
  let referral: ReferralDiscount | null = null;
  try {
    referral = await referralDiscountFor(userId, {
      stripe,
      product,
      customerId,
    });
  } catch (err) {
    console.error("[Stripe] referral discount skipped:", err);
  }

  // Create subscription with default_incomplete so client collects payment via Elements
  const subscription = await stripe.subscriptions.create({
    customer: customerId,
    items: [{ price: priceId }],
    ...(referral && { discounts: [{ coupon: referral.couponId }] }),
    payment_behavior: "default_incomplete",
    payment_settings: {
      save_default_payment_method: "on_subscription",
    },
    // `expand: ["latest_invoice"]` alone turns latest_invoice into a full
    // Invoice object, but confirmation_secret is itself only populated when
    // separately expanded (Stripe's own default_incomplete guide expands
    // "latest_invoice.confirmation_secret" explicitly) -- without the
    // nested path it comes back undefined even though Stripe finalized the
    // invoice and created the PaymentIntent server-side, which is exactly
    // what threw "Failed to create payment intent" here despite the
    // subscription (and its webhook events) existing correctly in Stripe.
    expand: ["latest_invoice.confirmation_secret"],
    metadata: referral
      ? { ...metadata, referral_id: referral.referralId }
      : metadata,
  });

  // Stripe's Invoice object no longer exposes `payment_intent` directly (the
  // prior code force-cast around this with `as Invoice & { payment_intent }`,
  // which compiled but was always undefined at runtime). The client secret
  // now lives on `confirmation_secret`, populated on invoice finalization,
  // but only comes back on the response when explicitly expanded (see
  // above).
  const invoice = subscription.latest_invoice as Stripe.Invoice | null;
  const clientSecret = invoice?.confirmation_secret?.client_secret;
  if (!clientSecret) {
    // No confirmation_secret doesn't necessarily mean creation failed: a
    // customer with a working default payment method on file (from an
    // earlier subscription, e.g.) can have this first invoice settle
    // synchronously with nothing left to confirm client-side, which
    // Stripe represents as the subscription already being active/trialing
    // with no payment intent to hand back. That's success, not an error --
    // report it the same way an in-place plan switch already is (no
    // Elements form needed, just verify the plan changed).
    if (ACTIVE_SUBSCRIPTION_STATUSES.includes(subscription.status)) {
      return { kind: "switched", subscriptionId: subscription.id };
    }
    throw new Error("Failed to create payment intent for subscription");
  }

  return {
    kind: "new",
    clientSecret,
    subscriptionId: subscription.id,
    ...(referral && { discountCents: referral.amountCents }),
  };
}

/**
 * The referral discount the checkout page shows before payment, or null.
 *
 * The same answer createSubscription acts on, asked before the card form
 * mounts, because the subscription itself is only created on submit. An
 * account already paying gets null: a plan switch never carries the discount.
 * Any failure is null too; the page then shows the full price, which is
 * what a failed coupon lookup at submit would charge.
 */
export async function previewReferralDiscount(
  productId: string,
): Promise<{ discountCents: number } | null> {
  const sessionUser = await getSession();
  if (!sessionUser) return null;
  // Nothing can be bought through an impersonation, so there is nothing to
  // preview, and the coupon lookup below can write to Stripe.
  throwIfImpersonating(sessionUser, "Changing the account's plan");
  const product = PRODUCTS.find((p) => p.id === productId);
  const stripe = getStripe();
  if (!product || !stripe) return null;
  try {
    const { rows } = await pool.query(
      `SELECT stripe_customer_id, stripe_subscription_id, subscription_status
         FROM users WHERE id = $1`,
      [sessionUser.userId],
    );
    const user = rows[0];
    if (
      !user ||
      (user.stripe_subscription_id &&
        LIVE_SUBSCRIPTION_STATUSES.includes(user.subscription_status))
    ) {
      return null;
    }
    const referral = await referralDiscountFor(sessionUser.userId, {
      stripe,
      product,
      customerId: user.stripe_customer_id ?? null,
    });
    return referral ? { discountCents: referral.amountCents } : null;
  } catch (err) {
    console.error("[Stripe] referral discount preview failed:", err);
    return null;
  }
}

/**
 * The name and address already on the account's Stripe customer, to prefill
 * the checkout's Address Element so a second purchase is not typed again.
 * Read from Stripe every time, never stored here. Null when there is no
 * customer yet; this never creates one.
 */
export async function getSavedBillingDetails(): Promise<{
  name: string | null;
  address: Stripe.Address | null;
} | null> {
  const sessionUser = await getSession();
  if (!sessionUser) return null;
  throwIfImpersonating(sessionUser, "Reading the billing address");
  const stripe = getStripe();
  if (!stripe) return null;
  const { rows } = await pool.query(
    `SELECT stripe_customer_id FROM users WHERE id = $1`,
    [sessionUser.userId],
  );
  const customerId = rows[0]?.stripe_customer_id as string | null;
  if (!customerId) return null;
  try {
    const customer = await stripe.customers.retrieve(customerId);
    if (customer.deleted) return null;
    return { name: customer.name ?? null, address: customer.address ?? null };
  } catch (err) {
    if (isMissingStripeResource(err)) return null;
    throw err;
  }
}

/**
 * The card step of a trial checkout: a SetupIntent for the client to confirm
 * with Elements. Grants nothing and claims nothing (TR3).
 */
export async function createTrialSetup(
  productId: string,
  billing: BillingDetails,
): Promise<TrialSetupResult> {
  const sessionUser = await getSession();
  if (!sessionUser) throw new Error("User must be logged in to start a trial");
  throwIfImpersonating(sessionUser, "Starting a trial");
  return setupTrial(
    sessionUser.userId,
    productId,
    parseBillingDetails(billing),
  );
}

/**
 * Starts the trial on the card the SetupIntent verified, then writes the
 * account's plan the way a paid checkout does, so access does not wait on a
 * webhook a self-hosted server may never receive.
 */
export async function startTrialCheckout(
  productId: string,
  setupIntentId: string,
): Promise<TrialStartResult> {
  const sessionUser = await getSession();
  if (!sessionUser) throw new Error("User must be logged in to start a trial");
  throwIfImpersonating(sessionUser, "Starting a trial");
  const result = await startTrial(sessionUser.userId, productId, setupIntentId);
  if (result.ok) {
    try {
      await confirmSubscription(result.subscriptionId);
    } catch (err) {
      // The subscription exists; customer.subscription.created writes the plan.
      console.error("[Stripe] trial plan write deferred to webhook:", err);
    }
  }
  return result;
}

export interface ConfirmSubscriptionResult {
  /** The plan written to the account. Only meaningful while `active`. */
  plan: string;
  active: boolean;
}

/**
 * Receipt for a one-time credit purchase, from the fast path.
 *
 * This is the PRIMARY path: the client confirms payment and calls straight
 * into here, and the Stripe webhook's payment_intent.succeeded branch is only
 * the backup for a closed tab. The webhook receipts inside its own
 * `result.credited` guard, so if this path credits first (which it normally
 * does) the webhook credits nothing and sends nothing. Without this call, the
 * common case is the silent one.
 *
 * `credited` is what makes it safe to have both: whichever path wins the
 * ON CONFLICT is the only one that returns true, so the customer gets exactly
 * one receipt.
 */
async function receiptCreditPurchase(opts: {
  credited: boolean;
  userId: number;
  credit: CreditKind;
  quantity: number;
  amountCents: number;
  currency: string;
  createdAt: number;
}): Promise<void> {
  if (!opts.credited) return;
  try {
    const res = await pool.query<{ email: string; locale: string | null }>(
      "SELECT email, locale FROM users WHERE id = $1",
      [opts.userId],
    );
    const email = res.rows[0]?.email;
    if (!email) return;
    const locale = normalizeLocale(res.rows[0]?.locale);
    await sendEmail({
      to: email,
      ...(await creditPurchaseReceiptEmail(locale, {
        credit: opts.credit,
        quantity: opts.quantity,
        amountCents: opts.amountCents,
        currency: opts.currency,
        date:
          createFormatters(locale).date(new Date(opts.createdAt * 1000)) ?? "",
        invoiceUrl: null,
      })),
    });
  } catch (err) {
    console.error("[Stripe] credit receipt email failed:", err);
  }
}

/**
 * Writes a subscription's current Stripe status straight to the users row,
 * called right after the client confirms payment (or right after an
 * in-place plan switch) instead of waiting on the Stripe webhook. A
 * self-hosted deployment with no public URL for Stripe to call back to (no
 * `stripe listen` forwarding, no tunnel) would otherwise never receive
 * customer.subscription.updated at all -- the payment goes through on
 * Stripe's side but the account stays on "free" forever. The webhook stays
 * the source of truth for everything that happens *after* this moment
 * (renewals, cancellations, past_due), this only covers the one instant
 * the user is actually sitting on the checkout page waiting for an answer.
 */
export async function confirmSubscription(
  subscriptionId: string,
): Promise<ConfirmSubscriptionResult> {
  const sessionUser = await getSession();
  if (!sessionUser) {
    throw new Error("User must be logged in to confirm a subscription");
  }

  const stripe = getStripe();
  if (!stripe) {
    throw new Error("Stripe is not configured on this server.");
  }

  const subscription = await stripe.subscriptions.retrieve(subscriptionId, {
    expand: ["latest_invoice"],
  });

  // Authorization: createSubscription() always stamps the creating user's
  // id into metadata. Without this check, anyone logged in could pass an
  // arbitrary subscription id belonging to a stranger and have their own
  // account upgraded off someone else's payment.
  if (subscription.metadata?.userId !== String(sessionUser.userId)) {
    throw new Error("This subscription does not belong to your account");
  }

  // An upgrade made with pending_if_incomplete whose invoice is not paid yet
  // sits on pending_update while Stripe keeps billing the old price, and the
  // subscription still reads active. Nothing is written until that charge
  // clears: the webhook applies the plan when Stripe applies the update.
  const latestInvoice = subscription.latest_invoice as Stripe.Invoice | null;
  if (subscription.pending_update && latestInvoice?.status !== "paid") {
    return { plan: "free", active: false };
  }

  const isPaid = ACTIVE_SUBSCRIPTION_STATUSES.includes(subscription.status);
  const resolvedPlan = getPlanFromProductId(
    subscription.metadata?.productId || "",
  );
  const planToWrite = isPaid && resolvedPlan !== "free" ? resolvedPlan : "free";
  // Billing interval drives the admin MRR estimate (yearly subs are amortized,
  // not counted at the monthly price). null for a free result -- there's no
  // recurring charge to attribute.
  const billingInterval =
    isPaid && planToWrite !== "free"
      ? (subscription.items?.data?.[0]?.price?.recurring?.interval ?? null)
      : null;

  await pool.query(
    `UPDATE users SET
      plan = $1,
      stripe_subscription_id = $2,
      subscription_status = $3,
      stripe_customer_id = $4,
      billing_interval = $6
    WHERE id = $5`,
    [
      planToWrite,
      subscription.id,
      subscription.status,
      subscription.customer as string,
      sessionUser.userId,
      billingInterval,
    ],
  );

  if (planToWrite !== "free") {
    await grantPremiumBadge(sessionUser.userId);
  } else {
    await revokePremiumBadge(sessionUser.userId);
  }

  return { plan: planToWrite, active: isPaid };
}

// Alias kept so any remaining import of startCheckoutSession doesn't hard-break
export const startCheckoutSession = createSubscription;

export interface CreateAiCreditPaymentIntentResult {
  clientSecret: string;
  paymentIntentId: string;
}

/**
 * Starts a real, one-time Stripe PaymentIntent (mode: "payment", never a
 * Checkout Session) for a purchased AI verification token top-up -- see
 * lib/billing/ai-credit-catalog.ts for the tier catalog and
 * lib/billing/ai-usage.ts for how the resulting balance is later spent.
 *
 * Mirrors createSubscription's Stripe Elements shape exactly: a client
 * secret handed to <Elements>, confirmed client-side via
 * stripe.confirmPayment, then verified server-side by
 * confirmAiCreditPurchase below -- the same "deferred payment intent"
 * pattern components/billing/stripe-checkout.tsx uses for a subscription,
 * mirrored in components/billing/credit-checkout.tsx for this and the other
 * two one-time purchases, rendered on the app/ai-credits tier picker instead
 * of redirecting to Stripe's own hosted Checkout page.
 *
 * The customer-resolution block below (get-or-create, repair a stale
 * stored stripe_customer_id) is deliberately mirrored from createSubscription
 * rather than extracted into a shared helper, matching that function's own
 * established pattern instead of inventing a new one.
 */
export async function createAiCreditPaymentIntent(
  tierId: string,
  billing: BillingDetails,
): Promise<CreateAiCreditPaymentIntentResult> {
  const sessionUser = await getSession();
  if (!sessionUser) {
    throw new Error("User must be logged in to buy AI credits");
  }
  // A PaymentIntent on the customer's Stripe customer can be paid with a
  // payment method saved there, so starting one is spending their money.
  throwIfImpersonating(sessionUser, "Buying AI credits");
  const userId = sessionUser.userId;

  const tier = getAiCreditTier(tierId);
  if (!tier) {
    throw new Error(`AI credit tier "${tierId}" not found`);
  }

  const stripe = getStripe();
  if (!stripe) {
    throw new Error("Stripe is not configured on this server.");
  }
  const billingDetails = parseBillingDetails(billing);

  const userResult = await pool.query(
    `SELECT email, name, stripe_customer_id FROM users WHERE id = $1`,
    [userId],
  );
  const user = userResult.rows[0];
  if (!user) throw new Error("User not found");

  async function createStripeCustomer(): Promise<string> {
    const customer = await stripe!.customers.create({
      email: user.email,
      name: user.name ?? undefined,
      metadata: { userId: String(userId) },
    });
    await pool.query(`UPDATE users SET stripe_customer_id = $1 WHERE id = $2`, [
      customer.id,
      userId,
    ]);
    return customer.id;
  }

  // Same stale-customer-id repair as createSubscription above -- see its
  // own comment for the full rationale (a stored stripe_customer_id can go
  // stale across a Stripe account reset, a test/live key switch, or a
  // dashboard deletion).
  let customerId: string;
  if (!user.stripe_customer_id) {
    customerId = await createStripeCustomer();
  } else {
    let existing: Stripe.Customer | Stripe.DeletedCustomer | null = null;
    try {
      existing = await stripe.customers.retrieve(user.stripe_customer_id);
    } catch (err) {
      // Only a customer Stripe genuinely does not have is safe to replace;
      // see isMissingStripeResource for why a bare catch here is not.
      if (!isMissingStripeResource(err)) throw err;
    }
    customerId =
      existing && !existing.deleted
        ? user.stripe_customer_id
        : await createStripeCustomer();
  }

  await stripe.customers.update(customerId, billingDetails);

  // automatic_payment_methods (rather than an explicit payment_method_types
  // list) is what lets the PaymentElement below offer more than card without
  // this app having to enumerate methods itself -- a plain
  // paymentIntents.create() with neither set defaults to card-only.
  const paymentIntent = await stripe.paymentIntents.create({
    amount: tier.priceInCents,
    currency: "usd",
    customer: customerId,
    metadata: {
      userId: String(userId),
      aiCreditTierId: tier.id,
    },
    automatic_payment_methods: { enabled: true },
  });

  if (!paymentIntent.client_secret) {
    throw new Error("Failed to create payment intent for AI credit purchase");
  }

  return {
    clientSecret: paymentIntent.client_secret,
    paymentIntentId: paymentIntent.id,
  };
}

export interface ConfirmAiCreditPurchaseResult {
  /** True once Stripe confirms the PaymentIntent actually succeeded --
   *  independent of which of the two code paths (this action vs. the
   *  payment_intent.succeeded webhook) ends up being the one that actually
   *  applies the credit; see creditAiCreditPurchase's own comment. */
  succeeded: boolean;
  /** The tier's token amount when succeeded is true, otherwise 0. */
  tokens: number;
  /** The account's current purchased AI token balance, valid whenever
   *  succeeded is true (fetched fresh, not just this purchase's delta, so
   *  the checkout page can show a real running total). */
  balance: number;
}

/**
 * Confirms an AI credit purchase directly against Stripe via its
 * PaymentIntent id, right after the client confirms payment -- the same
 * "verify by id, never trust the client, never wait on the webhook"
 * pattern confirmSubscription above uses. The webhook's
 * payment_intent.succeeded handler stays the backup path for a closed tab /
 * lost connection, exactly like customer.subscription.created backs up
 * confirmSubscription.
 */
export async function confirmAiCreditPurchase(
  paymentIntentId: string,
): Promise<ConfirmAiCreditPurchaseResult> {
  const sessionUser = await getSession();
  if (!sessionUser) {
    throw new Error("User must be logged in to confirm an AI credit purchase");
  }

  const stripe = getStripe();
  if (!stripe) {
    throw new Error("Stripe is not configured on this server.");
  }

  const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);

  // Authorization: createAiCreditPaymentIntent always stamps the creating
  // user's id into metadata. Without this check, anyone logged in could
  // pass an arbitrary PaymentIntent id belonging to a stranger and have
  // their own account credited off someone else's payment -- same
  // reasoning as confirmSubscription's identical check above.
  if (paymentIntent.metadata?.userId !== String(sessionUser.userId)) {
    throw new Error("This purchase does not belong to your account");
  }

  const tier = getAiCreditTier(paymentIntent.metadata?.aiCreditTierId || "");
  // "succeeded" means the purchase is fully verified end-to-end -- the
  // payment cleared AND the tier it was for still resolves. A cleared
  // payment with an unresolvable tier id should never happen for a
  // PaymentIntent this app created (createAiCreditPaymentIntent always
  // stamps a real tier id), so it's treated the same as "not confirmed
  // yet" rather than a false success with 0 tokens.
  const succeeded = paymentIntent.status === "succeeded" && !!tier;

  if (succeeded) {
    // Idempotent -- see creditAiCreditPurchase's own comment for why this
    // needs to be more than a plain addAiCreditBalance call here.
    const { credited } = await creditAiCreditPurchase(
      paymentIntent.id,
      sessionUser.userId,
      tier!.tokens,
    );
    await receiptCreditPurchase({
      credited,
      userId: sessionUser.userId,
      credit: "ai",
      quantity: tier!.tokens,
      amountCents: tier!.priceInCents,
      currency: paymentIntent.currency,
      createdAt: paymentIntent.created,
    });
  }

  const balance = await getAiCreditBalance(sessionUser.userId);

  return {
    succeeded,
    tokens: succeeded ? tier!.tokens : 0,
    balance,
  };
}

/**
 * Opens Stripe's own hosted Billing Portal for the current user -- self-
 * serve invoice history, payment method updates, and billing address, all
 * on Stripe's side rather than reimplemented here. Complements (not
 * replaces) the "reveal sensitive billing details" panel in
 * ProfileBillingTab, which only ever shows the single latest invoice
 * behind a re-verification step; the portal shows the full history.
 *
 * Requires a real Stripe customer -- a staff-granted or gifted plan (see
 * lib/billing/staff-plan.ts / lib/billing/badges.ts's gift path) never
 * creates one, since no Stripe checkout ever ran for those, so there is
 * nothing on Stripe's side to manage. Callers should only show the
 * "Manage billing" button when billingInfo.subscription is present, gift or
 * no gift, the same condition ProfileBillingTab uses to gate
 * cancel/reactivate.
 */
export async function createBillingPortalSession(): Promise<{ url: string }> {
  const sessionUser = await getSession();
  if (!sessionUser) {
    throw new Error("User must be logged in to manage billing");
  }
  // The portal cancels, switches plans, replaces the card and lists every
  // invoice, all outside anything this app records.
  throwIfImpersonating(sessionUser, "Opening the billing portal");

  const stripe = getStripe();
  if (!stripe) {
    throw new Error("Stripe is not configured on this server.");
  }

  const userResult = await pool.query(
    `SELECT stripe_customer_id FROM users WHERE id = $1`,
    [sessionUser.userId],
  );
  const customerId = userResult.rows[0]?.stripe_customer_id as string | null;
  if (!customerId) {
    throw new Error("No billing account found for this user.");
  }

  const portalSession = await stripe.billingPortal.sessions.create({
    customer: customerId,
    return_url: `${APP_URL}${ROUTES.PROFILE}?tab=billing`,
  });

  return { url: portalSession.url };
}

export interface CreateGithubCreditPaymentIntentResult {
  clientSecret: string;
  paymentIntentId: string;
}

/**
 * Starts a real, one-time Stripe PaymentIntent for a purchased GitHub repo
 * AI review token top-up. Mirrors createAiCreditPaymentIntent above exactly
 * -- same customer-resolution block, same Stripe Elements shape -- for a
 * completely separate catalog/tier/metadata key (githubCreditTierId, not
 * aiCreditTierId) and balance (users.github_credit_balance, not
 * ai_credit_balance).
 */
export async function createGithubCreditPaymentIntent(
  tierId: string,
  billing: BillingDetails,
): Promise<CreateGithubCreditPaymentIntentResult> {
  const sessionUser = await getSession();
  if (!sessionUser) {
    throw new Error("User must be logged in to buy GitHub review credits");
  }
  // Same rule as createAiCreditPaymentIntent.
  throwIfImpersonating(sessionUser, "Buying GitHub review credits");
  const userId = sessionUser.userId;

  const tier = getGithubCreditTier(tierId);
  if (!tier) {
    throw new Error(`GitHub credit tier "${tierId}" not found`);
  }

  const stripe = getStripe();
  if (!stripe) {
    throw new Error("Stripe is not configured on this server.");
  }
  const billingDetails = parseBillingDetails(billing);

  const userResult = await pool.query(
    `SELECT email, name, stripe_customer_id FROM users WHERE id = $1`,
    [userId],
  );
  const user = userResult.rows[0];
  if (!user) throw new Error("User not found");

  async function createStripeCustomer(): Promise<string> {
    const customer = await stripe!.customers.create({
      email: user.email,
      name: user.name ?? undefined,
      metadata: { userId: String(userId) },
    });
    await pool.query(`UPDATE users SET stripe_customer_id = $1 WHERE id = $2`, [
      customer.id,
      userId,
    ]);
    return customer.id;
  }

  let customerId: string;
  if (!user.stripe_customer_id) {
    customerId = await createStripeCustomer();
  } else {
    let existing: Stripe.Customer | Stripe.DeletedCustomer | null = null;
    try {
      existing = await stripe.customers.retrieve(user.stripe_customer_id);
    } catch (err) {
      // Only a customer Stripe genuinely does not have is safe to replace;
      // see isMissingStripeResource for why a bare catch here is not.
      if (!isMissingStripeResource(err)) throw err;
    }
    customerId =
      existing && !existing.deleted
        ? user.stripe_customer_id
        : await createStripeCustomer();
  }

  await stripe.customers.update(customerId, billingDetails);

  const paymentIntent = await stripe.paymentIntents.create({
    amount: tier.priceInCents,
    currency: "usd",
    customer: customerId,
    metadata: {
      userId: String(userId),
      githubCreditTierId: tier.id,
    },
    automatic_payment_methods: { enabled: true },
  });

  if (!paymentIntent.client_secret) {
    throw new Error(
      "Failed to create payment intent for GitHub credit purchase",
    );
  }

  return {
    clientSecret: paymentIntent.client_secret,
    paymentIntentId: paymentIntent.id,
  };
}

export interface ConfirmGithubCreditPurchaseResult {
  succeeded: boolean;
  tokens: number;
  balance: number;
}

/**
 * Confirms a GitHub credit purchase directly against Stripe via its
 * PaymentIntent id -- mirrors confirmAiCreditPurchase above exactly. The
 * webhook's payment_intent.succeeded handler stays the backup path for a
 * closed tab / lost connection.
 */
export async function confirmGithubCreditPurchase(
  paymentIntentId: string,
): Promise<ConfirmGithubCreditPurchaseResult> {
  const sessionUser = await getSession();
  if (!sessionUser) {
    throw new Error(
      "User must be logged in to confirm a GitHub credit purchase",
    );
  }

  const stripe = getStripe();
  if (!stripe) {
    throw new Error("Stripe is not configured on this server.");
  }

  const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);

  if (paymentIntent.metadata?.userId !== String(sessionUser.userId)) {
    throw new Error("This purchase does not belong to your account");
  }

  const tier = getGithubCreditTier(
    paymentIntent.metadata?.githubCreditTierId || "",
  );
  const succeeded = paymentIntent.status === "succeeded" && !!tier;

  if (succeeded) {
    const { credited } = await creditGithubCreditPurchase(
      paymentIntent.id,
      sessionUser.userId,
      tier!.tokens,
    );
    await receiptCreditPurchase({
      credited,
      userId: sessionUser.userId,
      credit: "github",
      quantity: tier!.tokens,
      amountCents: tier!.priceInCents,
      currency: paymentIntent.currency,
      createdAt: paymentIntent.created,
    });
  }

  const balance = await getGithubCreditBalance(sessionUser.userId);

  return {
    succeeded,
    tokens: succeeded ? tier!.tokens : 0,
    balance,
  };
}

export interface CreateBrowserbaseCreditPaymentIntentResult {
  clientSecret: string;
  paymentIntentId: string;
}

/**
 * Starts a real, one-time Stripe PaymentIntent for a purchased live-browser
 * (Browserbase) session minute top-up -- mirrors createAiCreditPaymentIntent
 * above exactly, same customer-resolution block, same Stripe Elements
 * shape -- for a completely separate catalog/tier/metadata key
 * (browserbaseCreditTierId, not aiCreditTierId) and balance
 * (users.browserbase_credit_seconds_balance, not ai_credit_balance). See
 * lib/billing/browserbase-credit-catalog.ts for the tier catalog and
 * lib/billing/browserbase-usage.ts for how the resulting balance is spent.
 */
export async function createBrowserbaseCreditPaymentIntent(
  tierId: string,
  billing: BillingDetails,
): Promise<CreateBrowserbaseCreditPaymentIntentResult> {
  const sessionUser = await getSession();
  if (!sessionUser) {
    throw new Error("User must be logged in to buy Browserbase minutes");
  }
  // Same rule as createAiCreditPaymentIntent.
  throwIfImpersonating(sessionUser, "Buying Browserbase minutes");
  const userId = sessionUser.userId;

  const tier = getBrowserbaseCreditTier(tierId);
  if (!tier) {
    throw new Error(`Browserbase credit tier "${tierId}" not found`);
  }

  const stripe = getStripe();
  if (!stripe) {
    throw new Error("Stripe is not configured on this server.");
  }
  const billingDetails = parseBillingDetails(billing);

  const userResult = await pool.query(
    `SELECT email, name, stripe_customer_id FROM users WHERE id = $1`,
    [userId],
  );
  const user = userResult.rows[0];
  if (!user) throw new Error("User not found");

  async function createStripeCustomer(): Promise<string> {
    const customer = await stripe!.customers.create({
      email: user.email,
      name: user.name ?? undefined,
      metadata: { userId: String(userId) },
    });
    await pool.query(`UPDATE users SET stripe_customer_id = $1 WHERE id = $2`, [
      customer.id,
      userId,
    ]);
    return customer.id;
  }

  let customerId: string;
  if (!user.stripe_customer_id) {
    customerId = await createStripeCustomer();
  } else {
    let existing: Stripe.Customer | Stripe.DeletedCustomer | null = null;
    try {
      existing = await stripe.customers.retrieve(user.stripe_customer_id);
    } catch (err) {
      // Only a customer Stripe genuinely does not have is safe to replace;
      // see isMissingStripeResource for why a bare catch here is not.
      if (!isMissingStripeResource(err)) throw err;
    }
    customerId =
      existing && !existing.deleted
        ? user.stripe_customer_id
        : await createStripeCustomer();
  }

  await stripe.customers.update(customerId, billingDetails);

  const paymentIntent = await stripe.paymentIntents.create({
    amount: tier.priceInCents,
    currency: "usd",
    customer: customerId,
    metadata: {
      userId: String(userId),
      browserbaseCreditTierId: tier.id,
    },
    automatic_payment_methods: { enabled: true },
  });

  if (!paymentIntent.client_secret) {
    throw new Error(
      "Failed to create payment intent for Browserbase credit purchase",
    );
  }

  return {
    clientSecret: paymentIntent.client_secret,
    paymentIntentId: paymentIntent.id,
  };
}

export interface ConfirmBrowserbaseCreditPurchaseResult {
  succeeded: boolean;
  /** The tier's minute amount when succeeded is true, otherwise 0. */
  minutes: number;
  /** The account's current purchased balance, in seconds, valid whenever succeeded is true. */
  balanceSeconds: number;
}

/**
 * Confirms a Browserbase credit purchase directly against Stripe via its
 * PaymentIntent id -- mirrors confirmAiCreditPurchase above exactly. The
 * webhook's payment_intent.succeeded handler stays the backup path for a
 * closed tab / lost connection.
 */
export async function confirmBrowserbaseCreditPurchase(
  paymentIntentId: string,
): Promise<ConfirmBrowserbaseCreditPurchaseResult> {
  const sessionUser = await getSession();
  if (!sessionUser) {
    throw new Error(
      "User must be logged in to confirm a Browserbase credit purchase",
    );
  }

  const stripe = getStripe();
  if (!stripe) {
    throw new Error("Stripe is not configured on this server.");
  }

  const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);

  if (paymentIntent.metadata?.userId !== String(sessionUser.userId)) {
    throw new Error("This purchase does not belong to your account");
  }

  const tier = getBrowserbaseCreditTier(
    paymentIntent.metadata?.browserbaseCreditTierId || "",
  );
  const succeeded = paymentIntent.status === "succeeded" && !!tier;

  if (succeeded) {
    const { credited } = await creditBrowserbaseCreditPurchase(
      paymentIntent.id,
      sessionUser.userId,
      tier!.minutes * 60,
    );
    await receiptCreditPurchase({
      credited,
      userId: sessionUser.userId,
      credit: "browserbase",
      quantity: tier!.minutes,
      amountCents: tier!.priceInCents,
      currency: paymentIntent.currency,
      createdAt: paymentIntent.created,
    });
  }

  const balanceSeconds = await getBrowserbaseCreditBalanceSeconds(
    sessionUser.userId,
  );

  return {
    succeeded,
    minutes: succeeded ? tier!.minutes : 0,
    balanceSeconds,
  };
}
