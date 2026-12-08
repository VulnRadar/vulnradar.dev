import type { AiUsageReport } from "@/lib/admin/ai-usage-report";

/**
 * What GET /api/internal/admin/billing-overview returns, as the Revenue panels
 * read it. It follows the RevenueOverview contract of the revenue read model
 * (lib/admin/revenue/types.ts, admin-revenue-api); the panels import it from
 * here so the UI has one place to line up with the route. A section the route
 * could not read arrives as null, and the panel for it says so instead of
 * drawing an empty list.
 */
export type StripeMode = "live" | "test" | "unknown";

/** A person on a ledger row. userId null is an account that was deleted: the
 *  ledger keeps the money and drops who paid it (owner decision D5). */
export interface RevenueAccount {
  userId: number | null;
  email: string | null;
  name: string | null;
}

export interface MrrMovement {
  startCents: number;
  newCents: number;
  expansionCents: number;
  contractionCents: number;
  churnCents: number;
  endCents: number;
  unattributedCents: number;
}

export interface DunningAccount extends RevenueAccount {
  plan: string;
  amountCents: number;
  currency: string;
  stripeInvoiceId: string | null;
  attemptCount: number;
  nextAttemptAt: string | null;
  lastFailedAt: string;
  cancelsOnNextFailure: boolean;
  pastLimit: boolean;
}

export interface CancelledAccount extends RevenueAccount {
  occurredAt: string;
  plan: string;
  mrrLostCents: number;
  attempts: number | null;
}

export type AttentionItem =
  | ({
      kind: "dispute_open";
      stripeDisputeId: string;
      amountCents: number;
      currency: string;
      respondBy: string | null;
    } & RevenueAccount)
  | ({
      kind: "unmatched_payment";
      stripeInvoiceId: string | null;
      stripeCustomerId: string | null;
      amountCents: number;
      currency: string;
      occurredAt: string;
    } & Partial<RevenueAccount>)
  | ({
      kind: "anomaly";
      message: string;
    } & RevenueAccount)
  // Past-due accounts are drawn from `dunning`, so these two kinds carry no
  // extra fields the panel needs.
  | { kind: "past_due" }
  | { kind: "past_due_beyond_policy" };

export type PaymentStatus = "paid" | "refunded" | "disputed" | "credit_pack";

export interface PaymentRow extends RevenueAccount {
  occurredAt: string;
  plan: string | null;
  amountCents: number;
  currency: string;
  status: PaymentStatus;
  stripeInvoiceId: string | null;
}

export interface RenewalRow extends RevenueAccount {
  plan: string;
  amountCents: number;
  currency: string;
  at: string;
  /** True for a subscription set to cancel at the period end. */
  ends: boolean;
}

export interface PlanMixRow {
  planId: string;
  planName: string;
  stripeSubscribers: number;
  mrrCents: number;
  comped: number;
  gifted: number;
  free: number;
}

export interface RevenueOverview {
  generatedAt: string;
  billingEnabled: boolean;
  stripeMode: StripeMode;
  hasWebhookHistory: boolean;
  currency: string;
  mrr: {
    cents: number;
    atRiskCents: number;
    leavingCents: number;
    subscribers: number;
    atRiskCount: number;
    leavingCount: number;
    arpaCents: number | null;
    estimatedRows: number;
    trialing: number;
    movement30d: MrrMovement | null;
  };
  // A section the read model could not query is null, so one failing ledger
  // query does not blank the page.
  attention: AttentionItem[] | null;
  dunning: {
    policyAttempts: number;
    accounts: DunningAccount[];
    cancelledForNonPayment30d: CancelledAccount[];
  } | null;
  renewals: RenewalRow[] | null;
  payments: {
    recent: PaymentRow[];
    last30d: {
      paidCents: number;
      refundedCents: number;
      netCents: number;
      count: number;
    };
    cashByMonth: Array<{
      month: string;
      paidCents: number;
      refundedCents: number;
    }>;
  } | null;
  planMix: PlanMixRow[] | null;
  trend: Array<{ date: string; mrrCents: number; subscribers: number }> | null;
  /** Null when the usage tables could not be read; the revenue stands. */
  aiUsage: AiUsageReport | null;
}
