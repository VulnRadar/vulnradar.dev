import pool from "@/lib/database/db";
import { getPlanById, monthlyEquivalentCents } from "@/lib/billing/catalog";
import { monthlyNormalizedCents } from "@/lib/billing/subscription-amount";
import { LIVE_SUBSCRIPTION_STATUSES } from "@/lib/billing/subscription-status";
import {
  recordMrrSnapshot,
  type MrrSnapshot,
} from "@/lib/billing/billing-ledger";
import { logError } from "@/lib/logging/log";

/**
 * Monthly recurring revenue, by Stripe's own definition so the number matches
 * the Stripe dashboard: active, past_due and cancel-at-period-end
 * ("canceling") subscriptions count, trials do not. past_due is reported again
 * as at-risk and canceling as leaving, so the headline does not hide either.
 */

export interface MrrRow {
  plan: string | null;
  subscription_status: string | null;
  billing_interval: string | null;
  subscription_amount_cents: number | null;
}

export interface MrrResult extends MrrSnapshot {
  /** The active part: MRR minus at-risk and leaving. */
  healthyCents: number;
  /** Average revenue per paying account, rounded half up. */
  arpaCents: number;
  trialing: number;
  /** Counted rows priced from the catalog because Stripe's amount is not stamped yet. */
  estimatedRows: number;
}

const COUNTED_STATUSES = new Set(["active", "past_due", "canceling"]);

export function computeMrr(rows: readonly MrrRow[]): MrrResult {
  const result: MrrResult = {
    mrrCents: 0,
    subscribers: 0,
    pastDue: 0,
    canceling: 0,
    atRiskCents: 0,
    leavingCents: 0,
    byPlan: {},
    healthyCents: 0,
    arpaCents: 0,
    trialing: 0,
    estimatedRows: 0,
  };

  for (const row of rows) {
    const plan = getPlanById(row.plan ?? "free");
    // A live subscription on the free plan (or an unknown one) is an anomaly
    // for the revenue page to show, not revenue.
    if (!plan || plan.priceInCents === 0) continue;
    if (row.subscription_status === "trialing") {
      result.trialing += 1;
      continue;
    }
    if (!COUNTED_STATUSES.has(row.subscription_status ?? "")) continue;

    let cents: number;
    if (row.subscription_amount_cents != null) {
      cents = monthlyNormalizedCents(
        row.subscription_amount_cents,
        row.billing_interval,
      );
    } else {
      cents = monthlyEquivalentCents(plan.priceInCents, row.billing_interval);
      result.estimatedRows += 1;
    }

    result.mrrCents += cents;
    result.subscribers += 1;
    if (row.subscription_status === "past_due") {
      result.pastDue += 1;
      result.atRiskCents += cents;
    } else if (row.subscription_status === "canceling") {
      result.canceling += 1;
      result.leavingCents += cents;
    } else {
      result.healthyCents += cents;
    }
    const bucket = (result.byPlan[plan.id] ??= { subscribers: 0, mrrCents: 0 });
    bucket.subscribers += 1;
    bucket.mrrCents += cents;
  }

  result.arpaCents =
    result.subscribers > 0
      ? Math.round(result.mrrCents / result.subscribers)
      : 0;
  return result;
}

/** Every users row that can contribute to MRR or to the trial count. */
export async function readMrrRows(): Promise<MrrRow[]> {
  const { rows } = await pool.query<MrrRow>(
    `SELECT plan, subscription_status, billing_interval, subscription_amount_cents
       FROM users
      WHERE subscription_status = ANY($1::text[])`,
    [LIVE_SUBSCRIPTION_STATUSES],
  );
  return rows;
}

/**
 * Recompute MRR and overwrite today's snapshot. Best effort like the rest of
 * the ledger: false when the read or the write failed, never a throw.
 */
export async function upsertTodaySnapshot(): Promise<boolean> {
  let rows: MrrRow[];
  try {
    rows = await readMrrRows();
  } catch (err) {
    logError("billing-ledger", "Could not read subscriptions for MRR", err);
    return false;
  }
  return recordMrrSnapshot(computeMrr(rows));
}
