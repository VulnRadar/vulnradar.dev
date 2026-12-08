/**
 * What GET /api/internal/admin/billing-overview returns. The route builds it
 * from lib/admin/revenue/types.ts, and the panels read the same types so a
 * change to the read model fails the build here instead of in render.
 */
export type * from "@/lib/admin/revenue/types";
export type { StripeMode } from "@/lib/billing/stripe-mode";

/** A person on a ledger row. userId null is an account that was deleted: the
 *  ledger keeps the money and drops who paid it (owner decision D5). */
export interface RevenueAccount {
  userId: number | null;
  email: string | null;
  name?: string | null;
}
