import type { AiUsageReport } from "@/lib/admin/ai-usage-report";
import type { StripeMode } from "@/lib/billing/stripe-mode";

/**
 * The Revenue page's response (GET /api/internal/admin/billing-overview).
 * Internal: it may change in any release, and the admin panel is its only
 * reader. Every figure comes from the local database (users, billing_events,
 * mrr_snapshots); nothing here calls Stripe.
 *
 * A section whose query failed is null and named in `unavailable`, so the
 * panel can say which part could not be read instead of drawing it empty.
 */

/** The owner's two-strike rule: the second failed renewal attempt cancels. */
export const DUNNING_POLICY_ATTEMPTS = 2;

export type RevenueSection =
  | "dunning"
  | "cancelledForNonPayment"
  | "disputes"
  | "unmatchedPayments"
  | "anomalies"
  | "renewals"
  | "payments"
  | "planMix"
  | "trend"
  | "movement";

export interface MrrMovement {
  /** From mrr_snapshots, the last snapshot on or before the window's start. */
  startCents: number;
  newCents: number;
  expansionCents: number;
  contractionCents: number;
  churnCents: number;
  /**
   * Whatever the ledger does not explain, such as a plan edited by hand.
   * start + new + expansion - contraction - churn + unattributed = end.
   */
  unattributedCents: number;
  /** From mrr_snapshots, the last snapshot on or before today. */
  endCents: number;
}

export interface RevenueMrr {
  /** Active, past due and cancel-at-period-end subscriptions. Trials excluded. */
  cents: number;
  /** Past due: still counted in `cents` until the plan is cancelled. */
  atRiskCents: number;
  /** Cancel at period end: still counted in `cents` until the period ends. */
  leavingCents: number;
  subscribers: number;
  pastDue: number;
  canceling: number;
  arpaCents: number | null;
  /** Counted rows priced from the catalog because Stripe's amount is not stored yet. */
  estimatedRows: number;
  trialing: number;
  /** Null until 30 days of snapshots exist, or when the read failed. */
  movement30d: MrrMovement | null;
}

export interface DunningAccount {
  userId: number;
  email: string;
  name: string | null;
  plan: string;
  stripeCustomerId: string | null;
  /** The rest is null when the ledger holds no failed renewal for the account. */
  stripeInvoiceId: string | null;
  attemptCount: number | null;
  /** Null when Stripe scheduled no retry. */
  nextAttemptAt: string | null;
  amountDueCents: number | null;
  currency: string | null;
  firstFailedAt: string | null;
  lastFailedAt: string | null;
  /** Attempt 1 of 2 failed: the next failure cancels the plan. */
  cancelsOnNextFailure: boolean;
  /** Still past due at or beyond the policy: the cancel did not happen. */
  pastLimit: boolean;
}

export interface CancelledAccount {
  /** Null once the account has been deleted. */
  userId: number | null;
  email: string | null;
  plan: string | null;
  at: string;
  /** Positive: the monthly revenue the cancel removed. */
  mrrLostCents: number;
  attempts: number | null;
}

export interface OpenDispute {
  userId: number | null;
  email: string | null;
  stripeChargeId: string;
  amountCents: number | null;
  currency: string | null;
  reason: string | null;
  openedAt: string;
  /** The response deadline, when Stripe gave one. */
  dueBy: string | null;
}

export interface UnmatchedPayment {
  stripeEventId: string;
  stripeCustomerId: string | null;
  stripeInvoiceId: string | null;
  amountCents: number | null;
  currency: string | null;
  at: string;
}

export type AnomalyKind =
  /** A paid plan with no live subscription, not staff and not gifted. */
  | "paid_plan_without_subscription"
  /** A live subscription on the free plan: plan resolution failed. */
  | "subscription_on_free_plan";

export interface Anomaly {
  kind: AnomalyKind;
  userId: number;
  email: string;
  plan: string;
  subscriptionStatus: string | null;
}

export type AttentionItem =
  | { kind: "past_due"; account: DunningAccount }
  | { kind: "past_due_beyond_policy"; account: DunningAccount }
  | { kind: "dispute_open"; dispute: OpenDispute }
  | { kind: "unmatched_payment"; payment: UnmatchedPayment }
  | { kind: "anomaly"; anomaly: Anomaly };

