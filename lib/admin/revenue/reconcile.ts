import "server-only";
import type Stripe from "stripe";
import pool from "@/lib/database/db";
import { computeMrr, type MrrRow } from "@/lib/billing/mrr";
import { resolvePlanFromStripeSubscription } from "@/lib/billing/stripe-catalog";
import type { StripeMode } from "@/lib/billing/stripe-mode";
import {
  monthlyNormalizedCents,
  recurringAmountCents,
} from "@/lib/billing/subscription-amount";
import { isLiveSubscriptionStatus } from "@/lib/billing/subscription-status";
import type {
  ReconcileDrift,
  ReconcileResult,
} from "@/lib/admin/revenue/types";

/**
 * "Compare with Stripe": the safety net under the local read model. Lists
 * Stripe's subscriptions and reports where the users table disagrees. Read
 * only: nothing here writes, so it can never make the drift worse.
 */

export const RECONCILE_PAGE_SIZE = 100;
export const RECONCILE_MAX_PAGES = 5;
export const RECONCILE_TIMEOUT_MS = 10_000;
export const RECONCILE_MAX_ROWS = 50;

/** What the comparison needs from one Stripe subscription. */
export interface StripeSubscriptionFact {
  id: string;
  customerId: string;
  status: string;
  cancelAtPeriodEnd: boolean;
  /** Monthly-normalised, null for a tiered or metered price. */
  monthlyCents: number | null;
  /** The catalog plan the price names, null when nothing names one. */
  plan: string | null;
}

export interface LocalSubscriptionFact extends MrrRow {
  userId: number;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
}

/** Stripe's MRR counts these, and so does ours (canceling is active in Stripe). */
const STRIPE_LIVE = new Set(["active", "past_due"]);

export function toStripeFact(
  subscription: Pick<
    Stripe.Subscription,
    "id" | "customer" | "status" | "cancel_at_period_end" | "items"
  >,
  plan: string | null,
): StripeSubscriptionFact {
  const recurring = subscription.items.data[0]?.price?.recurring;
  const amount = recurringAmountCents(subscription);
  return {
    id: subscription.id,
    customerId:
      typeof subscription.customer === "string"
        ? subscription.customer
        : subscription.customer.id,
    status: subscription.status,
    cancelAtPeriodEnd: !!subscription.cancel_at_period_end,
    monthlyCents:
      amount == null
        ? null
        : monthlyNormalizedCents(
            amount,
            recurring?.interval,
            recurring?.interval_count ?? 1,
          ),
    plan: plan || null,
  };
}

/** One local row's MRR contribution, by the same rule as the read model. */
const localMonthlyCents = (row: MrrRow) => computeMrr([row]).mrrCents;

export function compareWithStripe(
  stripeSubs: readonly StripeSubscriptionFact[],
  local: readonly LocalSubscriptionFact[],
  meta: { checkedAt: Date; stripeMode: StripeMode; truncated: boolean },
): ReconcileResult {
  const byId = new Map(stripeSubs.map((s) => [s.id, s]));
  const liveByCustomer = new Map(
    stripeSubs
      .filter((s) => STRIPE_LIVE.has(s.status))
      .map((s) => [s.customerId, s]),
  );
  const matched = new Set<string>();
  const drift: ReconcileDrift[] = [];
  const row = (
    kind: ReconcileDrift["kind"],
    s: StripeSubscriptionFact | null,
    u: LocalSubscriptionFact | null,
    stripe: string | null,
    localValue: string | null,
  ) =>
    drift.push({
      kind,
      stripeSubscriptionId: s?.id ?? u?.stripeSubscriptionId ?? null,
      stripeCustomerId: s?.customerId ?? u?.stripeCustomerId ?? null,
      userId: u?.userId ?? null,
      stripe,
      local: localValue,
    });

  for (const u of local) {
    // The subscription the account names while it is live, else the live one
    // its customer has, else the dead one it names.
    const named = u.stripeSubscriptionId
      ? byId.get(u.stripeSubscriptionId)
      : undefined;
    const s =
      named && STRIPE_LIVE.has(named.status)
        ? named
        : ((u.stripeCustomerId
            ? liveByCustomer.get(u.stripeCustomerId)
            : undefined) ?? named);
    const localLive = isLiveSubscriptionStatus(u.subscription_status);
    if (!s || !STRIPE_LIVE.has(s.status)) {
      if (localLive) {
        row(
          "local_only",
          s ?? null,
          u,
          s?.status ?? null,
          u.subscription_status,
        );
      }
      continue;
    }
    matched.add(s.id);
    const expected =
      s.status === "active" && s.cancelAtPeriodEnd ? "canceling" : s.status;
    if (u.subscription_status !== expected) {
      row("status_mismatch", s, u, expected, u.subscription_status);
      if (!localLive) continue;
    }
    const localCents = localMonthlyCents(u);
    if (s.monthlyCents != null && s.monthlyCents !== localCents) {
      row("amount_mismatch", s, u, String(s.monthlyCents), String(localCents));
    }
    if (s.plan && s.plan !== (u.plan ?? "free")) {
      row("plan_mismatch", s, u, s.plan, u.plan ?? "free");
    }
  }

  for (const s of stripeSubs) {
    if (STRIPE_LIVE.has(s.status) && !matched.has(s.id)) {
      row("stripe_only", s, null, s.status, null);
    }
  }

  return {
    checkedAt: meta.checkedAt.toISOString(),
    stripeMode: meta.stripeMode,
    stripeMrrCents: stripeSubs
      .filter((s) => STRIPE_LIVE.has(s.status))
      .reduce((sum, s) => sum + (s.monthlyCents ?? 0), 0),
    localMrrCents: computeMrr(local).mrrCents,
    subscriptionsChecked: stripeSubs.length,
    truncated: meta.truncated,
    drift: drift.slice(0, RECONCILE_MAX_ROWS),
    driftTotal: drift.length,
  };
}

