import { afterAll, it, expect } from "vitest";
import pool from "@/lib/database/db";
import {
  recordBillingEvent,
  type BillingEventInput,
} from "@/lib/billing/billing-ledger";
import {
  getRevenueReadModel,
  type RevenueReadModel,
} from "@/lib/admin/revenue/read-model";
import { readMovement } from "@/lib/admin/revenue/movement";
import users from "@/tests/fixtures/billing/revenue-users.json";
import movement from "@/tests/fixtures/billing/revenue-movement.json";
import { describeIntegration, createUser, unique } from "./_db";

/**
 * The Revenue page's read model against a real PostgreSQL.
 *
 * What is being proven is SQL: the LATERAL that picks an account's latest
 * unrecovered renewal failure, the UTC month buckets, the snapshot carry
 * forward and the day boundaries of the movement window, the staff and gift
 * exclusions of the anomaly query. A faked pool answers all of it with
 * whatever the test scripted.
 *
 * Other suites share this database, so site-wide figures are asserted as the
 * change these rows make, and every time window is placed on fixed past dates
 * (2024, 2025, October 2026) that no other suite writes to.
 */

const RUN = unique("rrm");
let eventCounter = 0;
const createdUsers: number[] = [];
const snapshotDates: string[] = [];

async function account(fields: {
  plan: string;
  role?: string;
  status?: string | null;
  interval?: string | null;
  amount?: number | null;
  periodEnd?: Date | null;
}): Promise<number> {
  const user = await createUser({ plan: fields.plan, role: fields.role });
  createdUsers.push(user.id);
  await pool.query(
    `UPDATE users
        SET subscription_status = $2, billing_interval = $3,
            subscription_amount_cents = $4, current_period_end = $5
      WHERE id = $1`,
    [
      user.id,
      fields.status ?? null,
      fields.interval ?? null,
      fields.amount ?? null,
      fields.periodEnd ?? null,
    ],
  );
  return user.id;
}

async function event(
  fields: Omit<BillingEventInput, "stripeEventId" | "occurredAt"> & {
    at: string;
  },
) {
  const { at, ...rest } = fields;
  eventCounter += 1;
  expect(
    await recordBillingEvent({
      ...rest,
      stripeEventId: `${RUN}-${eventCounter}`,
      occurredAt: new Date(at),
    }),
  ).toBe(true);
}

async function snapshot(date: string, mrrCents: number) {
  snapshotDates.push(date);
  await pool.query(
    `INSERT INTO mrr_snapshots (snapshot_date, mrr_cents, subscribers, past_due,
                                canceling, at_risk_cents, leaving_cents)
     VALUES ($1, $2, 0, 0, 0, 0, 0)
     ON CONFLICT (snapshot_date) DO UPDATE SET mrr_cents = EXCLUDED.mrr_cents`,
    [date, mrrCents],
  );
}

afterAll(async () => {
  await pool.query("DELETE FROM billing_events WHERE stripe_event_id LIKE $1", [
    `${RUN}-%`,
  ]);
  await pool.query("DELETE FROM users WHERE id = ANY($1::int[])", [
    createdUsers,
  ]);
  await pool.query(
    "DELETE FROM mrr_snapshots WHERE snapshot_date = ANY($1::date[])",
    [snapshotDates],
  );
});

const comped = (m: RevenueReadModel) =>
  (m.planMix ?? []).reduce((sum, p) => sum + p.comped, 0);

