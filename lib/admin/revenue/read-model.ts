import pool from "@/lib/database/db";
import { getSetting } from "@/lib/config/runtime-config";
import { PLANS, PRODUCTS, getPlanById } from "@/lib/billing/catalog";
import { computeMrr, readMrrRows, type MrrResult } from "@/lib/billing/mrr";
import { recordMrrSnapshot } from "@/lib/billing/billing-ledger";
import { stripeKeyMode } from "@/lib/billing/stripe-mode";
import {
  STAFF_PLAN_FLOOR_ROLES,
  staffPlanFloorCase,
} from "@/lib/billing/staff-plan";
import { LIVE_SUBSCRIPTION_STATUSES } from "@/lib/billing/subscription-status";
import { logError } from "@/lib/logging/log";
import {
  readCancelledForNonPayment,
  readDunningAccounts,
} from "@/lib/admin/revenue/dunning";
import { readMovement } from "@/lib/admin/revenue/movement";
import { readAnomalies } from "@/lib/admin/revenue/anomalies";
import {
  DUNNING_POLICY_ATTEMPTS,
  type AttentionItem,
  type OpenDispute,
  type PaymentKind,
  type PlanMixRow,
  type RenewalRow,
  type RevenueOverview,
  type RevenuePayments,
  type RevenueSection,
  type TrendPoint,
  type UnmatchedPayment,
} from "@/lib/admin/revenue/types";

/**
 * The Revenue page's read model. Local database only, no Stripe call, so it
 * works on a self-hosted deployment without a key and while Stripe is down.
 *
 * The queries run one after another rather than in one Promise.all: each is
 * small, and the pool of ten connections serves every other request too.
 * MRR comes from users and a failure there fails the whole read (nothing
 * else on the page means anything without it); every ledger-backed section
 * fails on its own, comes back null and is named in `unavailable`.
 *
 * `now` is the end of every time window, so a test can place the ledger's
 * rows on fixed dates.
 */

export type RevenueReadModel = Omit<RevenueOverview, "aiUsage">;

/** Every amount is created in usd (lib/billing/stripe-catalog.ts, app/actions/stripe.ts). */
const CURRENCY = "usd";

/** Money received. An unmatched payment is still money in the bank. */
const PAID_KINDS: PaymentKind[] = [
  "payment_succeeded",
  "credit_purchase",
  "unmatched_payment",
];
const PAYMENT_KINDS: PaymentKind[] = [...PAID_KINDS, "refund"];

/** What one billing interval costs in the catalog, for rows Stripe has not stamped. */
function catalogIntervalCents(planId: string, interval: string | null): number {
  const product = PRODUCTS.find(
    (p) => p.planId === planId && p.interval === (interval ?? "month"),
  );
  return product?.priceInCents ?? getPlanById(planId)?.priceInCents ?? 0;
}

