import { NextRequest, NextResponse } from "next/server";
import { noteOldAddress } from "@/lib/api/old-addresses";
import { DONATION_PURPOSE } from "@/lib/billing/donation";
import { getStripe } from "@/lib/billing/stripe";
import { isMissingStripeResource } from "@/lib/billing/stripe-errors";
import { invoicePaymentIntentId } from "@/lib/billing/invoice-payment-intent";
import { invoiceSubscriptionId } from "@/lib/billing/invoice-subscription";
import { resolvePlanFromStripeSubscription } from "@/lib/billing/stripe-catalog";
import {
  getPaidPlans,
  getPlanById,
  getPlanFromProductId,
  normalizePlanId,
  type PlanId,
} from "@/lib/billing/catalog";
import {
  sendEmail,
  paymentReceiptEmail,
  paymentFailedEmail,
  planCancelledEmail,
  creditPurchaseReceiptEmail,
  creditRefundEmail,
  subscriptionChangedEmail,
  type SubscriptionChangeKind,
} from "@/lib/email/email";
import {
  ACTIVE_SUBSCRIPTION_STATUSES,
  LIVE_SUBSCRIPTION_STATUSES,
  isLiveSubscriptionStatus,
} from "@/lib/billing/subscription-status";
import {
  applySubscriptionCreated,
  applySubscriptionDeleted,
  applySubscriptionUpdated,
  markSubscriptionPaid,
  markSubscriptionPastDue,
  readDunningExemption,
  subscriptionOwnershipSql,
} from "@/lib/billing/subscription-writes";
import { grantPremiumBadge, revokePremiumBadge } from "@/lib/billing/badges";
import { getAiCreditTier } from "@/lib/billing/ai-credit-catalog";
import {
  creditAiCreditPurchase,
  reverseAiCreditPurchase,
} from "@/lib/billing/ai-usage";
import { getGithubCreditTier } from "@/lib/billing/github-credit-catalog";
import {
  creditGithubCreditPurchase,
  reverseGithubCreditPurchase,
} from "@/lib/billing/github-review-usage";
import { getBrowserbaseCreditTier } from "@/lib/billing/browserbase-credit-catalog";
import {
  creditBrowserbaseCreditPurchase,
  reverseBrowserbaseCreditPurchase,
} from "@/lib/billing/browserbase-usage";
import { findAccountForSubscriptionEvent } from "@/lib/billing/subscription-lookup";
import {
  claimStripeEvent,
  releaseStripeEvent,
} from "@/lib/billing/stripe-event-marker";
import {
  creditPurchaseFromMetadata,
  recordReversedCreditPurchase,
  restorableFromMetadata,
  restorableToMetadata,
  restoreCreditsAfterDispute,
  reverseCreditsForDispute,
  reversedCreditKinds,
  type CreditKind,
} from "@/lib/billing/credit-reversal-ledger";
import { recordBillingEvent } from "@/lib/billing/billing-ledger";
import { computeMrr, upsertTodaySnapshot } from "@/lib/billing/mrr";
// The failed renewal attempt that cancels (owner decision T10), shared with the
// Revenue page so its "next failure cancels" warning reads the same number.
import { DUNNING_POLICY_ATTEMPTS } from "@/lib/admin/revenue/types";
import { subscriptionBillingStamp } from "@/lib/billing/subscription-amount";
import {
  cancellationReason,
  recordSubscriptionMovement,
  type SubscriptionMrrState,
} from "@/lib/billing/subscription-ledger";
import pool from "@/lib/database/db";
import { normalizeLocale } from "@/lib/i18n/recipient-locale";
import type { Locale } from "@/lib/i18n/config";
import Stripe from "stripe";
import { sendAdminAlert } from "@/lib/admin/alert-webhook";
import { withErrorHandling } from "@/lib/api/api-utils";
import { getClientIp } from "@/lib/api/request-utils";
import { emitAuditEvent } from "@/lib/audit/record";
import { logError } from "@/lib/logging/log";
import { convertReferralForInvoice } from "@/lib/referrals/conversion";
import { reverseReferralForCharge } from "@/lib/referrals/payout";
import { applyTrialSubscriptionEvent } from "@/lib/billing/trial-lifecycle";

/**
 * The subscription as Stripe has it now, rather than as the event saw it.
 *
 * Stripe promises delivery, not order, so an event's snapshot can be older
 * than something already applied. A customer.subscription.updated taken while
 * the subscription was still active, delivered after it was cancelled, used to
 * write the paid plan back onto a row the cancellation had freed, and the
 * ownership guard let it, because a cancelled row is bound to nothing. Writing
 * the live object instead makes the order of delivery irrelevant: whichever
 * event is processed last writes what is true at that moment.
 *
 * The price's product is expanded so the plan can be read from what is billed
 * without a second request.
 *
 * A subscription Stripe genuinely does not have is not billing anyone, so it is
 * treated as cancelled. Any other failure is thrown: the handler answers 500,
 * the idempotency marker is rolled back and Stripe redelivers.
 */
async function retrieveLiveSubscription(
  stripe: Stripe,
  subscriptionId: string,
  snapshot?: Stripe.Subscription,
): Promise<Stripe.Subscription> {
  try {
    return await stripe.subscriptions.retrieve(subscriptionId, {
      expand: ["items.data.price.product"],
    });
  } catch (err) {
    if (!isMissingStripeResource(err)) throw err;
    return {
      ...(snapshot ?? { id: subscriptionId, metadata: {} }),
      status: "canceled",
    } as Stripe.Subscription;
  }
}

const PAID_PLAN_IDS: readonly PlanId[] = getPaidPlans().map((p) => p.id);

/**
 * Stamped on a subscription the two-strike rule cancelled, so the deleted
 * event it causes knows the customer has already been told.
 */
const TWO_STRIKE_CANCEL_COMMENT = "Renewal payment failed twice";

/**
 * A subscription's MRR as the revenue page counts it (lib/billing/mrr.ts):
 * the billed amount when one is stamped, the catalog price otherwise, and
 * zero for a status that is not paying.
 */
function mrrState(
  plan: string | null,
  status: string | null,
  billingInterval: string | null,
  amountCents: number | null,
): SubscriptionMrrState {
  return {
    plan,
    billingInterval,
    mrrCents: computeMrr([
      {
        plan,
        subscription_status: status,
        billing_interval: billingInterval,
        subscription_amount_cents: amountCents,
      },
    ]).mrrCents,
    estimated: amountCents == null,
  };
}

/** The plan a subscription's checkout stamped on it, if any. */
function checkoutPlan(subscription: Stripe.Subscription): string | null {
  const planId = subscription.metadata?.planId;
  return (
    (planId && normalizePlanId(planId)) ||
    getPlanFromProductId(subscription.metadata?.productId || "") ||
    null
  );
}

/**
 * The common part of a billing audit row: Stripe acted, on this account, and
 * the event id ties the row to the delivery. Emitted at the end of a case,
 * after its writes, so an event that throws and is redelivered leaves one row.
 */
function stripeAudit(event: Stripe.Event, userId: number) {
  return { actorLabel: "stripe", targetUserId: userId, targetRef: event.id };
}

/**
 * The ledger row for a subscription that ended. Its MRR before is the last the
 * ledger recorded; for a subscription older than the ledger it is what the
 * subscription itself bills, under the plan its checkout stamped on it.
 */
async function recordSubscriptionEnded(
  event: Stripe.Event,
  userId: number,
  customerId: string,
  subscription: Stripe.Subscription,
): Promise<void> {
  const plan = checkoutPlan(subscription);
  const none = mrrState(null, null, null, null);
  await recordSubscriptionMovement({
    stripeEventId: event.id,
    occurredAt: new Date(event.created * 1000),
    userId,
    customerId,
    subscriptionId: subscription.id,
    after: none,
    // An abandoned checkout expires without ever paying, so it ends no MRR.
    fallbackBefore:
      subscription.status === "incomplete_expired"
        ? none
        : mrrState(
            plan,
            "active",
            subscription.items?.data?.[0]?.price?.recurring?.interval ?? null,
            subscriptionBillingStamp(subscription).amountCents,
          ),
    ended: true,
    reason: cancellationReason(
      subscription.cancellation_details,
      TWO_STRIKE_CANCEL_COMMENT,
    ),
  });
}

/** A Stripe reference that may arrive as an id or as the expanded object. */
function stripeId(
  ref: string | { id: string } | null | undefined,
): string | null {
  if (!ref) return null;
  return typeof ref === "string" ? ref : ref.id;
}

/** A charge's invoice, which only payloads from older pinned API versions
 *  still carry; narrowed by checking the value rather than asserting a type. */
function legacyChargeInvoiceId(charge: Stripe.Charge): string | null {
  if (!("invoice" in charge)) return null;
  const ref: unknown = charge.invoice;
  if (typeof ref === "string") return ref || null;
  if (
    ref &&
    typeof ref === "object" &&
    "id" in ref &&
    typeof ref.id === "string"
  )
    return ref.id;
  return null;
}

/**
 * Receipt and clawback notice for a one-time credit purchase.
 *
 * invoice.payment_succeeded (a subscription) has receipted since it was
 * written. A credit purchase is a different Stripe flow entirely
 * (payment_intent.succeeded) and had no email at all: money left the card, the
 * balance moved, and the only record was a server log line the customer cannot
 * read. Same for the reverse: a refund or a chargeback silently removed credit
 * the customer can see in the UI.
 *
 * Both are transactional and are sent through sendEmail directly, like the
 * subscription receipt above: a customer cannot opt out of the record of a
 * charge on their own card. Best-effort, and never allowed to fail the
 * webhook, which must still return 200 or Stripe retries the whole event.
 */
async function emailCreditReceipt(
  userId: number,
  build: (
    locale: Locale,
  ) => Promise<{ subject: string; text: string; html: string }>,
): Promise<void> {
  try {
    const res = await pool.query<{ email: string; locale: string | null }>(
      "SELECT email, locale FROM users WHERE id = $1",
      [userId],
    );
    const email = res.rows[0]?.email;
    if (!email) return;
    await sendEmail({
      to: email,
      ...(await build(normalizeLocale(res.rows[0]?.locale))),
    });
  } catch (err) {
    console.error("[Stripe] credit receipt email failed:", err);
  }
}

