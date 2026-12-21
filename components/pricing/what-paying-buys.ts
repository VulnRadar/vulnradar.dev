import { BILLING_HISTORY_RETENTION } from "@/lib/config/client-constants";
import { PLANS } from "@/lib/billing/catalog";

/**
 * What a paid plan actually gets you, as a noun phrase, derived from the
 * retention config the server enforces rather than typed in.
 *
 * A longer history is only something paying buys while the plans really do
 * keep different amounts. Retention is a config value (it was -1, forever, on
 * every plan before 4.0 and is a fixed window per plan now), and a deployment
 * can still set every plan to -1, so copy that sells history has to read it
 * rather than assume it.
 *
 * A plain .ts module, not a const inside one of the "use client" section
 * components, so every place that states the claim shares the one answer.
 */
export const EVERY_PLAN_KEEPS_HISTORY = PLANS.every(
  (plan) =>
    BILLING_HISTORY_RETENTION[
      plan.id as keyof typeof BILLING_HISTORY_RETENTION
    ] === -1,
);

/**
 * The pricing message that finishes "paid plans raise ..." / "pay when you
 * want ...", as a noun phrase. The words are in the pricing catalog, one per
 * language; what stays here is which of the two is true.
 */
export const WHAT_PAYING_BUYS_KEY = EVERY_PLAN_KEEPS_HISTORY
  ? "buysCapacity"
  : "buysCapacityHistory";