/** Stripe's evidence_details.due_by is unix seconds; an ISO string is accepted too. */
function dueByIso(value: string | null): string | null {
  if (!value) return null;
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/**
 * Open disputes: a dispute_opened row with no dispute_closed row for the same
 * charge after it (Stripe allows one dispute per charge).
 */
export async function readOpenDisputes(): Promise<OpenDispute[]> {
  const { rows } = await pool.query<{
    user_id: number | null;
    email: string | null;
    stripe_charge_id: string;
    amount_cents: number | null;
    currency: string | null;
    reason: string | null;
    occurred_at: Date;
    due_by: string | null;
  }>(
    `SELECT o.user_id, u.email, o.stripe_charge_id, o.amount_cents, o.currency,
            o.detail->>'reason' AS reason, o.occurred_at,
            o.detail->>'dueBy' AS due_by
       FROM billing_events o
       LEFT JOIN users u ON u.id = o.user_id
      WHERE o.kind = 'dispute_opened'
        AND o.stripe_charge_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM billing_events c
           WHERE c.kind = 'dispute_closed'
             AND c.stripe_charge_id = o.stripe_charge_id
             AND c.occurred_at >= o.occurred_at)
      ORDER BY o.occurred_at DESC
      LIMIT 50`,
  );
  return rows.map((row) => ({
    userId: row.user_id,
    email: row.email,
    stripeChargeId: row.stripe_charge_id,
    amountCents: row.amount_cents,
    currency: row.currency,
    reason: row.reason,
    openedAt: new Date(row.occurred_at).toISOString(),
    dueBy: dueByIso(row.due_by),
  }));
}

export async function readUnmatchedPayments(
  now: Date,
): Promise<UnmatchedPayment[]> {
  const { rows } = await pool.query<{
    stripe_event_id: string;
    stripe_customer_id: string | null;
    stripe_invoice_id: string | null;
    amount_cents: number | null;
    currency: string | null;
    occurred_at: Date;
  }>(
    `SELECT stripe_event_id, stripe_customer_id, stripe_invoice_id,
            amount_cents, currency, occurred_at
       FROM billing_events
      WHERE kind = 'unmatched_payment'
        AND occurred_at > $1::timestamptz - INTERVAL '30 days'
        AND occurred_at <= $1::timestamptz
      ORDER BY occurred_at DESC
      LIMIT 20`,
    [now],
  );
  return rows.map((row) => ({
    stripeEventId: row.stripe_event_id,
    stripeCustomerId: row.stripe_customer_id,
    stripeInvoiceId: row.stripe_invoice_id,
    amountCents: row.amount_cents,
    currency: row.currency,
    at: new Date(row.occurred_at).toISOString(),
  }));
}

async function readRenewals(now: Date): Promise<RenewalRow[]> {
  const { rows } = await pool.query<{
    id: number;
    email: string;
    name: string | null;
    plan: string;
    subscription_amount_cents: number | null;
    billing_interval: string | null;
    current_period_end: Date;
    subscription_status: string;
    cancel_at_period_end: boolean | null;
  }>(
    `SELECT id, email, name, COALESCE(plan, 'free') AS plan,
            subscription_amount_cents, billing_interval, current_period_end,
            subscription_status, cancel_at_period_end
       FROM users
      WHERE subscription_status IN ('active', 'canceling')
        AND current_period_end > $1::timestamptz
        AND current_period_end <= $1::timestamptz + INTERVAL '14 days'
      ORDER BY current_period_end, id
      LIMIT 50`,
    [now],
  );
  return rows.map((row) => ({
    userId: row.id,
    email: row.email,
    name: row.name,
    plan: row.plan,
    amountCents:
      row.subscription_amount_cents ??
      catalogIntervalCents(row.plan, row.billing_interval),
    billingInterval: row.billing_interval,
    at: new Date(row.current_period_end).toISOString(),
    ends: row.subscription_status === "canceling" || !!row.cancel_at_period_end,
  }));
}

async function readPayments(now: Date): Promise<RevenuePayments> {
  const recent = await pool.query<{
    id: string;
    kind: PaymentKind;
    occurred_at: Date;
    user_id: number | null;
    email: string | null;
    plan: string | null;
    amount_cents: number;
    currency: string | null;
    stripe_customer_id: string | null;
    stripe_invoice_id: string | null;
  }>(
    `SELECT e.id, e.occurred_at, e.user_id, u.email, e.plan,
            CASE WHEN e.reason = 'donation' THEN 'donation' ELSE e.kind END AS kind,
            COALESCE(e.amount_cents, 0) AS amount_cents, e.currency,
            e.stripe_customer_id, e.stripe_invoice_id
       FROM billing_events e
       LEFT JOIN users u ON u.id = e.user_id
      WHERE e.kind = ANY($2::text[])
        AND e.occurred_at <= $1::timestamptz
      ORDER BY e.occurred_at DESC, e.id DESC
      LIMIT 20`,
    [now, PAYMENT_KINDS],
  );
  // shortcut: sums ignore currency because every price is usd; group by
  // currency here if a second one is ever configured.
  const last30d = await pool.query<{
    paid_cents: number;
    refunded_cents: number;
    count: number;
  }>(
    `SELECT COALESCE(SUM(amount_cents) FILTER (WHERE kind = ANY($2::text[])), 0)::int AS paid_cents,
            COALESCE(-SUM(amount_cents) FILTER (WHERE kind = 'refund'), 0)::int AS refunded_cents,
            COUNT(*) FILTER (WHERE kind = ANY($2::text[]))::int AS count
       FROM billing_events
      WHERE occurred_at > $1::timestamptz - INTERVAL '30 days'
        AND occurred_at <= $1::timestamptz`,
    [now, PAID_KINDS],
  );
  const byMonth = await pool.query<{
    month: string;
    paid_cents: number;
    refunded_cents: number;
  }>(
    `SELECT to_char(date_trunc('month', occurred_at AT TIME ZONE 'UTC'), 'YYYY-MM') AS month,
            COALESCE(SUM(amount_cents) FILTER (WHERE kind = ANY($2::text[])), 0)::int AS paid_cents,
            COALESCE(-SUM(amount_cents) FILTER (WHERE kind = 'refund'), 0)::int AS refunded_cents
       FROM billing_events
      WHERE kind = ANY($3::text[])
        AND occurred_at >= (date_trunc('month', $1::timestamptz AT TIME ZONE 'UTC')
                            - INTERVAL '11 months') AT TIME ZONE 'UTC'
        AND occurred_at <= $1::timestamptz
      GROUP BY 1
      ORDER BY 1`,
    [now, PAID_KINDS, PAYMENT_KINDS],
  );
  const totals = last30d.rows[0];
  const paidCents = totals?.paid_cents ?? 0;
  const refundedCents = totals?.refunded_cents ?? 0;
  return {
    recent: recent.rows.map((row) => ({
      id: Number(row.id),
      kind: row.kind,
      at: new Date(row.occurred_at).toISOString(),
      userId: row.user_id,
      email: row.email,
      plan: row.plan,
      amountCents: row.amount_cents,
      currency: row.currency,
      stripeCustomerId: row.stripe_customer_id,
      stripeInvoiceId: row.stripe_invoice_id,
    })),
    last30d: {
      paidCents,
      refundedCents,
      netCents: paidCents - refundedCents,
      count: totals?.count ?? 0,
    },
    cashByMonth: byMonth.rows.map((row) => ({
      month: row.month,
      paidCents: row.paid_cents,
      refundedCents: row.refunded_cents,
    })),
  };
}

async function readPlanMix(mrr: MrrResult): Promise<PlanMixRow[]> {
  const accounts = await pool.query<{
    plan: string;
    comped: number;
    free: number;
  }>(
    `SELECT COALESCE(plan, 'free') AS plan,
            COUNT(*) FILTER (WHERE (${staffPlanFloorCase("$2")}) <> 'free')::int AS comped,
            COUNT(*) FILTER (WHERE (${staffPlanFloorCase("$2")}) = 'free')::int AS free
       FROM users
      WHERE subscription_status IS NULL
         OR NOT (subscription_status = ANY($1::text[]))
      GROUP BY 1`,
    [LIVE_SUBSCRIPTION_STATUSES, STAFF_PLAN_FLOOR_ROLES],
  );
  const gifts = await pool.query<{ plan: string; gifted: number }>(
    `SELECT plan, COUNT(*)::int AS gifted
       FROM gifted_subscriptions
      WHERE revoked_at IS NULL AND expires_at > NOW()
      GROUP BY plan`,
  );
  return PLANS.map((plan) => {
    const counts = accounts.rows.find((r) => r.plan === plan.id);
    return {
      planId: plan.id,
      planName: plan.name,
      stripeSubscribers: mrr.byPlan[plan.id]?.subscribers ?? 0,
      mrrCents: mrr.byPlan[plan.id]?.mrrCents ?? 0,
      comped: counts?.comped ?? 0,
      gifted: gifts.rows.find((r) => r.plan === plan.id)?.gifted ?? 0,
      free: counts?.free ?? 0,
    };
  });
}

async function readTrend(now: Date): Promise<TrendPoint[]> {
  const { rows } = await pool.query<{
    date: string;
    mrr_cents: number;
    subscribers: number;
  }>(
    `SELECT snapshot_date::text AS date, mrr_cents, subscribers
       FROM mrr_snapshots
      WHERE snapshot_date > ($1::timestamptz AT TIME ZONE 'UTC')::date - 365
        AND snapshot_date <= ($1::timestamptz AT TIME ZONE 'UTC')::date
      ORDER BY snapshot_date`,
    [now],
  );
  return rows.map((row) => ({
    date: row.date,
    mrrCents: row.mrr_cents,
    subscribers: row.subscribers,
  }));
}

/**
 * MRR only changes at events and the webhook snapshots after each one, so a
 * day without events has no row. The first read of such a day writes it, which
 * is what lets the trend and the 30-day movement start on a quiet deployment.
 */
async function ensureTodaySnapshot(mrr: MrrResult): Promise<void> {
  const { rows } = await pool.query(
    `SELECT 1 FROM mrr_snapshots
      WHERE snapshot_date = (NOW() AT TIME ZONE 'UTC')::date`,
  );
  if (rows.length === 0) await recordMrrSnapshot(mrr);
}

export async function getRevenueReadModel(
  now: Date = new Date(),
): Promise<RevenueReadModel> {
  const unavailable: RevenueSection[] = [];
  const section = async <T>(
    name: RevenueSection,
    read: () => Promise<T>,
  ): Promise<T | null> => {
    try {
      return await read();
    } catch (err) {
      logError("admin-revenue", `Could not read the ${name} section`, err);
      unavailable.push(name);
      return null;
    }
  };

  const mrr = computeMrr(await readMrrRows());
  const billingEnabled = !!(await getSetting("BILLING_ENABLED"));
  // A failed read must not claim that no webhook ever arrived.
  const hasWebhookHistory = await pool
    .query<{ any: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM processed_stripe_events) AS any`,
    )
    .then((r) => !!r.rows[0]?.any)
    .catch(() => true);
  await ensureTodaySnapshot(mrr).catch((err) =>
    logError("admin-revenue", "Could not write today's MRR snapshot", err),
  );

  const accounts = await section("dunning", readDunningAccounts);
  const cancelled = await section("cancelledForNonPayment", () =>
    readCancelledForNonPayment(now),
  );
  const disputes = await section("disputes", readOpenDisputes);
  const unmatched = await section("unmatchedPayments", () =>
    readUnmatchedPayments(now),
  );
  const anomalies = await section("anomalies", readAnomalies);
  const renewals = await section("renewals", () => readRenewals(now));
  const payments = await section("payments", () => readPayments(now));
  const planMix = await section("planMix", () => readPlanMix(mrr));
  const trend = await section("trend", () => readTrend(now));
  const movement = await section("movement", () => readMovement(now));

  // Worst first: a cancel that did not happen and a dispute with a deadline
  // before money that arrived for nobody, then ordinary dunning and drift.
  const attention: AttentionItem[] = [
    ...(accounts ?? [])
      .filter((a) => a.pastLimit)
      .map((account) => ({ kind: "past_due_beyond_policy" as const, account })),
    ...(disputes ?? []).map((dispute) => ({
      kind: "dispute_open" as const,
      dispute,
    })),
    ...(unmatched ?? []).map((payment) => ({
      kind: "unmatched_payment" as const,
      payment,
    })),
    ...(accounts ?? [])
      .filter((a) => !a.pastLimit)
      .map((account) => ({ kind: "past_due" as const, account })),
    ...(anomalies ?? []).map((anomaly) => ({
      kind: "anomaly" as const,
      anomaly,
    })),
  ];

  return {
    generatedAt: now.toISOString(),
    billingEnabled,
    stripeMode: stripeKeyMode(),
    hasWebhookHistory,
    currency: CURRENCY,
    mrr: {
      cents: mrr.mrrCents,
      atRiskCents: mrr.atRiskCents,
      leavingCents: mrr.leavingCents,
      subscribers: mrr.subscribers,
      pastDue: mrr.pastDue,
      canceling: mrr.canceling,
      arpaCents: mrr.subscribers > 0 ? mrr.arpaCents : null,
      estimatedRows: mrr.estimatedRows,
      trialing: mrr.trialing,
      movement30d: movement,
    },
    attention,
    dunning: accounts
      ? {
          policyAttempts: DUNNING_POLICY_ATTEMPTS,
          accounts,
          cancelledForNonPayment30d: cancelled,
        }
      : null,
    renewals,
    payments,
    planMix,
    trend,
    unavailable,
  };
}

/** The Overview's payments row (GET /api/internal/admin/health). */
export interface PaymentsHealth {
  pastDue: number;
  pastLimit: number;
  openDisputes: number;
  disputesDueSoon: number;
  unmatched30d: number;
}

const DISPUTE_DUE_SOON_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * Built from the same reads as the Revenue page, so the two never disagree.
 * The counts share those reads' caps (50 accounts, 20 payments), which is
 * plenty for a status dot.
 */
export async function readPaymentsHealth(
  now: Date = new Date(),
): Promise<PaymentsHealth> {
  const accounts = await readDunningAccounts();
  const disputes = await readOpenDisputes();
  const unmatched = await readUnmatchedPayments(now);
  return {
    pastDue: accounts.length,
    pastLimit: accounts.filter((a) => a.pastLimit).length,
    openDisputes: disputes.length,
    disputesDueSoon: disputes.filter(
      (d) =>
        d.dueBy !== null &&
        Date.parse(d.dueBy) - now.getTime() <= DISPUTE_DUE_SOON_MS,
    ).length,
    unmatched30d: unmatched.length,
  };
}