/**
 * The clawback half. A refund or a chargeback removes credit the customer can
 * see on their balance page, and said nothing at all, so the balance simply
 * dropped. One message per ledger that actually reversed; in practice a
 * PaymentIntent only ever carries one tier, so that is one message.
 */
async function emailCreditReversals(
  reversals: Array<{
    reversed: boolean;
    userId?: number | null;
    quantity: number;
    credit: CreditKind;
  }>,
  amountCents: number,
  currency: string,
  disputed: boolean,
): Promise<void> {
  // The whole loop is guarded, not just each send. This runs inside the
  // handler's own try, whose catch returns 500 AND deletes the idempotency
  // marker so Stripe retries the event: letting a receipt throw would mean
  // re-running a clawback because an email failed.
  try {
    for (const r of reversals) {
      if (!r.reversed || !r.userId) continue;
      await emailCreditReceipt(r.userId, (locale) =>
        creditRefundEmail(locale, {
          credit: r.credit,
          quantity: r.quantity,
          amountCents,
          currency,
          disputed,
        }),
      );
    }
  } catch (err) {
    console.error("[Stripe] credit reversal notices failed:", err);
  }
}

/** A ledger amount in the unit its receipt names: Browserbase is stored in seconds. */
function creditQuantity(kind: CreditKind, amount: number): number {
  return kind === "browserbase" ? Math.round(amount / 60) : amount;
}

/**
 * Whether the charge behind a credit purchase has already been refunded or
 * disputed, read before anything is credited.
 *
 * Stripe can deliver payment_intent.succeeded after charge.refunded, and a
 * credit granted then is never clawed back: the refund ran first and found
 * nothing to reverse. A charge refunded down to nothing counts even while
 * `refunded` lags. A partial refund does not, for the same reason
 * charge.refunded does not reverse one.
 */
async function creditChargeState(
  stripe: Stripe,
  paymentIntent: Stripe.PaymentIntent,
): Promise<"refunded" | "disputed" | null> {
  const latest = paymentIntent.latest_charge;
  if (!latest) return null;
  let charge: Stripe.Charge;
  if (typeof latest === "string") {
    try {
      charge = await stripe.charges.retrieve(latest);
    } catch (err) {
      if (!isMissingStripeResource(err)) throw err;
      return null;
    }
  } else {
    charge = latest;
  }
  if (charge.disputed) return "disputed";
  const fullyRefunded =
    charge.refunded ||
    (charge.amount > 0 && (charge.amount_refunded ?? 0) >= charge.amount);
  return fullyRefunded ? "refunded" : null;
}

/**
 * A Stripe error a redelivery would get again, because the request itself
 * was refused (a restricted key without the permission, a parameter Stripe
 * will not take), as opposed to Stripe being unreachable, rate limiting, or a
 * write conflict, which a later attempt gets past.
 */
function isRefusedStripeRequest(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const status = (err as { statusCode?: unknown }).statusCode;
  return (
    typeof status === "number" &&
    status >= 400 &&
    status < 500 &&
    status !== 409 &&
    status !== 429
  );
}

/** The PaymentIntent's credit purchase, if it was one; one request. */
async function creditPurchaseForPaymentIntent(
  stripe: Stripe,
  paymentIntentId: string,
) {
  try {
    const pi = await stripe.paymentIntents.retrieve(paymentIntentId);
    return creditPurchaseFromMetadata(pi.metadata);
  } catch (err) {
    if (!isMissingStripeResource(err)) throw err;
    return null;
  }
}

// Billing email helpers. Every send built on these runs best-effort AFTER the
// event's business logic, wrapped in its own try/catch: the event is already
// processed and the row already written by the time we email, so a mail
// failure must never change the webhook's 2xx or its idempotency.
async function lookupBillingRecipient(
  customerId: string,
): Promise<{ email: string; plan: string; locale: Locale } | null> {
  if (!customerId) return null;
  try {
    const r = await pool.query<{
      email: string;
      plan: string;
      locale: string | null;
    }>(
      "SELECT email, plan, locale FROM users WHERE stripe_customer_id = $1 LIMIT 1",
      [customerId],
    );
    const row = r.rows[0];
    // The receipt is written in the language the account saved.
    return row ? { ...row, locale: normalizeLocale(row.locale) } : null;
  } catch (err) {
    console.error("[Stripe] billing recipient lookup failed:", err);
    return null;
  }
}

