import { it, expect } from "vitest";
import pool from "@/lib/database/db";
import { deleteUserAccountData } from "@/lib/auth/account-deletion";
import {
  recordBillingEvent,
  recordMrrSnapshot,
} from "@/lib/billing/billing-ledger";
import { readMrrRows } from "@/lib/billing/mrr";
import { BILLING_EVENTS_BACKFILL_SQL } from "@/lib/database/schema/05-billing-ledger.mjs";
import { describeIntegration, createUser, unique } from "./_db";

/**
 * The billing ledger against a real PostgreSQL.
 *
 * Everything that matters here is the database's own behaviour: the unique
 * keys that make a redelivered event or a backfilled invoice a no-op, the
 * ON DELETE SET NULL that keeps a deleted account's payments (owner decision
 * D5), and the upsert that keeps one snapshot per day. A faked pool answers
 * all of that with whatever the test scripted.
 */

async function ledgerRows(userOrInvoice: { invoiceId: string }) {
  const { rows } = await pool.query<{
    user_id: number | null;
    amount_cents: number;
    currency: string;
    kind: string;
    plan: string | null;
    stripe_event_id: string;
  }>(
    `SELECT user_id, amount_cents, currency, kind, plan, stripe_event_id
       FROM billing_events WHERE stripe_invoice_id = $1 ORDER BY id`,
    [userOrInvoice.invoiceId],
  );
  return rows;
}

describeIntegration("billing ledger", () => {
  it("keeps a deleted account's payments with the account reference nulled and every amount intact", async () => {
    const user = await createUser({ plan: "pro_supporter" });
    const invoiceId = unique("in");
    const refundInvoice = unique("in");
    for (const e of [
      {
        stripeEventId: unique("evt"),
        kind: "payment_succeeded" as const,
        stripeInvoiceId: invoiceId,
        amountCents: 1000,
      },
      {
        stripeEventId: unique("evt"),
        kind: "refund" as const,
        stripeInvoiceId: refundInvoice,
        amountCents: -500,
      },
    ]) {
      expect(
        await recordBillingEvent({
          ...e,
          occurredAt: new Date("2026-10-20T10:00:00Z"),
          userId: user.id,
          stripeCustomerId: unique("cus"),
          plan: "pro_supporter",
          currency: "usd",
        }),
      ).toBe(true);
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await deleteUserAccountData(client, user.id);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    const { rows: gone } = await pool.query(
      "SELECT 1 FROM users WHERE id = $1",
      [user.id],
    );
    expect(gone).toHaveLength(0);

    const paid = await ledgerRows({ invoiceId });
    const refund = await ledgerRows({ invoiceId: refundInvoice });
    expect(paid).toEqual([
      expect.objectContaining({
        user_id: null,
        amount_cents: 1000,
        currency: "usd",
        kind: "payment_succeeded",
        plan: "pro_supporter",
      }),
    ]);
    expect(refund).toEqual([
      expect.objectContaining({ user_id: null, amount_cents: -500 }),
    ]);
  });

  it("refuses a replayed Stripe event id", async () => {
    const event = {
      stripeEventId: unique("evt"),
      occurredAt: new Date(),
      kind: "payment_failed" as const,
      stripeInvoiceId: unique("in"),
      amountCents: 1000,
      attemptCount: 1,
    };
    expect(await recordBillingEvent(event)).toBe(true);
    expect(await recordBillingEvent(event)).toBe(false);
    expect(await ledgerRows({ invoiceId: event.stripeInvoiceId })).toHaveLength(
      1,
    );

    // The constraint itself, not only the helper's ON CONFLICT.
    await expect(
      pool.query(
        `INSERT INTO billing_events (stripe_event_id, occurred_at, kind)
         VALUES ($1, NOW(), 'payment_failed')`,
        [event.stripeEventId],
      ),
    ).rejects.toMatchObject({ code: "23505" });
  });

  it("refuses a kind outside the ledger's set", async () => {
    await expect(
      pool.query(
        `INSERT INTO billing_events (stripe_event_id, occurred_at, kind)
         VALUES ($1, NOW(), 'chargeback')`,
        [unique("evt")],
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("backfills paid invoices from billing_history once, however often it runs, and never twice for one invoice", async () => {
    const user = await createUser({ plan: "core_supporter" });
    const backfilled = unique("in");
    const alreadyLive = unique("in");
    for (const [invoiceId, status] of [
      [backfilled, "succeeded"],
      [alreadyLive, "succeeded"],
      [unique("in"), "failed"],
    ]) {
      await pool.query(
        `INSERT INTO billing_history (user_id, stripe_invoice_id, amount_cents, currency, status)
         VALUES ($1, $2, 500, 'usd', $3)`,
        [user.id, invoiceId, status],
      );
    }
    // The webhook recorded this payment under its own event id already.
    expect(
      await recordBillingEvent({
        stripeEventId: unique("evt"),
        occurredAt: new Date(),
        kind: "payment_succeeded",
        userId: user.id,
        stripeInvoiceId: alreadyLive,
        amountCents: 500,
        currency: "usd",
      }),
    ).toBe(true);

    const count = async () =>
      Number(
        (
          await pool.query<{ n: string }>(
            "SELECT COUNT(*) AS n FROM billing_events WHERE user_id = $1",
            [user.id],
          )
        ).rows[0].n,
      );

    await pool.query(BILLING_EVENTS_BACKFILL_SQL);
    const first = await count();
    await pool.query(BILLING_EVENTS_BACKFILL_SQL);
    expect(await count()).toBe(first);
    // The live row plus the one paid invoice it did not already cover; the
    // failed invoice is not a payment.
    expect(first).toBe(2);
    expect(await ledgerRows({ invoiceId: backfilled })).toEqual([
      expect.objectContaining({
        stripe_event_id: `backfill:${backfilled}`,
        amount_cents: 500,
        kind: "payment_succeeded",
        plan: "core_supporter",
      }),
    ]);
    expect(await ledgerRows({ invoiceId: alreadyLive })).toHaveLength(1);
  });

  it("keeps one snapshot per UTC day, the latest write winning", async () => {
    const base = {
      subscribers: 1,
      pastDue: 0,
      canceling: 0,
      atRiskCents: 0,
      leavingCents: 0,
      byPlan: { core_supporter: { subscribers: 1, mrrCents: 500 } },
    };
    expect(await recordMrrSnapshot({ ...base, mrrCents: 500 })).toBe(true);
    expect(await recordMrrSnapshot({ ...base, mrrCents: 700 })).toBe(true);
    const { rows } = await pool.query<{ mrr_cents: number; n: string }>(
      `SELECT mrr_cents, COUNT(*) OVER () AS n FROM mrr_snapshots
        WHERE snapshot_date = (NOW() AT TIME ZONE 'UTC')::date`,
    );
    expect(rows).toEqual([{ mrr_cents: 700, n: "1" }]);
  });

  it("reads the stamped amount for MRR", async () => {
    const user = await createUser({ plan: "elite_supporter" });
    await pool.query(
      `UPDATE users SET subscription_status = 'active', billing_interval = 'month',
              subscription_amount_cents = 1800
        WHERE id = $1`,
      [user.id],
    );
    const rows = await readMrrRows();
    expect(rows).toContainEqual({
      plan: "elite_supporter",
      subscription_status: "active",
      billing_interval: "month",
      subscription_amount_cents: 1800,
    });
  });
});
