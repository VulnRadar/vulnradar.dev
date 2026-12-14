import "server-only";
import type Stripe from "stripe";
import pool from "@/lib/database/db";
import { isMissingStripeResource } from "@/lib/billing/stripe-errors";

/**
 * The account's Stripe customer id, creating the customer when the stored id
 * is missing or Stripe no longer has it (an account reset, a test/live key
 * switch, a dashboard deletion). Only a genuine resource_missing counts as
 * gone: a timeout is thrown, because replacing a customer that still exists
 * would orphan its live subscription. createSubscription and the trial
 * checkout both go through it, so the rule lives in one place.
 */
export async function ensureStripeCustomer(
  stripe: Stripe,
  userId: number,
  user: {
    email: string;
    name: string | null;
    stripe_customer_id: string | null;
  },
): Promise<string> {
  if (user.stripe_customer_id) {
    try {
      const existing = await stripe.customers.retrieve(user.stripe_customer_id);
      if (!existing.deleted) return user.stripe_customer_id;
    } catch (err) {
      if (!isMissingStripeResource(err)) throw err;
    }
  }
  const customer = await stripe.customers.create({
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