export interface RevenueDunning {
  policyAttempts: typeof DUNNING_POLICY_ATTEMPTS;
  /** Every past-due account, newest failure first, capped at 50 (mrr.pastDue is the total). */
  accounts: DunningAccount[];
  cancelledForNonPayment30d: CancelledAccount[] | null;
}

export interface RenewalRow {
  userId: number;
  email: string;
  name: string | null;
  plan: string;
  /** Per billing interval: the stored Stripe amount, or the catalog price. */
  amountCents: number;
  billingInterval: string | null;
  at: string;
  /** Cancel at period end: the plan ends on this date instead of renewing. */
  ends: boolean;
}

export type PaymentKind =
  | "payment_succeeded"
  | "credit_purchase"
  /** Paid, but no account holds the Stripe customer. */
  | "unmatched_payment"
  /** A credit_purchase row whose reason is a donation: nobody's account. */
  | "donation"
  | "refund";

export interface PaymentRow {
  id: number;
  kind: PaymentKind;
  at: string;
  /** Null once the account has been deleted. */
  userId: number | null;
  email: string | null;
  plan: string | null;
  /** Signed: a refund is negative. */
  amountCents: number;
  currency: string | null;
  stripeCustomerId: string | null;
  stripeInvoiceId: string | null;
}

export interface RevenuePayments {
  recent: PaymentRow[];
  last30d: {
    paidCents: number;
    refundedCents: number;
    netCents: number;
    count: number;
  };
  /** The last 12 UTC months that had any money movement, oldest first. */
  cashByMonth: Array<{
    month: string;
    paidCents: number;
    refundedCents: number;
  }>;
}

export interface PlanMixRow {
  planId: string;
  planName: string;
  /** Counted in MRR (active, past due, canceling). */
  stripeSubscribers: number;
  mrrCents: number;
  /** Staff on this plan through the role's plan floor, with no subscription. */
  comped: number;
  /** Live gifts of this plan (a gift never changes users.plan). */
  gifted: number;
  /**
   * Accounts on this plan that pay nothing and are neither staff nor trialing.
   * On the Free row that is every free account; on a paid row each one is
   * also an anomaly.
   */
  free: number;
}

export interface TrendPoint {
  date: string;
  mrrCents: number;
  subscribers: number;
}

export interface RevenueOverview {
  generatedAt: string;
  billingEnabled: boolean;
  /** For Stripe dashboard links; "unknown" when no key is configured. */
  stripeMode: StripeMode;
  /** False: no Stripe webhook ever arrived, so figures come from the plan columns. */
  hasWebhookHistory: boolean;
  currency: string;
  mrr: RevenueMrr;
  /**
   * Everything that needs a person, worst first: past-due accounts, open
   * disputes, payments that matched no account in the last 30 days, and
   * anomalies. A source that could not be read is named in `unavailable`.
   */
  attention: AttentionItem[];
  dunning: RevenueDunning | null;
  /** The next 14 days. */
  renewals: RenewalRow[] | null;
  payments: RevenuePayments | null;
  planMix: PlanMixRow[] | null;
  /** One point per snapshot day over the last year, oldest first. */
  trend: TrendPoint[] | null;
  unavailable: RevenueSection[];
  aiUsage: AiUsageReport | null;
}

export type ReconcileDriftKind =
  | "stripe_only"
  | "local_only"
  | "status_mismatch"
  | "amount_mismatch"
  | "plan_mismatch";

export interface ReconcileDrift {
  kind: ReconcileDriftKind;
  stripeSubscriptionId: string | null;
  stripeCustomerId: string | null;
  userId: number | null;
  stripe: string | null;
  local: string | null;
}

export interface ReconcileResult {
  checkedAt: string;
  stripeMode: StripeMode;
  /** Monthly-normalised, active and past due (canceling is active in Stripe). */
  stripeMrrCents: number;
  localMrrCents: number;
  subscriptionsChecked: number;
  /** True when Stripe had more than the 500 subscriptions read. */
  truncated: boolean;
  /** At most 50 rows. */
  drift: ReconcileDrift[];
  driftTotal: number;
}