describeIntegration("the revenue read model", () => {
  it("prices MRR the way Stripe does and flags only real drift (F1, F1b)", async () => {
    const before = await getRevenueReadModel();
    const ids: Record<string, number> = {};
    for (const u of users.users) {
      ids[u.key] = await account({
        plan: u.plan,
        role: u.role,
        status: u.subscription_status,
        interval: u.billing_interval,
        amount: u.subscription_amount_cents,
      });
    }

    const after = await getRevenueReadModel();
    expect(after.mrr.cents - before.mrr.cents).toBe(users.expected.mrrCents);
    expect(after.mrr.atRiskCents - before.mrr.atRiskCents).toBe(
      users.expected.atRiskCents,
    );
    expect(after.mrr.leavingCents - before.mrr.leavingCents).toBe(
      users.expected.leavingCents,
    );
    expect(after.mrr.subscribers - before.mrr.subscribers).toBe(7);
    expect(after.mrr.trialing - before.mrr.trialing).toBe(1);
    expect(after.mrr.estimatedRows - before.mrr.estimatedRows).toBe(7);
    expect(comped(after) - comped(before)).toBe(2);
    expect(after.unavailable).toEqual([]);

    // Staff (u9, u10) sit on a paid plan with no subscription and are not
    // drift; a dead subscription on a paid plan and a live one on free are.
    const mine = new Set(Object.values(ids));
    const flagged = after.attention
      .flatMap((a) =>
        a.kind === "anomaly" && mine.has(a.anomaly.userId) ? [a.anomaly] : [],
      )
      .sort((a, b) => a.userId - b.userId);
    expect(flagged.map((a) => [a.userId, a.kind])).toEqual([
      [ids.u12, "paid_plan_without_subscription"],
      [ids.u13, "subscription_on_free_plan"],
    ]);

    // A grandfathered Pro price: Stripe bills 700, the catalog says 900.
    await pool.query(
      "UPDATE users SET subscription_amount_cents = $2 WHERE id = $1",
      [ids.u1, users.variantF1b.stamp.subscription_amount_cents],
    );
    const stamped = await getRevenueReadModel();
    expect(stamped.mrr.cents - before.mrr.cents).toBe(
      users.variantF1b.expected.mrrCents,
    );
    expect(stamped.mrr.estimatedRows - before.mrr.estimatedRows).toBe(6);
  });

  it("shows who is in dunning, against the two-strike policy (F2)", async () => {
    const now = new Date("2026-10-31T12:00:00.000Z");
    const failed = (
      userId: number,
      at: string,
      attemptCount: number,
      extra: Partial<BillingEventInput> = {},
    ) =>
      event({
        kind: "payment_failed",
        at,
        userId,
        stripeSubscriptionId: `${RUN}-sub-${userId}`,
        stripeInvoiceId: `${RUN}-in-${userId}`,
        attemptCount,
        amountCents: 1000,
        currency: "usd",
        ...extra,
      });

    const u6 = await account({ plan: "pro", status: "past_due" });
    await failed(u6, "2026-10-28T10:00:00Z", 1, {
      nextAttemptAt: new Date("2026-10-31T10:00:00Z"),
    });

    const u15 = await account({ plan: "free", status: "canceled" });
    await failed(u15, "2026-10-20T10:00:00Z", 1);
    await failed(u15, "2026-10-23T10:00:00Z", 2);
    await event({
      kind: "subscription_canceled",
      at: "2026-10-23T10:00:05Z",
      userId: u15,
      stripeSubscriptionId: `${RUN}-sub-${u15}`,
      plan: "pro",
      mrrCents: 0,
      mrrDeltaCents: -500,
      reason: "non_payment",
    });

    const u16 = await account({ plan: "pro", status: "active" });
    await failed(u16, "2026-10-25T10:00:00Z", 1);
    await event({
      kind: "payment_succeeded",
      at: "2026-10-26T10:00:00Z",
      userId: u16,
      stripeInvoiceId: `${RUN}-in-paid-${u16}`,
      amountCents: 1000,
      currency: "usd",
    });

    // Two failures of one invoice: the latest is the one shown, the first
    // dates the episode.
    const u17 = await account({ plan: "pro", status: "past_due" });
    await failed(u17, "2026-10-24T10:00:00Z", 1);
    await failed(u17, "2026-10-27T10:00:00Z", 2);

    const u18 = await account({ plan: "free", status: "incomplete" });
    await failed(u18, "2026-10-29T10:00:00Z", 1, {
      detail: { renewal: false },
    });

    // Past due, but its only failure is a first invoice, or one a later
    // payment already settled: listed, with no attempt to show.
    const u19 = await account({ plan: "pro", status: "past_due" });
    await failed(u19, "2026-10-29T10:00:00Z", 1, {
      detail: { renewal: false },
    });
    const u20 = await account({ plan: "pro", status: "past_due" });
    await failed(u20, "2026-10-10T10:00:00Z", 1);
    await event({
      kind: "payment_succeeded",
      at: "2026-10-11T10:00:00Z",
      userId: u20,
      stripeInvoiceId: `${RUN}-in-paid-${u20}`,
      amountCents: 500,
      currency: "usd",
    });

    const model = await getRevenueReadModel(now);
    const accounts = new Map(
      (model.dunning?.accounts ?? []).map((a) => [a.userId, a]),
    );

    expect(accounts.get(u6)).toMatchObject({
      attemptCount: 1,
      amountDueCents: 1000,
      nextAttemptAt: "2026-10-31T10:00:00.000Z",
      cancelsOnNextFailure: true,
      pastLimit: false,
    });
    expect(accounts.get(u17)).toMatchObject({
      attemptCount: 2,
      firstFailedAt: "2026-10-24T10:00:00.000Z",
      lastFailedAt: "2026-10-27T10:00:00.000Z",
      pastLimit: true,
    });
    for (const quiet of [u19, u20]) {
      expect(accounts.get(quiet)).toMatchObject({
        attemptCount: null,
        pastLimit: false,
        cancelsOnNextFailure: false,
      });
    }
    for (const absent of [u15, u16, u18])
      expect(accounts.has(absent)).toBe(false);

    const cancelled = (model.dunning?.cancelledForNonPayment30d ?? []).filter(
      (c) => c.userId === u15,
    );
    expect(cancelled).toEqual([
      expect.objectContaining({
        plan: "pro",
        mrrLostCents: 500,
        attempts: 2,
        at: "2026-10-23T10:00:05.000Z",
      }),
    ]);

    const beyond = model.attention.filter(
      (a) => a.kind === "past_due_beyond_policy",
    );
    expect(
      beyond.map(
        (a) => a.kind === "past_due_beyond_policy" && a.account.userId,
      ),
    ).toContain(u17);
    expect(model.attention[0].kind).toBe("past_due_beyond_policy");
  });

  it("lists open disputes and payments that matched no account", async () => {
    const now = new Date("2026-10-31T12:00:00.000Z");
    const user = await account({ plan: "pro", status: "active" });
    const dueBy = Math.floor(Date.parse("2026-11-02T00:00:00Z") / 1000);
    await event({
      kind: "dispute_opened",
      at: "2026-10-30T10:00:00Z",
      userId: user,
      stripeChargeId: `${RUN}-ch-open`,
      amountCents: 1000,
      currency: "usd",
      detail: { dueBy, reason: "fraudulent" },
    });
    await event({
      kind: "dispute_opened",
      at: "2026-10-20T10:00:00Z",
      userId: user,
      stripeChargeId: `${RUN}-ch-closed`,
      amountCents: 500,
      currency: "usd",
    });
    await event({
      kind: "dispute_closed",
      at: "2026-10-25T10:00:00Z",
      userId: user,
      stripeChargeId: `${RUN}-ch-closed`,
      detail: { status: "won" },
    });
    await event({
      kind: "unmatched_payment",
      at: "2026-10-29T10:00:00Z",
      stripeCustomerId: `${RUN}-cus-ghost`,
      amountCents: 500,
      currency: "usd",
    });
    await event({
      kind: "unmatched_payment",
      at: "2026-09-01T10:00:00Z",
      stripeCustomerId: `${RUN}-cus-old`,
      amountCents: 500,
      currency: "usd",
    });

    const model = await getRevenueReadModel(now);
    const disputes = model.attention.flatMap((a) =>
      a.kind === "dispute_open" && a.dispute.stripeChargeId.startsWith(RUN)
        ? [a.dispute]
        : [],
    );
    expect(disputes).toEqual([
      expect.objectContaining({
        stripeChargeId: `${RUN}-ch-open`,
        userId: user,
        reason: "fraudulent",
        dueBy: "2026-11-02T00:00:00.000Z",
      }),
    ]);
    const unmatched = model.attention.flatMap((a) =>
      a.kind === "unmatched_payment" &&
      a.payment.stripeCustomerId?.startsWith(RUN)
        ? [a.payment.stripeCustomerId]
        : [],
    );
    expect(unmatched).toEqual([`${RUN}-cus-ghost`]);
  });

  it("splits 30-day movement into new, expansion, contraction and churn (F3, F3b)", async () => {
    const now = new Date(movement.now);
    for (const s of movement.snapshots) await snapshot(s.date, s.mrrCents);
    for (const e of [...movement.events, ...movement.outsideWindow]) {
      await event({
        kind: e.kind as BillingEventInput["kind"],
        at: e.occurredAt,
        mrrDeltaCents: e.mrrDeltaCents,
      });
    }

    expect(await readMovement(now)).toEqual(movement.expected);
    expect((await getRevenueReadModel(now)).mrr.movement30d).toEqual(
      movement.expected,
    );

    // A plan edited by hand: MRR moved with no event behind it.
    await snapshot("2025-10-31", movement.variantB.endCents);
    expect(await readMovement(now)).toMatchObject({
      unattributedCents: movement.variantB.unattributedCents,
      endCents: movement.variantB.endCents,
    });

    // A snapshot from the day before the window still starts it: days with
    // no row carry the previous value forward.
    await pool.query("DELETE FROM mrr_snapshots WHERE snapshot_date = $1", [
      "2025-10-01",
    ]);
    await snapshot("2025-09-28", 5000);
    expect(await readMovement(now)).toMatchObject({ startCents: 5000 });
    // ...and with nothing that old, there is no movement to report.
    expect(await readMovement(new Date("2025-10-20T12:00:00Z"))).toBeNull();
  });

  it("buckets cash by UTC month and nets refunds", async () => {
    const now = new Date("2024-06-20T12:00:00.000Z");
    const user = await account({ plan: "pro", status: "active" });
    const paid = (
      at: string,
      amountCents: number,
      kind = "payment_succeeded",
    ) =>
      event({
        kind: kind as BillingEventInput["kind"],
        at,
        userId: user,
        stripeInvoiceId: unique("in"),
        amountCents,
        currency: "usd",
      });
    await paid("2024-05-31T23:30:00Z", 1000);
    await paid("2024-06-01T00:30:00Z", 2000);
    await paid("2024-06-10T10:00:00Z", -500, "refund");
    await paid("2024-06-15T10:00:00Z", 300, "credit_purchase");

    const payments = (await getRevenueReadModel(now)).payments;

    expect(payments?.cashByMonth.slice(-2)).toEqual([
      { month: "2024-05", paidCents: 1000, refundedCents: 0 },
      { month: "2024-06", paidCents: 2300, refundedCents: 500 },
    ]);
    expect(payments?.last30d).toEqual({
      paidCents: 3300,
      refundedCents: 500,
      netCents: 2800,
      count: 3,
    });
    expect(
      payments?.recent.slice(0, 4).map((p) => [p.kind, p.amountCents]),
    ).toEqual([
      ["credit_purchase", 300],
      ["refund", -500],
      ["payment_succeeded", 2000],
      ["payment_succeeded", 1000],
    ]);
  });

  it("lists the next 14 days of renewals and says which ones end", async () => {
    const now = new Date("2024-06-20T12:00:00.000Z");
    const day = 24 * 60 * 60 * 1000;
    const renews = await account({
      plan: "pro",
      status: "active",
      interval: "year",
      periodEnd: new Date(now.getTime() + 3 * day),
    });
    const ends = await account({
      plan: "pro",
      status: "canceling",
      interval: "month",
      amount: 900,
      periodEnd: new Date(now.getTime() + 5 * day),
    });
    const later = await account({
      plan: "pro",
      status: "active",
      interval: "month",
      periodEnd: new Date(now.getTime() + 20 * day),
    });

    const renewals = (await getRevenueReadModel(now)).renewals ?? [];
    const mine = renewals.filter((r) =>
      [renews, ends, later].includes(r.userId),
    );

    expect(mine.map((r) => [r.userId, r.amountCents, r.ends])).toEqual([
      [renews, 9000, false],
      [ends, 900, true],
    ]);
  });
});