/** Every subscription in the account, newest first, up to five pages of 100. */
export async function listStripeSubscriptions(
  stripe: Stripe,
): Promise<{ subscriptions: Stripe.Subscription[]; truncated: boolean }> {
  const subscriptions: Stripe.Subscription[] = [];
  let startingAfter: string | undefined;
  for (let page = 0; page < RECONCILE_MAX_PAGES; page++) {
    const result = await stripe.subscriptions.list(
      {
        status: "all",
        limit: RECONCILE_PAGE_SIZE,
        ...(startingAfter ? { starting_after: startingAfter } : {}),
      },
      { timeout: RECONCILE_TIMEOUT_MS },
    );
    subscriptions.push(...result.data);
    if (!result.has_more || result.data.length === 0) {
      return { subscriptions, truncated: false };
    }
    startingAfter = result.data[result.data.length - 1].id;
  }
  return { subscriptions, truncated: true };
}

/** Accounts that hold a subscription locally or have ever been a Stripe customer. */
async function readLocalSubscriptions(): Promise<LocalSubscriptionFact[]> {
  const { rows } = await pool.query<{
    id: number;
    stripe_customer_id: string | null;
    stripe_subscription_id: string | null;
    plan: string | null;
    subscription_status: string | null;
    billing_interval: string | null;
    subscription_amount_cents: number | null;
  }>(
    `SELECT id, stripe_customer_id, stripe_subscription_id, plan,
            subscription_status, billing_interval, subscription_amount_cents
       FROM users
      WHERE stripe_customer_id IS NOT NULL
         OR stripe_subscription_id IS NOT NULL
         OR subscription_status IS NOT NULL`,
  );
  return rows.map((r) => ({
    userId: r.id,
    stripeCustomerId: r.stripe_customer_id,
    stripeSubscriptionId: r.stripe_subscription_id,
    plan: r.plan,
    subscription_status: r.subscription_status,
    billing_interval: r.billing_interval,
    subscription_amount_cents: r.subscription_amount_cents,
  }));
}

export async function reconcileWithStripe(
  stripe: Stripe,
  stripeMode: StripeMode,
): Promise<ReconcileResult> {
  const { subscriptions, truncated } = await listStripeSubscriptions(stripe);
  // Stripe refuses an expand deeper than four levels, so the list cannot
  // carry data.items.data.price.product. Each product is read once here, with
  // the same timeout, instead of once per subscription inside
  // resolvePlanFromStripeSubscription.
  const products = new Map<string, Promise<Stripe.Product | null>>();
  const facts: StripeSubscriptionFact[] = [];
  for (const subscription of subscriptions) {
    const price = subscription.items.data[0]?.price;
    if (price && typeof price.product === "string") {
      const id = price.product;
      if (!products.has(id)) {
        products.set(
          id,
          stripe.products
            .retrieve(id, undefined, { timeout: RECONCILE_TIMEOUT_MS })
            .catch(() => null),
        );
      }
      // A product that could not be read names no plan, rather than being
      // fetched again without a timeout.
      price.product = (await products.get(id)) ?? {
        id,
        object: "product",
        deleted: true,
      };
    }
    // A plan that cannot be resolved only skips the plan comparison.
    const plan = await resolvePlanFromStripeSubscription(
      stripe,
      subscription,
    ).catch(() => "");
    facts.push(toStripeFact(subscription, plan));
  }
  return compareWithStripe(facts, await readLocalSubscriptions(), {
    checkedAt: new Date(),
    stripeMode,
    truncated,
  });
}
