import pool from "@/lib/database/db";
import type { MrrMovement } from "@/lib/admin/revenue/types";

/**
 * MRR movement over the 30 days before `now`.
 *
 * Start and end are snapshots (mrr_snapshots carries a day forward until the
 * next row, so "the last snapshot on or before" is the value that day). The
 * middle comes from the ledger's per-subscription deltas, counted only for
 * days after the start snapshot and up to the end one, because a snapshot is
 * rewritten after every event of its day and already includes them.
 *
 * Whatever the deltas do not explain is returned as unattributed rather than
 * folded into a bucket: it is non-zero exactly when MRR changed without a
 * Stripe event, such as a plan edited by hand, and the owner should see it.
 */

export interface MovementSums {
  newCents: number;
  expansionCents: number;
  contractionCents: number;
  churnCents: number;
}

export function computeMovement(
  startCents: number,
  endCents: number,
  sums: MovementSums,
): MrrMovement {
  const explained =
    startCents +
    sums.newCents +
    sums.expansionCents -
    sums.contractionCents -
    sums.churnCents;
  return {
    startCents,
    ...sums,
    unattributedCents: endCents - explained,
    endCents,
  };
}

/** Null when no snapshot is old enough to start the window from. */
export async function readMovement(now: Date): Promise<MrrMovement | null> {
  const { rows } = await pool.query<{
    start_cents: number;
    end_cents: number;
    new_cents: number;
    expansion_cents: number;
    contraction_cents: number;
    churn_cents: number;
  }>(
    `WITH s AS (
       SELECT snapshot_date, mrr_cents FROM mrr_snapshots
        WHERE snapshot_date <= ($1::timestamptz AT TIME ZONE 'UTC')::date - 30
        ORDER BY snapshot_date DESC LIMIT 1
     ), e AS (
       SELECT snapshot_date, mrr_cents FROM mrr_snapshots
        WHERE snapshot_date <= ($1::timestamptz AT TIME ZONE 'UTC')::date
        ORDER BY snapshot_date DESC LIMIT 1
     )
     SELECT s.mrr_cents AS start_cents, e.mrr_cents AS end_cents,
            COALESCE(SUM(b.mrr_delta_cents) FILTER (
              WHERE b.kind = 'subscription_started'), 0)::int AS new_cents,
            COALESCE(SUM(b.mrr_delta_cents) FILTER (
              WHERE b.kind = 'subscription_changed' AND b.mrr_delta_cents > 0), 0)::int AS expansion_cents,
            COALESCE(-SUM(b.mrr_delta_cents) FILTER (
              WHERE b.kind = 'subscription_changed' AND b.mrr_delta_cents < 0), 0)::int AS contraction_cents,
            COALESCE(-SUM(b.mrr_delta_cents) FILTER (
              WHERE b.kind = 'subscription_canceled'), 0)::int AS churn_cents
       FROM s CROSS JOIN e
       LEFT JOIN billing_events b
         ON b.kind IN ('subscription_started', 'subscription_changed', 'subscription_canceled')
        AND b.occurred_at >= (s.snapshot_date + 1)::timestamp AT TIME ZONE 'UTC'
        AND b.occurred_at < (e.snapshot_date + 1)::timestamp AT TIME ZONE 'UTC'
      GROUP BY s.mrr_cents, e.mrr_cents`,
    [now],
  );
  const row = rows[0];
  if (!row) return null;
  return computeMovement(row.start_cents, row.end_cents, {
    newCents: row.new_cents,
    expansionCents: row.expansion_cents,
    contractionCents: row.contraction_cents,
    churnCents: row.churn_cents,
  });
}
