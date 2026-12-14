/**
 * The referee's first payment (RF4, RF8). Called from invoice.payment_succeeded
 * after the webhook's own handling: a signed_up row whose referee started the
 * paying subscription inside REFERRAL_DISCOUNT_WINDOW_DAYS moves to converted, then through the
 * conversion rules to pending_payout (or rejected with its reason).
 *
 * Every Stripe read happens before the transaction, so a Stripe error leaves
 * the row untouched in signed_up and the referee's next subscription invoice
 * inside the window converts it instead. transition() locks the row and only
 * moves it from signed_up, so two deliveries of one payment convert it once.
 */
import type Stripe from "stripe";
import type { PoolClient } from "pg";
import pool from "@/lib/database/db";
import { emitAuditEvent } from "@/lib/audit/record";
import { isStaffRole } from "@/lib/auth/permissions-client";
import { getPlanById } from "@/lib/billing/catalog";
import { invoiceSubscriptionId } from "@/lib/billing/invoice-subscription";
import { invoicePaymentIntentId } from "@/lib/billing/invoice-payment-intent";
import { resolvePlanFromStripeSubscription } from "@/lib/billing/stripe-catalog";
import { isMissingStripeResource } from "@/lib/billing/stripe-errors";
import {
  referralHash,
  setHold,
  transition,
  type ReferralMove,
} from "@/lib/referrals/ledger";
import type { ReferralReason } from "@/lib/referrals/states";
import {
  referralLedgerRuns,
  readReferralSettings,
} from "@/lib/referrals/program";

const DAY_MS = 24 * 60 * 60 * 1000;
const FIRST_CHARGE_GRACE_MS = 7 * DAY_MS;
const STRIPE = { kind: "stripe" } as const;

/** RF4: a share of the plan's monthly price, never more than was paid. */
export function referralRewardCents(
  monthlyPriceCents: number,
  rewardPercent: number,
  firstPaidCents: number,
): number {
  return Math.max(
    0,
    Math.min(
      Math.round((monthlyPriceCents * rewardPercent) / 100),
      firstPaidCents,
    ),
  );
}

/**
 * What the referee paid before tax. Credit from their own customer balance is
 * not money paid, so the amount charged caps it as well.
 */
export function firstPaidCents(invoice: Stripe.Invoice): number {
  const beforeTax = invoice.total_excluding_tax ?? invoice.amount_paid;
  return Math.max(0, Math.min(beforeTax, invoice.amount_paid));
}

/**
 * A move that follows one this transaction already made. Anything but "moved"
 * means the row changed under a lock that should have prevented it, so the
 * whole conversion rolls back rather than leave it half done.
 */
export async function mustMove(
  client: PoolClient,
  referralId: number,
  move: ReferralMove,
): Promise<void> {
  const result = await transition(client, referralId, move);
  if (result !== "moved") {
    throw new Error(
      `referral ${referralId}: ${move.from} to ${move.to} was ${result}`,
    );
  }
}

interface PaidCharge {
  chargeId: string | null;
  fingerprint: string | null;
  /** Already refunded or disputed: the refund webhook found no converted row to reverse. */
  undone: "refunded" | "disputed" | null;
}

async function paidCharge(
  stripe: Stripe,
  invoice: Stripe.Invoice,
): Promise<PaidCharge> {
  const pi = invoicePaymentIntentId(invoice);
  if (!pi) return { chargeId: null, fingerprint: null, undone: null };
  const intent = await stripe.paymentIntents.retrieve(pi, {
    expand: ["latest_charge"],
  });
  const charge = intent.latest_charge;
  if (!charge || typeof charge === "string") {
    return { chargeId: charge ?? null, fingerprint: null, undone: null };
  }
  return {
    chargeId: charge.id,
    fingerprint: charge.payment_method_details?.card?.fingerprint ?? null,
    undone: charge.disputed
      ? "disputed"
      : (charge.amount_refunded ?? 0) > 0
        ? "refunded"
        : null,
  };
}

