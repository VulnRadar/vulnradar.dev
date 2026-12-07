/**
 * What a Stripe subscription actually bills, read off the subscription
 * object rather than the catalog.
 *
 * The admin MRR figure used to multiply PLANS[].priceInCents by a headcount.
 * getOrCreateStripePriceId reuses a Stripe Price only while its unit_amount
 * matches the catalog, so after a price change existing subscribers stay on
 * the old Price, and the catalog-based figure priced all of them at the new
 * one. The webhook stamps users.subscription_amount_cents from here instead,
 * and the catalog is only the fallback for rows not stamped yet.
 *
 * Structural types rather than Stripe.Subscription, so a test can build one
 * by hand; a real Stripe.Subscription satisfies them.
 */

interface SubscriptionItemLike {
  quantity?: number | null;
  current_period_end?: number | null;
  price?: {
    unit_amount: number | null;
    recurring?: { interval: string; interval_count: number } | null;
  } | null;
}

export interface SubscriptionLike {
  items?: { data?: SubscriptionItemLike[] } | null;
  cancel_at_period_end?: boolean | null;
}

/** The three users columns a subscription event writes besides the plan. */
export interface SubscriptionBillingStamp {
  /** Per one billing_interval, before tax and discounts. */
  amountCents: number | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
}

/**
 * The gross amount per billing period: unit_amount times quantity, summed over
 * the items. Before tax and before any coupon, because a discount ends on its
 * own schedule and MRR follows the price. null when any item has no
 * unit_amount (a tiered or metered price), since a partial sum would read as
 * a real, smaller price.
 */
export function recurringAmountCents(
  subscription: SubscriptionLike,
): number | null {
  const items = subscription.items?.data ?? [];
  if (items.length === 0) return null;
  let total = 0;
  for (const item of items) {
    const unit = item.price?.unit_amount;
    if (unit == null) return null;
    total += unit * (item.quantity ?? 1);
  }
  return total;
}

const MONTHS_PER_INTERVAL: Record<string, number> = {
  day: 12 / 365,
  week: 12 / 52,
  month: 1,
  year: 12,
};

/**
 * An amount billed every `intervalCount` `interval`s, as a monthly figure,
 * rounded half up per subscription (the caller sums the rounded values). An
 * unknown or missing interval counts as monthly, matching
 * monthlyEquivalentCents in lib/billing/catalog.ts.
 */
export function monthlyNormalizedCents(
  amountCents: number,
  interval: string | null | undefined,
  intervalCount = 1,
): number {
  const months =
    (MONTHS_PER_INTERVAL[interval ?? "month"] ?? 1) *
    Math.max(1, intervalCount);
  return Math.round(amountCents / months);
}

/**
 * The stamp for users, from a subscription event's object.
 *
 * users has billing_interval but no interval count, so the amount is stored
 * per ONE interval: 1500 every three months is stored as 500 a month. The
 * catalog only ever creates count-1 prices, where this is exact.
 */
export function subscriptionBillingStamp(
  subscription: SubscriptionLike,
): SubscriptionBillingStamp {
  const first = subscription.items?.data?.[0];
  const amount = recurringAmountCents(subscription);
  const count = Math.max(1, first?.price?.recurring?.interval_count ?? 1);
  const periodEnd = first?.current_period_end;
  return {
    amountCents: amount == null ? null : Math.round(amount / count),
    currentPeriodEnd: periodEnd ? new Date(periodEnd * 1000) : null,
    cancelAtPeriodEnd: !!subscription.cancel_at_period_end,
  };
}