function formatBillingDate(
  unixSeconds: number | null | undefined,
  // The staff alert below stays in English; a receipt passes its reader's.
  locale: string = "en-US",
): string {
  const ms = unixSeconds ? unixSeconds * 1000 : Date.now();
  return new Date(ms).toLocaleDateString(locale, {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

function planDisplayName(planId: string | null | undefined): string {
  return getPlanById(planId ?? "")?.name ?? "your plan";
}

// Upgrade vs downgrade is decided purely on the plans' monthly price, so a
// move to a pricier tier reads "upgraded" and a cheaper one "downgraded";
// same plan (a reactivation, e.g. past_due -> active) reads "renewed".
function resolveSubscriptionChangeKind(
  oldPlanId: string | null,
  newPlanId: string,
): SubscriptionChangeKind {
  const oldPrice = getPlanById(oldPlanId ?? "")?.priceInCents ?? 0;
  const newPrice = getPlanById(newPlanId)?.priceInCents ?? 0;
  if (newPrice > oldPrice) return "upgraded";
  if (newPrice < oldPrice) return "downgraded";
  return "renewed";
}

// Get webhook secret lazily to avoid issues during build time
function getWebhookSecret() {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    throw new Error("STRIPE_WEBHOOK_SECRET environment variable is not set");
  }
  return secret;
}

/**
 * Defence-in-depth for one-time credit grants: confirm the amount Stripe
 * actually settled matches the tier's catalog price before crediting.
 * Credit tier ids are immutable by contract (never re-mapped to a different
 * price -- see each catalog's id doc comment), so a mismatch means tampered
 * metadata or a bug, never a legitimate price change on an in-flight
 * checkout. The webhook is already signature-verified and the amount is set
 * server-side at PaymentIntent creation, so this should never fire; when it
 * does, refuse the grant and log loudly rather than credit a wrong amount.
 */
function creditAmountMatches(
  paymentIntent: Stripe.PaymentIntent,
  expectedCents: number,
  eventId: string,
  label: string,
): boolean {
  const settled = paymentIntent.amount_received ?? paymentIntent.amount;
  if (settled !== expectedCents) {
    console.error(
      `[Stripe] ${label} amount mismatch: settled ${settled} != tier price ${expectedCents} for payment_intent ${paymentIntent.id} (event ${eventId}). Refusing to credit.`,
    );
    return false;
  }
  return true;
}

/**
 * A paid event that no account claims: the customer has been charged and
 * nobody received the plan. The handler still answers 200, so Stripe does not
 * retry and this is the only chance anyone has to hear about it.
 *
 * Only ids go in the row and the alert. The event id is enough to find the
 * customer in the Stripe dashboard, and an address never belongs in a log.
 */
async function reportNoAccount(
  event: Stripe.Event,
  ids: { customerId?: string | null; subscriptionId?: string | null },
  paid: boolean,
): Promise<void> {
  if (!paid) {
    // Nothing was charged, so there is nothing to lose: an incomplete
    // subscription for somebody we have no record of is routine.
    console.log(
      `[Stripe] ${event.type} matched no account and nothing was paid (event ${event.id})`,
    );
    return;
  }
  const context = {
    eventId: event.id,
    eventType: event.type,
    customerId: ids.customerId ?? undefined,
    subscriptionId: ids.subscriptionId ?? undefined,
  };
  logError("stripe", "a paid event matched no account", undefined, context);
  void sendAdminAlert({
    event: "stripe_payment_unmatched",
    severity: "critical",
    message: `Stripe event ${event.id} (${event.type}) is for a subscription that is paying, and no account claims it. Nobody received the plan: find the customer in Stripe and apply it by hand.`,
    context,
  });
  await recordBillingEvent({
    stripeEventId: event.id,
    occurredAt: new Date(event.created * 1000),
    kind: "unmatched_payment",
    stripeCustomerId: ids.customerId ?? null,
    stripeSubscriptionId: ids.subscriptionId ?? null,
  });
}

/**
 * A subscription write that changed no row, sorted into what it means.
 *
 * "No row updated" covers two cases that must not be treated alike. If an
 * account exists for the event, the ownership guard refused to touch it
 * because it already holds this subscription or is on another live one: the
 * normal result of a `created` that arrives after the buyer confirmed payment,
 * and the account is exactly where it should be. If none exists, a paying
 * customer has nobody to receive the plan. Only that second case may alert, or
 * a successful purchase raises a critical alarm.
 *
 * `lookup` holds only the keys the write actually tried; see
 * findAccountForSubscriptionEvent.
 */
async function reportUnappliedSubscriptionEvent(
  event: Stripe.Event,
  ids: { customerId?: string | null; subscriptionId?: string | null },
  lookup: {
    userId?: number | null;
    customerId?: string | null;
    email?: string | null;
  },
  paid: boolean,
): Promise<void> {
  if (await findAccountForSubscriptionEvent(lookup)) {
    console.log(
      `[Stripe] ${event.type} found its account but the account already holds this subscription or another live one; leaving it as it is (event ${event.id})`,
    );
    return;
  }
  await reportNoAccount(event, ids, paid);
}

export const POST = withErrorHandling(async (req: NextRequest) => {
  const stripe = getStripe();
  if (!stripe) {
    return NextResponse.json(
      { error: "Stripe is not configured" },
      { status: 503 },
    );
  }

  const body = await req.text();
  const signature = req.headers.get("stripe-signature")!;

  // A missing STRIPE_WEBHOOK_SECRET used to surface as "Invalid signature" with
  // a 400, indistinguishable from a forged request, so a deployment that had
  // simply not been given the secret looked like it was under attack while
  // every real Stripe event was silently dropped (and 400 means Stripe stops
  // retrying). Report it as what it is: a misconfiguration, a 503 so Stripe
  // retries once it is fixed, and an admin alert.
  if (!process.env.STRIPE_WEBHOOK_SECRET) {
    console.error(
      "[Stripe] STRIPE_WEBHOOK_SECRET is not set. Every incoming Stripe event is being rejected; subscriptions and credits will not be applied.",
    );
    void sendAdminAlert({
      event: "stripe_webhook_secret_missing",
      severity: "critical",
      message:
        "STRIPE_WEBHOOK_SECRET is not configured, so no Stripe webhook can be verified. Payments will not be applied until it is set.",
    });
    return NextResponse.json(
      { error: "Webhook not configured" },
      { status: 503 },
    );
  }

  let event: Stripe.Event;

  try {
    event = stripe.webhooks.constructEvent(body, signature, getWebhookSecret());
  } catch (err) {
    console.error("Webhook signature verification failed:", err);
    emitAuditEvent({
      event: "billing.webhook_signature_invalid",
      actorLabel: "stripe",
      ip: await getClientIp(),
    });
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  // Signed by Stripe, so this really is Stripe still using the v3 address.
  noteOldAddress(req.nextUrl.pathname);

  // Idempotency: Stripe retries events on any 5xx, and operators can also
  // replay from the dashboard. Without this guard a single
  // customer.subscription.created event would plan-upgrade the user
  // twice (and re-grant the premium badge, etc.).
  try {
    if (!(await claimStripeEvent(event.id, event.type))) {
      return NextResponse.json({ received: true, replay: true });
    }
  } catch (err) {
    // If the table doesn't exist yet (fresh deploy) we still want to
    // process the event; fall through and log.
    console.error("[Stripe] idempotency check failed (continuing):", err);
  }

  try {
    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object as Stripe.Checkout.Session;
        // "unpaid" means the session completed (e.g. the form was
        // submitted) but the payment itself didn't go through -- granting
        // access on that is the same class of bug as gating below on
        // subscription.status.
        const sessionIsPaid = session.payment_status !== "unpaid";

        // AI credit purchases no longer go through a Checkout Session at
        // all (see app/actions/stripe.ts's createAiCreditPaymentIntent,
        // which creates a real PaymentIntent directly and confirms it
        // through Stripe Elements on app/ai-credits/page.tsx) -- the
        // payment_intent.succeeded case below is where those get credited
        // now. Every session this route still sees here is a real
        // subscription checkout.
        const customerEmail = session.customer_email;
        const customerId = session.customer as string;
        const subscriptionId = session.subscription as string;

        // Get userId and planId directly from session metadata (set in startCheckoutSession)
        const userId = session.metadata?.userId
          ? parseInt(session.metadata.userId, 10)
          : null;
        // normalizePlanId: a checkout started before 4.0 names a pre-4.0 plan.
        let plan = normalizePlanId(session.metadata?.planId || "");

        // Validate the plan is a valid paid plan
        if (!plan || !PAID_PLAN_IDS.includes(plan as PlanId)) {
          // Fall back to what the subscription is billed for. This used to
          // guess from the price's nickname, which nothing in this app ever
          // sets.
          if (subscriptionId) {
            const subscription = await retrieveLiveSubscription(
              stripe,
              subscriptionId,
            );
            plan = await resolvePlanFromStripeSubscription(
              stripe,
              subscription,
            );
          }
        }

        if (subscriptionId) {
          let result;
          const planToWrite = plan && sessionIsPaid ? plan : "free";
          const statusToWrite = sessionIsPaid ? "active" : "incomplete";

          // An unpaid checkout must not be able to downgrade a live plan.
          //
          // A session that completes with payment_status "unpaid" writes
          // plan=free, status=incomplete and rebinds stripe_subscription_id,
          // and it was keyed on the metadata userId alone with no regard for
          // what subscription the row was already on. A subscriber who opened
          // a second checkout to change plans and did not finish paying had
          // their active plan wiped and their subscription id repointed at the
          // abandoned one, from an event that reports itself as handled.
          //
          // The paid branch stays unconditional on purpose: this handler is
          // what grants the plan on the normal path, and it commonly arrives
          // before customer.subscription.updated. Delaying activation to close
          // a downgrade would trade a rare wrong answer for a routine one.
          //
          // Same ownership rule the subscription handlers use: a row bound to
          // a live subscription is only moved by that subscription's own
          // events, and a row bound to nothing or to one that has ended is
          // free to be claimed. So a first-time buyer whose checkout is still
          // pending is still recorded, which is what makes the incomplete
          // state useful at all.
          const ownershipGuard = sessionIsPaid
            ? ""
            : ` AND ${subscriptionOwnershipSql("$3", "$6")}`;
          const liveStatuses = LIVE_SUBSCRIPTION_STATUSES;

          // Primary: Update by userId if available (most reliable - ID never changes)
          if (userId) {
            result = await pool.query(
              `UPDATE users SET
                plan = $1,
                stripe_customer_id = $2,
                stripe_subscription_id = $3,
                subscription_status = $4
              WHERE id = $5${ownershipGuard}
              RETURNING id, email`,
              sessionIsPaid
                ? [
                    planToWrite,
                    customerId,
                    subscriptionId,
                    statusToWrite,
                    userId,
                  ]
                : [
                    planToWrite,
                    customerId,
                    subscriptionId,
                    statusToWrite,
                    userId,
                    liveStatuses,
                  ],
            );
            if (result.rowCount && result.rowCount > 0) {
              console.log(
                `[Stripe] User ID ${userId} upgraded to ${planToWrite}`,
              );
              if (sessionIsPaid) await grantPremiumBadge(userId);
            }
          }

          // Fallback: Update by email if userId lookup failed
          if ((!result || result.rowCount === 0) && customerEmail) {
            result = await pool.query(
              `UPDATE users SET
                plan = $1,
                stripe_customer_id = $2,
                stripe_subscription_id = $3,
                subscription_status = $4
              WHERE LOWER(email) = LOWER($5)${ownershipGuard}
              RETURNING id, email`,
              sessionIsPaid
                ? [
                    planToWrite,
                    customerId,
                    subscriptionId,
                    statusToWrite,
                    customerEmail,
                  ]
                : [
                    planToWrite,
                    customerId,
                    subscriptionId,
                    statusToWrite,
                    customerEmail,
                    liveStatuses,
                  ],
            );
            if (result.rowCount && result.rowCount > 0) {
              // log userId (already known from
              // RETURNING) instead of customerEmail. PII stays out of
              // log aggregators.
              console.log(
                `[Stripe] User ID ${result.rows[0].id} upgraded to ${planToWrite} (by-email fallback)`,
              );
              if (sessionIsPaid) await grantPremiumBadge(result.rows[0].id);
            }
          }

          // Outside the email guard above: a session with no customer_email
          // and a userId that matched nothing used to log nothing at all. The
          // lookup uses only the two keys the UPDATEs used, so a user found
          // by some other key is not mistaken for a refusal.
          if (!result || result.rowCount === 0) {
            await reportUnappliedSubscriptionEvent(
              event,
              { customerId, subscriptionId },
              { userId, email: customerEmail },
              sessionIsPaid,
            );
          }
        }
        break;
      }

      case "customer.subscription.created": {
        // New subscription created - update user's plan
        const subscription = event.data.object as Stripe.Subscription;
        const customerId = subscription.customer as string;

        const userId = subscription.metadata?.userId
          ? parseInt(subscription.metadata.userId, 10)
          : null;
        // The billed price first, the checkout's metadata last: see
        // resolvePlanFromStripeSubscription.
        const plan = await resolvePlanFromStripeSubscription(
          stripe,
          subscription,
        );

        // This event fires the instant Stripe creates the subscription
        // object, while it's still "incomplete" and nothing has been
        // charged -- writing the resolved plan straight to the users row
        // here (as this used to) granted paid-plan feature limits (scan
        // count, etc.) to anyone who merely clicked a plan, before they
        // ever completed payment. Only write the real plan once the
        // subscription is genuinely paid; otherwise leave the account on
        // "free" (customer.subscription.updated picks up the later
        // incomplete -> active transition and writes the real plan then).
        const planToWrite =
          plan && ACTIVE_SUBSCRIPTION_STATUSES.includes(subscription.status)
            ? plan
            : "free";
        // Interval feeds the admin MRR estimate. Mirrors planToWrite: only
        // recorded once the subscription is genuinely paid, null otherwise.
        const intervalToWrite =
          planToWrite !== "free"
            ? (subscription.items?.data?.[0]?.price?.recurring?.interval ??
              null)
            : null;

        // All three lookups below go through applySubscriptionCreated, which
        // refuses a row already bound to this subscription or to another one
        // that is still live. Stripe does not order its deliveries, and this
        // is the event whose place in the order is knowable: `created` is
        // always the oldest thing that can be said about a subscription, so
        // it never gets to overwrite something newer. Before the guard, a
        // `created` redelivered after the customer had confirmed payment wrote
        // "free"/"incomplete" back over an active plan and revoked the badge.
        const stamp = subscriptionBillingStamp(subscription);
        const write = {
          subscriptionId: subscription.id,
          customerId,
          plan: planToWrite,
          status: subscription.status,
          billingInterval: intervalToWrite,
          stamp,
        };
        let matchedUserId: number | null = null;

        // Primary: Update by userId if available (most reliable)
        if (userId) {
          matchedUserId = (
            await applySubscriptionCreated(write, { by: "id", userId })
          ).userId;
          if (matchedUserId) {
            console.log(
              `[Stripe] Subscription created for user ID ${userId}, plan: ${planToWrite}, status: ${subscription.status}`,
            );
            if (planToWrite !== "free") {
              await grantPremiumBadge(matchedUserId);
            }
          }
        }

        // Fallback: Try stripe_customer_id
        if (!matchedUserId) {
          matchedUserId = (
            await applySubscriptionCreated(write, { by: "customer" })
          ).userId;
          if (matchedUserId) {
            console.log(
              `[Stripe] Subscription created for customer ${customerId}, plan: ${planToWrite}, status: ${subscription.status}`,
            );
            if (planToWrite !== "free") {
              await grantPremiumBadge(matchedUserId);
            }
          }
        }

        // Last fallback: Try email from Stripe customer
        let stripeCustomerEmail: string | null = null;
        if (!matchedUserId) {
          const customer = (await stripe.customers.retrieve(
            customerId,
          )) as Stripe.Customer;
          stripeCustomerEmail = customer.email;
          if (customer.email) {
            matchedUserId = (
              await applySubscriptionCreated(write, {
                by: "email",
                email: customer.email,
              })
            ).userId;
            if (matchedUserId) {
              // log userId from RETURNING
              // instead of customer.email. PII stays out of logs.
              console.log(
                `[Stripe] Subscription created for user ID ${matchedUserId}, plan: ${planToWrite}, status: ${subscription.status}`,
              );
              if (planToWrite !== "free") {
                await grantPremiumBadge(matchedUserId);
              }
            }
          }
        }

        // Outside the email guard above, so a Stripe customer with no email
        // is reported too. All three lookups can come back empty because the
        // guard refused a row that already knows this subscription (a
        // `created` delivered after the buyer confirmed payment), not only
        // because no account exists; the report tells the two apart.
        if (!matchedUserId) {
          await reportUnappliedSubscriptionEvent(
            event,
            { customerId, subscriptionId: subscription.id },
            { userId, customerId, email: stripeCustomerEmail },
            ACTIVE_SUBSCRIPTION_STATUSES.includes(subscription.status),
          );
        }

        // Best-effort "subscription started" notice, only when the create
        // event already resolved to a real paid plan (a subscription created
        // straight into an active status) AND actually landed on a row. The
        // far more common default_incomplete flow writes "free" here and its
        // real activation email fires later on customer.subscription.updated,
        // so this doesn't double-send for that path.
        if (planToWrite !== "free" && matchedUserId) {
          try {
            const recipient = await lookupBillingRecipient(customerId);
            if (recipient?.email) {
              await sendEmail({
                to: recipient.email,
                ...(await subscriptionChangedEmail(recipient.locale, {
                  kind: "upgraded",
                  planName: planDisplayName(planToWrite),
                  previousPlanName: "Free",
                })),
              });
            }
          } catch (emailErr) {
            console.error(
              "[Stripe] subscription-created email failed:",
              emailErr,
            );
          }
        }

        // `created` is the first thing said about a subscription, so it
        // starts from nothing. The usual incomplete one writes no row here;
        // the updated event that activates it does.
        if (matchedUserId) {
          await recordSubscriptionMovement({
            stripeEventId: event.id,
            occurredAt: new Date(event.created * 1000),
            userId: matchedUserId,
            customerId,
            subscriptionId: subscription.id,
            after: mrrState(
              planToWrite,
              subscription.status,
              intervalToWrite,
              stamp.amountCents,
            ),
            fallbackBefore: mrrState(null, null, null, null),
          });
        }
        // The usual incomplete subscription starts on the updated event that
        // activates it; this one was created already paying.
        if (matchedUserId && planToWrite !== "free") {
          emitAuditEvent({
            event: "billing.subscription_started",
            ...stripeAudit(event, matchedUserId),
            metadata: {
              plan: planToWrite,
              interval: intervalToWrite ?? undefined,
              stripeEventId: event.id,
            },
          });
        }
        await applyTrialSubscriptionEvent(event, subscription);
        break;
      }

      case "customer.subscription.updated": {
        const snapshot = event.data.object as Stripe.Subscription;
        const customerId = snapshot.customer as string;
        const subscription = await retrieveLiveSubscription(
          stripe,
          snapshot.id,
          snapshot,
        );

        // A cancelled subscription is the deleted event's business, and this
        // gives it the same write: the staff floor rather than a flat "free",
        // and the subscription id cleared rather than bound to something
        // that has ended. Both events arrive for one cancellation, in either
        // order, and the ownership guard keeps either from touching a row
        // that has moved on to another live subscription.
        if (subscription.status === "canceled") {
          const ended = await applySubscriptionDeleted({
            subscriptionId: subscription.id,
            customerId,
          });
          if (ended.userId) {
            await revokePremiumBadge(ended.userId);
            console.log(
              `[Stripe] Subscription ${subscription.id} is canceled in Stripe; customer ${customerId} is off the paid plan (event ${event.id})`,
            );
            await recordSubscriptionEnded(
              event,
              ended.userId,
              customerId,
              subscription,
            );
            emitAuditEvent({
              event: "billing.subscription_canceled",
              ...stripeAudit(event, ended.userId),
              metadata: {
                previousPlan: checkoutPlan(subscription) ?? undefined,
                stripeEventId: event.id,
              },
            });
          }
          await applyTrialSubscriptionEvent(event, subscription);
          break;
        }

        const plan = await resolvePlanFromStripeSubscription(
          stripe,
          subscription,
        );

        // A subscription created with payment_behavior: "default_incomplete"
        // (app/actions/stripe.ts) starts life "incomplete" --
        // customer.subscription.created fires for that object before
        // payment is confirmed, and both the plan and the badge are
        // correctly withheld there. The transition to "active" once the
        // client confirms the PaymentElement lands here instead, so this is
        // where a completed checkout actually gets its plan and badge.
        // Symmetrically, if the 23-hour confirmation window lapses the
        // subscription goes straight to "incomplete_expired" (or "unpaid"
        // after repeated invoice failures) WITHOUT a
        // customer.subscription.deleted event ever firing, so a plan/badge
        // granted earlier would otherwise never get revoked -- gating both
        // on the same isPaid check here handles every non-terminal status
        // (plain "incomplete" included) the same way, not just those two.
        const isPaid = ACTIVE_SUBSCRIPTION_STATUSES.includes(
          subscription.status,
        );
        const planToWrite = isPaid ? plan || "free" : "free";
        // A subscription set to cancel at period end is still status "active"
        // in Stripe, so persisting the raw status would silently overwrite the
        // "canceling" the cancel route wrote and make the DB (and any UI keyed
        // on subscription_status) claim the subscription is fully active. Keep
        // access (planToWrite is unaffected) but record the pending cancel.
        const statusToWrite =
          isPaid && subscription.cancel_at_period_end
            ? "canceling"
            : subscription.status;
        // Recurring interval feeds the admin MRR estimate (yearly subs are
        // amortized, not counted at the full monthly price). null when the
        // result isn't paid -- there's no recurring charge to attribute.
        const intervalToWrite = isPaid
          ? (subscription.items?.data?.[0]?.price?.recurring?.interval ?? null)
          : null;

        // Capture the account's email and current plan BEFORE the UPDATE
        // below overwrites the plan, so the best-effort change email can tell
        // an upgrade from a downgrade and knows where to send. It also carries
        // the row's current subscription binding, which is what decides
        // whether this event is even about the subscription the row holds.
        // Read-only and wrapped: it never affects the write or the response.
        // The interval and billed amount are where the ledger starts for a
        // subscription older than it.
        type PreviousRow = {
          id: number;
          email: string;
          plan: string;
          stripe_subscription_id: string | null;
          subscription_status: string | null;
          billing_interval?: string | null;
          subscription_amount_cents?: number | null;
          locale?: string | null;
        };
        let previousRow: PreviousRow | null = null;
        // A null previousRow means two different things: no account holds this
        // customer, or the read threw. Only the first is a missing account.
        let previousRowReadFailed = false;
        try {
          const prev = await pool.query<PreviousRow>(
            `SELECT id, email, plan, stripe_subscription_id, subscription_status,
                    billing_interval, subscription_amount_cents, locale
               FROM users WHERE stripe_customer_id = $1 LIMIT 1`,
            [customerId],
          );
          previousRow = prev.rows[0] ?? null;
        } catch (prevErr) {
          previousRowReadFailed = true;
          console.error(
            "[Stripe] previous-plan read failed (continuing):",
            prevErr,
          );
        }

        // The same rule applySubscriptionUpdated enforces in SQL, read here so
        // the badge reconcile and the change email below can tell "the guard
        // refused this event" apart from "the guard matched, nothing changed".
        // Both look like zero rows updated, and only the second should still
        // reconcile a badge.
        const rowOwnsThisSubscription =
          !previousRow ||
          !previousRow.stripe_subscription_id ||
          previousRow.stripe_subscription_id === subscription.id ||
          !isLiveSubscriptionStatus(previousRow.subscription_status);

        const stamp = subscriptionBillingStamp(subscription);
        const result = await applySubscriptionUpdated({
          subscriptionId: subscription.id,
          customerId,
          plan: planToWrite,
          status: statusToWrite,
          billingInterval: intervalToWrite,
          stamp,
        });
        // Reconcile the premium badge on EVERY event this subscription owns,
        // not only when the UPDATE above changed a row: grant/revoke are
        // idempotent, and gating them on the IS DISTINCT FROM rowcount meant a
        // retry after the row had already been updated (e.g. the first attempt
        // committed the UPDATE then threw in the badge grant) would find
        // rowCount:0 and skip the badge forever.
        const reconcileUserId =
          result.userId ?? (rowOwnsThisSubscription ? previousRow?.id : null);
        if (reconcileUserId) {
          if (planToWrite !== "free") {
            await grantPremiumBadge(reconcileUserId);
          } else {
            await revokePremiumBadge(reconcileUserId);
          }
        }
        if (result.userId) {
          console.log(
            `[Stripe] Subscription updated for customer ${customerId}, plan: ${planToWrite}, status: ${subscription.status}`,
          );

          // Best-effort plan-change notice. Only for a real, active paid plan
          // (a move to free / a non-active status is handled by the cancel
          // path and isn't a user-facing "your plan changed" moment). This is
          // where the incomplete -> active first activation lands too, so a
          // brand-new subscriber gets an "upgraded from Free" email here.
          // Reuses previousRow (read before the UPDATE) for both the old plan
          // and the address, so no second lookup is needed. result.changed,
          // not result.userId: a renewal that only moves the period returns
          // a userId too, and must not send a "your plan changed" email.
          if (result.changed && planToWrite !== "free" && previousRow?.email) {
            try {
              const kind = resolveSubscriptionChangeKind(
                previousRow.plan,
                planToWrite,
              );
              await sendEmail({
                to: previousRow.email,
                ...(await subscriptionChangedEmail(
                  normalizeLocale(previousRow.locale),
                  {
                    kind,
                    planName: planDisplayName(planToWrite),
                    previousPlanName:
                      previousRow.plan && previousRow.plan !== planToWrite
                        ? planDisplayName(previousRow.plan)
                        : null,
                  },
                )),
              });
            } catch (emailErr) {
              console.error(
                "[Stripe] subscription-updated email failed:",
                emailErr,
              );
            }
          }
        } else if (!previousRow && !previousRowReadFailed) {
          // No account holds this customer, so the write could not have
          // matched. This is where a paid activation lands, and it used to
          // end here without a word.
          await reportNoAccount(
            event,
            { customerId, subscriptionId: subscription.id },
            isPaid,
          );
        } else if (previousRow && !rowOwnsThisSubscription) {
          console.log(
            `[Stripe] Subscription ${subscription.id} updated but customer ${customerId} is on another live subscription; leaving the account as it is (event ${event.id})`,
          );
        }

        // Only when the row moved: MRR is counted from users, so the ledger
        // follows what was written there. A renewal that only moved the
        // period writes no row.
        if (result.userId) {
          await recordSubscriptionMovement({
            stripeEventId: event.id,
            occurredAt: new Date(event.created * 1000),
            userId: result.userId,
            customerId,
            subscriptionId: subscription.id,
            after: mrrState(
              planToWrite,
              statusToWrite,
              intervalToWrite,
              stamp.amountCents,
            ),
            fallbackBefore: previousRow
              ? mrrState(
                  previousRow.plan,
                  previousRow.subscription_status,
                  previousRow.billing_interval ?? null,
                  previousRow.subscription_amount_cents ?? null,
                )
              : mrrState(null, null, null, null),
            // Stripe stops a subscription it cannot collect on without
            // deleting it: unpaid, or the first payment never completing.
            reason:
              statusToWrite === "unpaid" ||
              statusToWrite === "incomplete_expired"
                ? "non_payment"
                : "unknown",
          });
        }
        // Only a real change of plan: a renewal or a status move writes the
        // row too. Without the pre-read there is no "from" to record.
        if (
          result.userId &&
          result.changed &&
          previousRow &&
          previousRow.plan !== planToWrite
        ) {
          if (
            !PAID_PLAN_IDS.includes(previousRow.plan as PlanId) &&
            PAID_PLAN_IDS.includes(planToWrite as PlanId)
          ) {
            emitAuditEvent({
              event: "billing.subscription_started",
              ...stripeAudit(event, result.userId),
              metadata: {
                plan: planToWrite,
                interval: intervalToWrite ?? undefined,
                stripeEventId: event.id,
              },
            });
          } else {
            emitAuditEvent({
              event: "billing.plan_changed",
              ...stripeAudit(event, result.userId),
              metadata: {
                from: previousRow.plan,
                to: planToWrite,
                stripeEventId: event.id,
              },
            });
          }
        }
        await applyTrialSubscriptionEvent(event, subscription);
        break;
      }

      case "customer.subscription.deleted": {
        const subscription = event.data.object as Stripe.Subscription;
        const customerId = subscription.customer as string;

        // Downgrade to free and revoke the premium badge, but only if this is
        // the subscription the row is actually on. A customer left holding a
        // second, abandoned subscription gets a delete event for it too, and
        // keying that on the customer alone cancelled the live one instead.
        const result = await applySubscriptionDeleted({
          subscriptionId: subscription.id,
          customerId,
        });
        if (result.userId) {
          await revokePremiumBadge(result.userId);
          console.log(
            `[Stripe] Subscription canceled for customer ${customerId}`,
          );
        } else {
          console.log(
            `[Stripe] Subscription ${subscription.id} deleted but it is not the one customer ${customerId} is on; leaving the account as it is (event ${event.id})`,
          );
        }

        // Best-effort cancellation notice, only when a user actually matched.
        // The DB row was just reset to free/pro-floor above, so name the plan
        // that was actually canceled from the subscription object's own
        // metadata, not the post-reset row. A two-strike cancel has already
        // sent its own notice, which says why; this one would also claim
        // access lasts to the end of a period nobody paid for.
        const twoStrike =
          subscription.cancellation_details?.comment ===
          TWO_STRIKE_CANCEL_COMMENT;
        if (result.userId && !twoStrike) {
          try {
            const recipient = await lookupBillingRecipient(customerId);
            if (recipient?.email) {
              const canceledPlanId = checkoutPlan(subscription) ?? "";
              await sendEmail({
                to: recipient.email,
                ...(await subscriptionChangedEmail(recipient.locale, {
                  kind: "canceled",
                  planName:
                    getPlanById(canceledPlanId)?.name ?? "your subscription",
                })),
              });
            }
          } catch (emailErr) {
            console.error(
              "[Stripe] subscription-canceled email failed:",
              emailErr,
            );
          }
        }

        if (result.userId) {
          await recordSubscriptionEnded(
            event,
            result.userId,
            customerId,
            subscription,
          );
          emitAuditEvent({
            event: "billing.subscription_canceled",
            ...stripeAudit(event, result.userId),
            metadata: {
              previousPlan: checkoutPlan(subscription) ?? undefined,
              stripeEventId: event.id,
            },
          });
        }
        await applyTrialSubscriptionEvent(event, subscription);
        break;
      }

      // Recorded by the event claim above and nothing more: Stripe sends it
      // a fixed 3 days before the end, and the reminder has its own timing
      // (TRIAL_REMINDER_HOURS, lib/billing/trial-reminders.ts).
      case "customer.subscription.trial_will_end": {
        break;
      }

      case "invoice.payment_succeeded": {
        const invoice = event.data.object as Stripe.Invoice;
        const customerId = invoice.customer as string;

        if (customerId) {
          // Only a subscription invoice says anything about a subscription's
          // status. A one-off invoice used to mark the account "active" too,
          // which is the mirror image of the past_due problem below.
          const paidSubscriptionId = invoiceSubscriptionId(invoice);
          let clearedDunning = false;
          if (paidSubscriptionId) {
            // A receipt can arrive after the subscription it paid for has
            // ended, and the row it lands on is then bound to nothing, which
            // the ownership guard lets any subscription write to. Only clear
            // dunning when Stripe says the subscription is paying now.
            const live = await retrieveLiveSubscription(
              stripe,
              paidSubscriptionId,
            );
            if (live.status === "active" || live.status === "trialing") {
              clearedDunning = !!(
                await markSubscriptionPaid({
                  subscriptionId: paidSubscriptionId,
                  customerId,
                })
              ).userId;
            } else {
              console.log(
                `[Stripe] Invoice ${invoice.id} paid but subscription ${paidSubscriptionId} is ${live.status}; leaving its status to the subscription events (event ${event.id})`,
              );
            }
          }

          // Try to record in billing history (optional - don't fail if table doesn't exist)
          // The payer's subscription columns come back with the row so the
          // ledger copy can carry the plan and the MRR the payment kept up.
          type PayerRow = {
            user_id: number;
            plan: string | null;
            subscription_status?: string | null;
            billing_interval?: string | null;
            subscription_amount_cents?: number | null;
          };
          let historyRows: PayerRow[] | null = null;
          try {
            const history = await pool.query<PayerRow>(
              `WITH payer AS (
                 SELECT id, plan, subscription_status, billing_interval,
                        subscription_amount_cents
                   FROM users WHERE stripe_customer_id = $8
               ), recorded AS (
                 INSERT INTO billing_history
                   (user_id, stripe_invoice_id, stripe_payment_intent_id, amount_cents, currency, status, description, invoice_pdf_url)
                 SELECT id, $1, $2, $3, $4, $5, $6, $7 FROM payer
                 RETURNING user_id
               )
               SELECT recorded.user_id, payer.plan, payer.subscription_status,
                      payer.billing_interval, payer.subscription_amount_cents
                 FROM recorded JOIN payer ON payer.id = recorded.user_id`,
              [
                invoice.id,
                invoicePaymentIntentId(invoice),
                invoice.amount_paid,
                invoice.currency,
                "succeeded",
                invoice.description ||
                  `Payment for ${invoice.lines?.data?.[0]?.description || "subscription"}`,
                invoice.invoice_pdf,
                customerId,
              ],
            );
            historyRows = history.rows ?? [];
          } catch (historyErr) {
            // 42P01 = undefined_table (self-hosted install on a schema
            // predating this table) -- expected, not worth alarming on.
            // Anything else (constraint violation, connection drop, a
            // real bug) goes through console.error so it's captured by
            // the global error-log wrapper (lib/database/error-log-
            // capture.ts only wraps console.error, not console.log) and
            // shows up in the admin Error Logs panel instead of only
            // ever being visible in raw stdout.
            const isMissingTable =
              historyErr instanceof Error &&
              "code" in historyErr &&
              historyErr.code === "42P01";
            if (isMissingTable) {
              console.log(
                `[Stripe] billing_history table does not exist -- skipping history record.`,
              );
            } else {
              console.error(
                `[Stripe] Could not record billing history:`,
                historyErr,
              );
            }
          }

          // The ledger copy is what outlives the account, so a payment made
          // after the last boot's backfill is not lost when the account is
          // deleted. No account for the customer means nobody was receipted.
          // The MRR is the subscription's after this payment, so only a
          // subscription invoice has one.
          const payer = historyRows?.[0];
          const payerMrr =
            payer && paidSubscriptionId
              ? mrrState(
                  payer.plan,
                  payer.subscription_status ?? null,
                  payer.billing_interval ?? null,
                  payer.subscription_amount_cents ?? null,
                )
              : null;
          await recordBillingEvent({
            stripeEventId: event.id,
            occurredAt: new Date(event.created * 1000),
            kind:
              historyRows && historyRows.length === 0
                ? "unmatched_payment"
                : "payment_succeeded",
            userId: payer?.user_id ?? null,
            stripeCustomerId: customerId,
            stripeSubscriptionId: paidSubscriptionId,
            plan: payer?.plan ?? null,
            billingInterval: payerMrr?.billingInterval ?? null,
            mrrCents: payerMrr?.mrrCents ?? null,
            stripeInvoiceId: invoice.id,
            stripePaymentIntentId: invoicePaymentIntentId(invoice),
            amountCents: invoice.amount_paid,
            currency: invoice.currency,
            detail: { billingReason: invoice.billing_reason ?? null },
          });

          console.log(`[Stripe] Payment succeeded for customer ${customerId}`);

          // Best-effort receipt (transactional). Skip $0 invoices (trials,
          // fully-discounted cycles): there's nothing to receipt.
          try {
            const recipient = await lookupBillingRecipient(customerId);
            if (recipient?.email && invoice.amount_paid > 0) {
              await sendEmail({
                to: recipient.email,
                ...(await paymentReceiptEmail(recipient.locale, {
                  planName: planDisplayName(recipient.plan),
                  amountCents: invoice.amount_paid,
                  currency: invoice.currency,
                  date: formatBillingDate(
                    invoice.status_transitions?.paid_at ?? invoice.created,
                    recipient.locale,
                  ),
                  invoiceUrl:
                    invoice.hosted_invoice_url ?? invoice.invoice_pdf ?? null,
                })),
              });
            }
          } catch (emailErr) {
            console.error("[Stripe] payment receipt email failed:", emailErr);
          }

          // Out of past_due: the at-risk part of today's MRR moved.
          if (clearedDunning) await upsertTodaySnapshot();
        }
        break;
      }

      case "invoice.payment_failed": {
        const invoice = event.data.object as Stripe.Invoice;
        const customerId = invoice.customer as string;

        // past_due is a claim about a renewal, so it is only written when the
        // failed invoice belongs to the subscription the account is on and
        // that subscription was paying. A one-off invoice, a first invoice on
        // a checkout nobody completed, or a retry against an account that has
        // already cancelled all used to stamp past_due here, and none of them
        // has a later payment to clear it: the account read "past due" for
        // good. markSubscriptionPastDue reports whether it applied so the
        // dunning email follows the same rule instead of telling somebody
        // with no subscription that their payment failed.
        //
        // The live subscription is read for the same reason the updated
        // handler reads it: a failure delivered after the subscription ended
        // has nothing left to dun.
        const failedSubscriptionId = invoiceSubscriptionId(invoice);
        const liveFailed = failedSubscriptionId
          ? await retrieveLiveSubscription(stripe, failedSubscriptionId)
          : null;
        const dunnedUserId =
          failedSubscriptionId &&
          liveFailed &&
          isLiveSubscriptionStatus(liveFailed.status)
            ? (
                await markSubscriptionPastDue({
                  subscriptionId: failedSubscriptionId,
                  customerId,
                })
              ).userId
            : null;
        console.log(
          dunnedUserId
            ? `[Stripe] Payment failed for customer ${customerId} (attempt ${invoice.attempt_count})`
            : `[Stripe] Invoice ${invoice.id} failed for customer ${customerId} but it is not a renewal of their current subscription; leaving the account as it is (event ${event.id})`,
        );

        // Two strikes. Past_due alone kept the paid plan for as long as Stripe
        // kept the subscription past_due, so a card that never paid again
        // kept the plan. The second failed attempt at a renewal cancels the
        // subscription, and customer.subscription.deleted moves the account
        // to free. Only a renewal (a one-off invoice or a mid-cycle plan
        // change failing is not a lapsed subscription), only the account's
        // own current one (dunnedUserId), and never under a staff floor or a
        // gift. A redelivery is stopped by the idempotency marker, and a retry
        // after the cancel landed reads the subscription as canceled above.
        // Only while Stripe still has it past_due, too: the attempt count is
        // the event's, and a second strike delivered late, after the card was
        // fixed and the renewal paid, would otherwise cancel a subscription
        // that is paying again.
        //
        // The exemption is read on the first strike too, because the first
        // email promises what the second strike does: it only says a second
        // failure cancels the plan when this rule would actually cancel it.
        const isRenewal = invoice.billing_reason === "subscription_cycle";
        const exemption =
          dunnedUserId && isRenewal
            ? await readDunningExemption(dunnedUserId)
            : null;
        const exempt =
          !!exemption && (exemption.staffFloor || exemption.gifted);
        let cancelled = false;
        if (
          exemption &&
          dunnedUserId &&
          failedSubscriptionId &&
          liveFailed?.status === "past_due" &&
          (invoice.attempt_count ?? 0) >= DUNNING_POLICY_ATTEMPTS
        ) {
          if (exempt) {
            console.log(
              `[Stripe] Renewal failed ${invoice.attempt_count} times for user ${dunnedUserId}; not cancelling over a ${exemption.staffFloor ? "staff plan floor" : "gifted plan"} (event ${event.id})`,
            );
          } else {
            try {
              await stripe.subscriptions.cancel(
                failedSubscriptionId,
                {
                  prorate: false,
                  invoice_now: false,
                  cancellation_details: { comment: TWO_STRIKE_CANCEL_COMMENT },
                },
                { idempotencyKey: `two-strike-cancel-${failedSubscriptionId}` },
              );
              cancelled = true;
              console.log(
                `[Stripe] Renewal failed ${invoice.attempt_count} times; cancelled subscription ${failedSubscriptionId} for user ${dunnedUserId} (event ${event.id})`,
              );
            } catch (err) {
              // Already gone: whatever ended it sends its own deleted event.
              if (!isMissingStripeResource(err)) throw err;
            }
          }
        }

        // Best-effort dunning notice (transactional): the first strike says
        // it will be retried, the second that the plan was cancelled.
        // Never throws, so it can sit outside the email's try: the audit row
        // below names the plan from the same read.
        const recipient = dunnedUserId
          ? await lookupBillingRecipient(customerId)
          : null;
        try {
          if (recipient?.email) {
            const amountCents = invoice.amount_due ?? invoice.amount_paid ?? 0;
            await sendEmail({
              to: recipient.email,
              ...(cancelled
                ? await planCancelledEmail(recipient.locale, {
                    planName: planDisplayName(recipient.plan),
                    amountCents,
                    currency: invoice.currency,
                  })
                : await paymentFailedEmail(recipient.locale, {
                    planName: planDisplayName(recipient.plan),
                    amountCents,
                    currency: invoice.currency,
                    nextAttempt: invoice.next_payment_attempt
                      ? formatBillingDate(
                          invoice.next_payment_attempt,
                          recipient.locale,
                        )
                      : null,
                    secondFailureCancels: !!exemption && !exempt,
                  })),
            });
          }
        } catch (emailErr) {
          console.error("[Stripe] payment failed email failed:", emailErr);
        }

        // One row per failed attempt, which is what the dunning list counts.
        // `renewal` is false when the account was not put past_due: a one-off
        // invoice, an abandoned checkout, a subscription already over.
        await recordBillingEvent({
          stripeEventId: event.id,
          occurredAt: new Date(event.created * 1000),
          kind: "payment_failed",
          userId: dunnedUserId,
          stripeCustomerId: customerId,
          stripeSubscriptionId: failedSubscriptionId,
          stripeInvoiceId: invoice.id,
          amountCents: invoice.amount_due ?? null,
          currency: invoice.currency,
          attemptCount: invoice.attempt_count ?? null,
          nextAttemptAt: invoice.next_payment_attempt
            ? new Date(invoice.next_payment_attempt * 1000)
            : null,
          detail: {
            renewal: !!dunnedUserId,
            billingReason: invoice.billing_reason ?? null,
          },
        });
        if (dunnedUserId) {
          await upsertTodaySnapshot();
          emitAuditEvent({
            event: "billing.payment_failed",
            ...stripeAudit(event, dunnedUserId),
            metadata: {
              plan: recipient?.plan,
              amountCents: invoice.amount_due ?? undefined,
              currency: invoice.currency,
              pastDue: true,
              stripeEventId: event.id,
            },
          });
        }
        break;
      }

      case "payment_intent.succeeded": {
        // Backup path for a one-time AI credit purchase
        // (app/actions/stripe.ts's createAiCreditPaymentIntent) -- the
        // fast/primary path is confirmAiCreditPurchase, called the instant
        // the client confirms payment on app/ai-credits/page.tsx (the old
        // /checkout/credits URL is now a 308 redirect stub).
        // This covers the closed-tab / lost-connection case, same
        // redundancy reasoning customer.subscription.created gives the
        // subscription flow.
        const paymentIntent = event.data.object as Stripe.PaymentIntent;
        const tierId = paymentIntent.metadata?.aiCreditTierId;

        const purchase = creditPurchaseFromMetadata(paymentIntent.metadata);
        if (purchase) {
          const chargeState = await creditChargeState(stripe, paymentIntent);
          if (chargeState === "refunded") {
            // Recorded as reversed, so the checkout confirmation cannot
            // credit it either.
            await recordReversedCreditPurchase(paymentIntent.id, purchase);
            console.log(
              `[Stripe] payment_intent ${paymentIntent.id} was refunded before it was credited; not crediting (event ${event.id})`,
            );
            break;
          }
          if (chargeState === "disputed") {
            // charge.dispute.created records the purchase as reversed, and a
            // won dispute grants it from there.
            console.error(
              `[Stripe] payment_intent ${paymentIntent.id} is under dispute; not crediting until the dispute is won (event ${event.id})`,
            );
            break;
          }
          await recordBillingEvent({
            stripeEventId: event.id,
            occurredAt: new Date(event.created * 1000),
            kind: "credit_purchase",
            userId: purchase.userId,
            stripeCustomerId:
              typeof paymentIntent.customer === "string"
                ? paymentIntent.customer
                : (paymentIntent.customer?.id ?? null),
            stripePaymentIntentId: paymentIntent.id,
            amountCents: paymentIntent.amount_received,
            currency: paymentIntent.currency,
            detail: { credit: purchase.kind },
          });
        } else if (paymentIntent.metadata?.purpose === DONATION_PURPOSE) {
          // Recorded as one-off money received, not as unmatched_payment: that
          // kind raises an alert about an account missing its plan, and a
          // donation has no account to miss.
          await recordBillingEvent({
            stripeEventId: event.id,
            occurredAt: new Date(event.created * 1000),
            kind: "credit_purchase",
            stripePaymentIntentId: paymentIntent.id,
            amountCents: paymentIntent.amount_received,
            currency: paymentIntent.currency,
            reason: DONATION_PURPOSE,
          });
        }

        // Every PaymentIntent Stripe has ever created fires this event,
        // including a subscription's own invoice PaymentIntent (see
        // createSubscription above). One that carries none of the three
        // credit keys is the normal, silent no-op, not an error.
        //
        // This used to be `if (!tierId) break;`, and the break left the
        // GitHub and Browserbase branches below it unreachable. Each
        // create*PaymentIntent stamps exactly one key, never two, so a
        // GitHub or Browserbase purchase always has no aiCreditTierId and
        // always exited here. That is the backup path for a purchase whose
        // tab closed before the client could confirm, so the money was taken
        // and nothing was granted, with no row written, no receipt sent and
        // nothing logged. The comment below the GitHub branch already said
        // the branches were meant to be independent.
        const tier = tierId ? getAiCreditTier(tierId) : null;
        const purchaserId = paymentIntent.metadata?.userId
          ? parseInt(paymentIntent.metadata.userId, 10)
          : null;

        if (
          tierId &&
          tier &&
          purchaserId &&
          creditAmountMatches(
            paymentIntent,
            tier.priceInCents,
            event.id,
            "AI credit",
          )
        ) {
          const result = await creditAiCreditPurchase(
            paymentIntent.id,
            purchaserId,
            tier.tokens,
          );
          if (result.credited) {
            console.log(
              `[Stripe] Credited ${tier.tokens.toLocaleString()} AI tokens to user ID ${purchaserId} (tier ${tier.id}, payment_intent.succeeded)`,
            );
            await emailCreditReceipt(purchaserId, (locale) =>
              creditPurchaseReceiptEmail(locale, {
                credit: "ai",
                quantity: tier.tokens,
                amountCents: tier.priceInCents,
                currency: paymentIntent.currency,
                date: formatBillingDate(paymentIntent.created, locale),
                invoiceUrl: null,
              }),
            );
          }
        } else if (tierId) {
          // Stamped with an aiCreditTierId but we can't resolve the tier or
          // the purchaser -- should never happen for a PaymentIntent this
          // app created (both are always stamped into metadata by
          // createAiCreditPaymentIntent), but don't silently drop a real
          // payment without a trace. Gated on tierId so a GitHub or
          // Browserbase intent, which legitimately has none, does not log an
          // error on its way to the branch that handles it.
          console.error(
            `[Stripe] payment_intent.succeeded has aiCreditTierId but missing/invalid userId or an unknown tier (event ${event.id})`,
          );
        }

        // Backup path for a one-time GitHub review credit purchase
        // (app/actions/stripe.ts's createGithubCreditPaymentIntent) --
        // mirrors the AI credit branch above exactly, for a completely
        // separate metadata key and catalog. A PaymentIntent only ever
        // carries one of aiCreditTierId/githubCreditTierId, never both, so
        // this doesn't need to be exclusive with the block above.
        const githubTierId = paymentIntent.metadata?.githubCreditTierId;
        if (githubTierId) {
          const githubTier = getGithubCreditTier(githubTierId);
          const githubPurchaserId = paymentIntent.metadata?.userId
            ? parseInt(paymentIntent.metadata.userId, 10)
            : null;

          if (
            githubTier &&
            githubPurchaserId &&
            creditAmountMatches(
              paymentIntent,
              githubTier.priceInCents,
              event.id,
              "GitHub credit",
            )
          ) {
            const result = await creditGithubCreditPurchase(
              paymentIntent.id,
              githubPurchaserId,
              githubTier.tokens,
            );
            if (result.credited) {
              console.log(
                `[Stripe] Credited ${githubTier.tokens.toLocaleString()} GitHub review tokens to user ID ${githubPurchaserId} (tier ${githubTier.id}, payment_intent.succeeded)`,
              );
              await emailCreditReceipt(githubPurchaserId, (locale) =>
                creditPurchaseReceiptEmail(locale, {
                  credit: "github",
                  quantity: githubTier.tokens,
                  amountCents: githubTier.priceInCents,
                  currency: paymentIntent.currency,
                  date: formatBillingDate(paymentIntent.created, locale),
                  invoiceUrl: null,
                }),
              );
            }
          } else {
            console.error(
              `[Stripe] payment_intent.succeeded has githubCreditTierId but missing/invalid userId or an unknown tier (event ${event.id})`,
            );
          }
        }

        // Backup path for a one-time Browserbase minute credit purchase
        // (app/actions/stripe.ts's createBrowserbaseCreditPaymentIntent) --
        // mirrors the AI/GitHub credit branches above exactly. A
        // PaymentIntent only ever carries one of aiCreditTierId/
        // githubCreditTierId/browserbaseCreditTierId, never more than one,
        // so this doesn't need to be exclusive with the blocks above.
        const browserbaseTierId =
          paymentIntent.metadata?.browserbaseCreditTierId;
        if (browserbaseTierId) {
          const browserbaseTier = getBrowserbaseCreditTier(browserbaseTierId);
          const browserbasePurchaserId = paymentIntent.metadata?.userId
            ? parseInt(paymentIntent.metadata.userId, 10)
            : null;

          if (
            browserbaseTier &&
            browserbasePurchaserId &&
            creditAmountMatches(
              paymentIntent,
              browserbaseTier.priceInCents,
              event.id,
              "Browserbase credit",
            )
          ) {
            const result = await creditBrowserbaseCreditPurchase(
              paymentIntent.id,
              browserbasePurchaserId,
              browserbaseTier.minutes * 60,
            );
            if (result.credited) {
              console.log(
                `[Stripe] Credited ${browserbaseTier.minutes} Browserbase minutes to user ID ${browserbasePurchaserId} (tier ${browserbaseTier.id}, payment_intent.succeeded)`,
              );
              await emailCreditReceipt(browserbasePurchaserId, (locale) =>
                creditPurchaseReceiptEmail(locale, {
                  credit: "browserbase",
                  quantity: browserbaseTier.minutes,
                  amountCents: browserbaseTier.priceInCents,
                  currency: paymentIntent.currency,
                  date: formatBillingDate(paymentIntent.created, locale),
                  invoiceUrl: null,
                }),
              );
            }
          } else {
            console.error(
              `[Stripe] payment_intent.succeeded has browserbaseCreditTierId but missing/invalid userId or an unknown tier (event ${event.id})`,
            );
          }
        }
        break;
      }

      case "charge.refunded": {
        // Claw back a one-time credit purchase whose charge was fully refunded.
        // Partial refunds are logged, not proportionally reversed (rare, and
        // splitting across three token/second ledgers is error-prone). A refund
        // of a subscription invoice matches no credit purchase and is a no-op
        // here -- the subscription lifecycle owns plan/badge.
        const charge = event.data.object as Stripe.Charge;
        const refundPi = stripeId(charge.payment_intent);
        // Every refund is money out, partial or not. amount_refunded is the
        // charge's running total, so this refund is what it grew by.
        const previouslyRefunded =
          (
            event.data.previous_attributes as
              { amount_refunded?: number } | undefined
          )?.amount_refunded ?? 0;
        const recordRefund = (userId: number | null) =>
          recordBillingEvent({
            stripeEventId: event.id,
            occurredAt: new Date(event.created * 1000),
            kind: "refund",
            userId,
            stripeCustomerId: stripeId(charge.customer),
            stripePaymentIntentId: refundPi,
            stripeChargeId: charge.id,
            amountCents: -((charge.amount_refunded ?? 0) - previouslyRefunded),
            currency: charge.currency,
          });
        if (!charge.refunded) {
          console.log(
            `[Stripe] Partial refund on charge ${charge.id}; not auto-reversing credits (event ${event.id})`,
          );
          await recordRefund(null);
          break;
        }
        if (!refundPi) {
          await recordRefund(null);
          break;
        }
        const [aiR, ghR, bbR] = await Promise.all([
          reverseAiCreditPurchase(refundPi),
          reverseGithubCreditPurchase(refundPi),
          reverseBrowserbaseCreditPurchase(refundPi),
        ]);
        if (aiR.reversed)
          console.log(
            `[Stripe] Refund clawed back ${aiR.tokens} AI tokens from user ${aiR.userId} (payment_intent ${refundPi}, event ${event.id})`,
          );
        if (ghR.reversed)
          console.log(
            `[Stripe] Refund clawed back ${ghR.tokens} GitHub review tokens from user ${ghR.userId} (event ${event.id})`,
          );
        if (bbR.reversed)
          console.log(
            `[Stripe] Refund clawed back ${bbR.seconds}s of Browserbase credit from user ${bbR.userId} (event ${event.id})`,
          );
        if (!aiR.reversed && !ghR.reversed && !bbR.reversed) {
          // Nothing to reverse: either not a credit purchase at all (a
          // subscription refund), or one whose credit has not landed yet. The
          // second is recorded as already reversed so the credit is refused
          // when it does arrive.
          const purchase = await creditPurchaseForPaymentIntent(
            stripe,
            refundPi,
          );
          if (
            purchase &&
            (await recordReversedCreditPurchase(refundPi, purchase))
          ) {
            console.log(
              `[Stripe] Refund on ${refundPi} arrived before its credit; recorded so the credit is refused (event ${event.id})`,
            );
          } else {
            console.log(
              `[Stripe] charge.refunded for ${refundPi} matched no credit purchase (likely a subscription refund) (event ${event.id})`,
            );
          }
        }
        await emailCreditReversals(
          [
            {
              ...aiR,
              quantity: aiR.tokens ?? 0,
              credit: "ai",
            },
            {
              ...ghR,
              quantity: ghR.tokens ?? 0,
              credit: "github",
            },
            {
              ...bbR,
              quantity: Math.round((bbR.seconds ?? 0) / 60),
              credit: "browserbase",
            },
          ],
          charge.amount_refunded ?? charge.amount ?? 0,
          charge.currency,
          false,
        );
        const refundedUserId = aiR.userId ?? ghR.userId ?? bbR.userId ?? null;
        await recordRefund(refundedUserId);
        // A subscription refund matches no credit purchase and so no account
        // here; the ledger row above still records the money.
        if (refundedUserId) {
          emitAuditEvent({
            event: "billing.refunded",
            ...stripeAudit(event, refundedUserId),
            metadata: {
              amountCents: (charge.amount_refunded ?? 0) - previouslyRefunded,
              currency: charge.currency,
              partial: false,
              credits: {
                ai: aiR.reversed ? (aiR.tokens ?? 0) : 0,
                github: ghR.reversed ? (ghR.tokens ?? 0) : 0,
                browserbase: bbR.reversed ? (bbR.seconds ?? 0) : 0,
              },
              stripeEventId: event.id,
            },
          });
        }
        break;
      }

      case "charge.dispute.created": {
        // A chargeback: the customer is pulling the money back. One-time
        // credits are reversed now (the refunded_at guard makes this
        // idempotent with any later charge.refunded); how much actually came
        // off is written onto the dispute, because spent credit cannot be
        // taken back and a won dispute must restore only what was taken.
        // Plan/badge are left to the subscription lifecycle and admin review,
        // since a dispute can be won. Logged at error level so a human sees it.
        const dispute = event.data.object as Stripe.Dispute;
        const disputePi =
          typeof dispute.payment_intent === "string"
            ? dispute.payment_intent
            : (dispute.payment_intent?.id ?? null);
        console.error(
          `[Stripe] Dispute opened (reason: ${dispute.reason}, amount ${dispute.amount} ${dispute.currency}) on payment_intent ${disputePi} (event ${event.id})`,
        );
        let disputedUserId: number | null = null;
        if (disputePi) {
          const purchase = await creditPurchaseForPaymentIntent(
            stripe,
            disputePi,
          );
          disputedUserId = purchase?.userId ?? null;
          const reversals = await reverseCreditsForDispute(
            disputePi,
            purchase,
            async (taken) => {
              try {
                await stripe.disputes.update(dispute.id, {
                  metadata: restorableToMetadata(taken),
                  // An update submits the dispute's evidence to the bank
                  // unless told not to, and a submission is final: this
                  // would answer every chargeback with an empty file.
                  submit: false,
                });
              } catch (err) {
                // Rolling back suits an outage, which the redelivery gets
                // past. A refusal comes back on every redelivery, and rolling
                // back on it would leave the credit unreversed for good, so
                // the reversal stands and a person gets the amounts a win
                // would have to give back.
                if (!isRefusedStripeRequest(err)) throw err;
                const context = {
                  eventId: event.id,
                  disputeId: dispute.id,
                  paymentIntentId: disputePi,
                  restorable:
                    taken.map((r) => `${r.kind}:${r.restorable}`).join(",") ||
                    "none",
                };
                logError(
                  "stripe",
                  "could not record on the dispute how much credit it reversed",
                  err,
                  context,
                );
                void sendAdminAlert({
                  event: "stripe_dispute_reversal_unrecorded",
                  severity: "warning",
                  message: `Stripe refused the write that records on dispute ${dispute.id} how much credit it reversed (${context.restorable}). If the dispute is won, restore exactly that much by hand; "none" means there is nothing to restore.`,
                  context,
                });
              }
            },
          );
          for (const r of reversals) {
            console.log(
              r.neverCredited
                ? `[Stripe] Dispute on ${disputePi} arrived before its ${r.kind} credit; recorded so the credit is refused (event ${event.id})`
                : `[Stripe] Dispute clawed back ${r.restorable} of ${r.amount} ${r.kind} credit from user ${r.userId} (event ${event.id})`,
            );
          }
          await emailCreditReversals(
            reversals
              .filter((r) => !r.neverCredited)
              .map((r) => ({
                reversed: true,
                userId: r.userId,
                quantity: creditQuantity(r.kind, r.amount),
                credit: r.kind,
              })),
            dispute.amount,
            dispute.currency,
            true,
          );
        }

        // A dispute has a response deadline, and a log line nobody reads
        // does not meet it. The amount is what is in dispute, not money out:
        // a refund row is what moves cash.
        const dueBySeconds = dispute.evidence_details?.due_by ?? null;
        const dueBy = dueBySeconds
          ? new Date(dueBySeconds * 1000).toISOString()
          : null;
        await recordBillingEvent({
          stripeEventId: event.id,
          occurredAt: new Date(event.created * 1000),
          kind: "dispute_opened",
          userId: disputedUserId,
          stripePaymentIntentId: disputePi,
          stripeChargeId: stripeId(dispute.charge),
          amountCents: dispute.amount,
          currency: dispute.currency,
          detail: { reason: dispute.reason, dueBy },
        });
        void sendAdminAlert({
          event: "stripe_dispute_opened",
          severity: "warning",
          message: `A customer disputed a payment of ${dispute.amount} ${dispute.currency.toUpperCase()} (reason: ${dispute.reason}). Respond in the Stripe dashboard${dueBySeconds ? ` by ${formatBillingDate(dueBySeconds)}` : ""}, or the dispute is lost by default.`,
          context: {
            eventId: event.id,
            disputeId: dispute.id,
            paymentIntentId: disputePi ?? undefined,
          },
        });
        if (disputedUserId) {
          emitAuditEvent({
            event: "billing.dispute_opened",
            ...stripeAudit(event, disputedUserId),
            metadata: {
              reason: dispute.reason,
              amountCents: dispute.amount,
              currency: dispute.currency,
              stripeEventId: event.id,
            },
          });
        }
        break;
      }

      case "charge.dispute.closed": {
        // "won" is a chargeback decided in our favour; "warning_closed" is an
        // inquiry that never became one. Either way the money stayed, so the
        // credit the dispute reversed is given back: exactly what it took,
        // as recorded on the dispute when it opened.
        const dispute = event.data.object as Stripe.Dispute;
        // First, because every outcome below ends the case early. Keyed by
        // the event id, so a redelivery after a failed restore adds nothing.
        await recordBillingEvent({
          stripeEventId: event.id,
          occurredAt: new Date(event.created * 1000),
          kind: "dispute_closed",
          stripePaymentIntentId: stripeId(dispute.payment_intent),
          stripeChargeId: stripeId(dispute.charge),
          amountCents: dispute.amount,
          currency: dispute.currency,
          detail: { status: dispute.status, reason: dispute.reason },
        });
        if (dispute.status !== "won" && dispute.status !== "warning_closed") {
          console.log(
            `[Stripe] Dispute ${dispute.id} closed as ${dispute.status}; credits stay reversed (event ${event.id})`,
          );
          break;
        }
        const closedPi =
          typeof dispute.payment_intent === "string"
            ? dispute.payment_intent
            : (dispute.payment_intent?.id ?? null);
        if (!closedPi) break;

        const restorable = restorableFromMetadata(dispute.metadata);
        if (!restorable) {
          // Opened before the amount was recorded, or Stripe refused the
          // record when it opened. Guessing would mean restoring the whole
          // purchase, credit the customer may already have spent, so a
          // person decides.
          const kinds = await reversedCreditKinds(closedPi);
          if (kinds.length > 0) {
            const context = {
              eventId: event.id,
              disputeId: dispute.id,
              paymentIntentId: closedPi,
              ledgers: kinds.join(","),
            };
            logError(
              "stripe",
              "a won dispute has reversed credits and no record of how much to restore",
              undefined,
              context,
            );
            void sendAdminAlert({
              event: "stripe_dispute_won_unrestored",
              severity: "warning",
              message: `Dispute ${dispute.id} was won, and the credits it reversed (${kinds.join(", ")}) were not restored because the dispute carries no record of how much was taken. Restore them by hand from the user's credit balances.`,
              context,
            });
          }
          break;
        }

        const restored = await restoreCreditsAfterDispute(closedPi, restorable);
        for (const r of restored) {
          console.log(
            `[Stripe] Dispute ${dispute.id} ${dispute.status}: restored ${r.amount} ${r.kind} credit to user ${r.userId} (event ${event.id})`,
          );
        }
        break;
      }
    }

    // Referral moves follow the event's own handling (lib/referrals). A failed
    // conversion is logged and not retried: it leaves the row in signed_up for
    // the referee's next invoice, and failing the delivery would repeat the
    // receipt above. A reversal moves money back, so its failure fails the
    // delivery and Stripe redelivers it.
    if (event.type === "invoice.payment_succeeded") {
      const invoice = event.data.object as Stripe.Invoice;
      try {
        await convertReferralForInvoice(stripe, event, invoice);
      } catch (err) {
        logError("referrals", "could not convert a referral", err, {
          eventId: event.id,
          invoiceId: invoice.id,
        });
      }
    } else if (event.type === "charge.refunded") {
      const charge = event.data.object as Stripe.Charge;
      await reverseReferralForCharge(stripe, event, {
        chargeId: charge.id,
        // Gone from the current Charge type; an account pinned to an older
        // API version still sends it.
        invoiceId: legacyChargeInvoiceId(charge),
        reason: "refunded",
      });
    } else if (event.type === "charge.dispute.created") {
      const dispute = event.data.object as Stripe.Dispute;
      await reverseReferralForCharge(stripe, event, {
        chargeId: stripeId(dispute.charge),
        invoiceId: null,
        reason: "disputed",
      });
    }

    return NextResponse.json({ received: true });
  } catch (err) {
    console.error("Webhook handler error:", err);
    emitAuditEvent({
      event: "billing.webhook_failed",
      actorLabel: "stripe",
      targetRef: event.id,
      metadata: { eventType: event.type, stripeEventId: event.id },
    });
    // The idempotency row was committed BEFORE this handler ran, so without
    // this the failed event is marked processed forever: we return 500, Stripe
    // retries the same event.id, and the retry is dropped as a replay -- the
    // event is applied zero times (a dropped subscription.deleted leaves a
    // cancelled user on their paid plan; a dropped renewal never refreshes).
    // Delete our marker so the retry re-processes. Safe because every handler
    // write here is idempotent (plan UPDATE, credit ON CONFLICT tables).
    try {
      await releaseStripeEvent(event.id);
    } catch (delErr) {
      console.error(
        "[Stripe] failed to roll back idempotency marker after handler error:",
        delErr,
      );
    }
    return NextResponse.json(
      { error: "Webhook handler failed" },
      { status: 500 },
    );
  }
});