/** The card fingerprints saved on the referrer's customer, if they have one. */
async function referrerCardFingerprints(
  stripe: Stripe,
  customerId: string | null,
): Promise<Set<string>> {
  const out = new Set<string>();
  if (!customerId) return out;
  try {
    for await (const method of stripe.customers.listPaymentMethods(customerId, {
      type: "card",
      limit: 100,
    })) {
      if (method.card?.fingerprint) out.add(method.card.fingerprint);
    }
  } catch (err) {
    if (!isMissingStripeResource(err)) throw err;
  }
  return out;
}

interface Candidate {
  id: number;
  referrer_user_id: number | null;
  referee_user_id: number;
  referee_role: string | null;
  referrer_customer_id: string | null;
  created_at: Date;
}

async function sharesTeam(
  client: PoolClient,
  a: number,
  b: number,
): Promise<boolean> {
  const { rows } = await client.query(
    `SELECT 1 FROM team_members x
       JOIN team_members y ON y.team_id = x.team_id
      WHERE x.user_id = $1 AND y.user_id = $2
      LIMIT 1`,
    [a, b],
  );
  return rows.length > 0;
}

async function sharesVerifiedDomain(
  client: PoolClient,
  a: number,
  b: number,
): Promise<boolean> {
  const { rows } = await client.query(
    `SELECT 1 FROM domains x
       JOIN domains y ON lower(y.domain) = lower(x.domain)
      WHERE x.user_id = $1 AND y.user_id = $2
        AND x.status = 'verified' AND y.status = 'verified'
      LIMIT 1`,
    [a, b],
  );
  return rows.length > 0;
}

/**
 * Convert the paying referee's referral. Does nothing while billing is off
 * (REFERRALS_ENABLED does not stop a referral already recorded), for an invoice that charged nothing, or for one that is not a
 * subscription's (a credit purchase is a PaymentIntent and never reaches here).
 */
export async function convertReferralForInvoice(
  stripe: Stripe,
  event: Stripe.Event,
  invoice: Stripe.Invoice,
): Promise<void> {
  const customerId =
    typeof invoice.customer === "string"
      ? invoice.customer
      : (invoice.customer?.id ?? null);
  const subscriptionId = invoiceSubscriptionId(invoice);
  if (!customerId || !subscriptionId || invoice.amount_paid <= 0) return;
  if (!(await referralLedgerRuns())) return;

  const { rows } = await pool.query<Candidate>(
    `SELECT r.id::int AS id, r.referrer_user_id, r.referee_user_id,
            referee.role AS referee_role,
            referrer.stripe_customer_id AS referrer_customer_id,
            r.created_at
       FROM referrals r
       JOIN users referee ON referee.id = r.referee_user_id
       LEFT JOIN users referrer ON referrer.id = r.referrer_user_id
      WHERE referee.stripe_customer_id = $1 AND r.state = 'signed_up'`,
    [customerId],
  );
  const row = rows[0];
  if (!row) return;

  const settings = await readReferralSettings();
  const paidAtSeconds = invoice.status_transitions?.paid_at ?? event.created;
  const paidAt = new Date(paidAtSeconds * 1000);
  const windowEnds =
    new Date(row.created_at).getTime() + settings.discountWindowDays * DAY_MS;

  // The window is measured when the subscription started, not when it first
  // charged (TR8): a trial begun on day 85 that charges on day 92 still counts,
  // the same way checkout judged its discount when it created the subscription.
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  const startedAt = subscription.start_date
    ? subscription.start_date * 1000
    : paidAt.getTime();
  // The first charge may land past the window only by a week after the trial
  // ended, or after the start when there was none (checkout creates the
  // subscription before the card is confirmed, and an unpaid one expires in
  // 23 hours); a subscription that started in time but went unpaid for months
  // does not earn the reward.
  const chargeDeadline = Math.max(
    windowEnds,
    (subscription.trial_end ?? subscription.start_date ?? 0) * 1000 +
      FIRST_CHARGE_GRACE_MS,
  );

  if (startedAt > windowEnds || paidAt.getTime() > chargeDeadline) {
    const result = await inTransaction((client) =>
      transition(client, row.id, {
        from: "signed_up",
        to: "rejected",
        actor: STRIPE,
        stripeEventId: event.id,
        reason: "window_passed",
      }),
    );
    if (result === "moved") auditRejected(row, "window_passed", event.id);
    return;
  }

  const plan = await resolvePlanFromStripeSubscription(stripe, subscription);
  // An unrecognised price is our catalog's fault, not the referrer's: leave the
  // row in signed_up rather than reject it as nothing_paid for good.
  if (!plan) {
    throw new Error(`subscription ${subscriptionId} has no known plan`);
  }
  const interval =
    subscription.items?.data?.[0]?.price?.recurring?.interval ?? null;
  const charge = await paidCharge(stripe, invoice);
  const referrerCards = await referrerCardFingerprints(
    stripe,
    row.referrer_customer_id,
  );
  const paid = firstPaidCents(invoice);
  const discount = (invoice.total_discount_amounts ?? []).reduce(
    (sum, d) => sum + d.amount,
    0,
  );
  // Before any write: without a server key this throws rather than store an
  // unkeyed digest, and the row stays in signed_up.
  const cardHash = charge.fingerprint ? referralHash(charge.fingerprint) : null;
  const reward = referralRewardCents(
    getPlanById(plan)?.priceInCents ?? 0,
    settings.rewardPercent,
    paid,
  );

  const outcome = await inTransaction(async (client) => {
    const converted = await transition(client, row.id, {
      from: "signed_up",
      to: "converted",
      actor: STRIPE,
      stripeEventId: event.id,
      amountCents: paid,
    });
    if (converted !== "moved") return null;
    await client.query(
      `UPDATE referrals
          SET plan = $2, billing_interval = $3, discount_cents = $4,
              first_invoice_id = $5, first_charge_id = $6,
              first_paid_cents = $7, converted_at = $8, card_fp_hash = $9,
              updated_at = now()
        WHERE id = $1`,
      [
        row.id,
        plan,
        interval,
        discount,
        invoice.id,
        charge.chargeId,
        paid,
        paidAt,
        cardHash,
      ],
    );

    const referrer = row.referrer_user_id;
    let reason: ReferralReason | null = null;
    if (charge.undone) {
      reason = charge.undone;
    } else if (charge.fingerprint && referrerCards.has(charge.fingerprint)) {
      reason = "same_card";
    } else if (
      referrer !== null &&
      (await sharesTeam(client, referrer, row.referee_user_id))
    ) {
      reason = "shared_team";
    } else if (
      isStaffRole(row.referee_role) ||
      row.referee_role === "super_admin"
    ) {
      reason = "staff_referee";
    } else if (reward <= 0) {
      reason = "nothing_paid";
    }

    // Later moves carry no Stripe event id: the ledger keeps one event per
    // Stripe event and referral, and the conversion above already holds it.
    if (reason) {
      await mustMove(client, row.id, {
        from: "converted",
        to: "rejected",
        actor: STRIPE,
        reason,
      });
      return { reason, onHold: false };
    }

    const onHold =
      referrer !== null &&
      (await sharesVerifiedDomain(client, referrer, row.referee_user_id));
    if (onHold) {
      await setHold(client, row.id, true, "shared_domain", STRIPE);
    }
    await client.query(
      `UPDATE referrals
          SET reward_cents = $2,
              payout_due_at = $3::timestamptz + make_interval(days => $4::int),
              updated_at = now()
        WHERE id = $1`,
      [row.id, reward, paidAt, settings.holdDays],
    );
    await mustMove(client, row.id, {
      from: "converted",
      to: "pending_payout",
      actor: STRIPE,
      amountCents: reward,
    });
    return { reason: null, onHold };
  });
  if (!outcome) return;

  emitAuditEvent({
    event: "referral.converted",
    actorLabel: "stripe",
    targetUserId: row.referrer_user_id,
    metadata: {
      referralId: row.id,
      plan,
      interval: interval ?? "unknown",
      rewardCents: outcome.reason ? 0 : reward,
      onHold: outcome.onHold,
      stripeEventId: event.id,
    },
  });
  if (outcome.reason) auditRejected(row, outcome.reason, event.id);
}

function auditRejected(
  row: Candidate,
  reason: ReferralReason,
  stripeEventId: string,
) {
  emitAuditEvent({
    event: "referral.rejected",
    actor: "integration",
    actorLabel: "stripe",
    targetUserId: row.referrer_user_id,
    metadata: { referralId: row.id, reason, stripeEventId },
  });
}

/** BEGIN, the work, COMMIT; ROLLBACK and rethrow on any error. */
export async function inTransaction<T>(
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
