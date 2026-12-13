import { it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import Stripe from "stripe";
import pool from "@/lib/database/db";
import { describeIntegration, createUser, unique } from "./_db";

/**
 * The Stripe webhook writing the billing ledger, end to end against a real
 * PostgreSQL: the real route handler, the real ownership guards and the real
 * ledger SQL. What is replaced is what has no database in it: Stripe's API
 * (the webhook signature stays real), email and the admin alert channel.
 *
 * Every claim here is one a faked pool cannot settle: that a redelivered event
 * adds no row, that the cancellation Stripe announces twice at once is
 * counted once, that a subscription's deltas add up to its MRR, and that the
 * billing_history insert hands the ledger the payer's plan and MRR.
 */

vi.mock("server-only", () => ({}));

const live = vi.hoisted(() => new Map<string, Record<string, unknown>>());
const stripeCalls = vi.hoisted(() => ({ cancel: [] as string[] }));
const realWebhooks = new Stripe("sk_test_fake_key_for_signature_tests_only")
  .webhooks;

vi.mock("@/lib/billing/stripe", () => ({
  getStripe: () => ({
    webhooks: new Stripe("sk_test_fake_key_for_signature_tests_only").webhooks,
    subscriptions: {
      retrieve: async (id: string) => {
        const sub = live.get(id);
        if (!sub) {
          throw Object.assign(new Error(`No such subscription: '${id}'`), {
            code: "resource_missing",
            statusCode: 404,
          });
        }
        return sub;
      },
      cancel: async (id: string) => {
        stripeCalls.cancel.push(id);
        return { id, status: "canceled" };
      },
    },
    customers: { retrieve: async () => ({ email: null }) },
    products: { retrieve: async () => ({ metadata: {} }) },
    paymentIntents: {
      retrieve: async (id: string) => ({ id, metadata: {} }),
    },
    charges: { retrieve: async (id: string) => ({ id }) },
    disputes: { update: async (id: string) => ({ id }) },
  }),
}));

vi.mock("@/lib/email/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email/email")>()),
  sendEmail: async () => undefined,
}));

const alerts = vi.hoisted(() => [] as Array<{ event: string }>);
vi.mock("@/lib/admin/alert-webhook", () => ({
  sendAdminAlert: async (alert: { event: string }) => {
    alerts.push(alert);
    return { delivered: false, reason: "test" };
  },
}));

const { POST } = await import("@/app/api/v3/webhooks/stripe/route");

const SECRET = "whsec_integration_ledger";
const originalSecret = process.env.STRIPE_WEBHOOK_SECRET;

let clock = 1_800_000_000;

function deliver(
  id: string,
  type: string,
  object: Record<string, unknown>,
  extra: Record<string, unknown> = {},
) {
  clock += 60;
  const payload = JSON.stringify({
    id,
    type,
    created: clock,
    data: { object, ...extra },
  });
  return POST(
    new NextRequest("http://localhost/api/v3/webhooks/stripe", {
      method: "POST",
      headers: {
        "stripe-signature": realWebhooks.generateTestHeaderString({
          payload,
          secret: SECRET,
        }),
      },
      body: payload,
    }),
  );
}

function subscription(
  id: string,
  customer: string,
  userId: number,
  over: {
    planId: string;
    unitAmount: number;
    status?: string;
    periodEnd?: number;
  },
) {
  return {
    id,
    customer,
    status: over.status ?? "active",
    cancel_at_period_end: false,
    metadata: { userId: String(userId), planId: over.planId },
    items: {
      data: [
        {
          quantity: 1,
          current_period_end: over.periodEnd ?? 1_802_000_000,
          price: {
            unit_amount: over.unitAmount,
            recurring: { interval: "month", interval_count: 1 },
          },
        },
      ],
    },
  };
}

async function payingCustomer() {
  const user = await createUser();
  const customerId = unique("cus");
  await pool.query("UPDATE users SET stripe_customer_id = $1 WHERE id = $2", [
    customerId,
    user.id,
  ]);
  return { ...user, customerId };
}

async function ledger(where: string, value: string) {
  const { rows } = await pool.query<{
    stripe_event_id: string;
    kind: string;
    user_id: number | null;
    plan: string | null;
    amount_cents: number | null;
    mrr_cents: number | null;
    mrr_delta_cents: number | null;
    attempt_count: number | null;
    next_attempt_at: Date | null;
    reason: string | null;
    detail: Record<string, unknown> | null;
  }>(`SELECT * FROM billing_events WHERE ${where} = $1 ORDER BY id`, [value]);
  return rows;
}

describeIntegration("Stripe webhook: the billing ledger", () => {
  beforeAll(() => {
    process.env.STRIPE_WEBHOOK_SECRET = SECRET;
  });

  afterAll(() => {
    if (originalSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = originalSecret;
  });

  beforeEach(() => {
    live.clear();
    alerts.length = 0;
    stripeCalls.cancel.length = 0;
  });

  it("follows a subscription from start to cancellation, one row per change, with deltas that add up", async () => {
    const user = await payingCustomer();
    const subId = unique("sub");
    const core = subscription(subId, user.customerId, user.id, {
      planId: "core_supporter",
      unitAmount: 500,
    });

    live.set(subId, core);
    expect(
      (await deliver(unique("evt"), "customer.subscription.created", core))
        .status,
    ).toBe(200);

    const stamped = await pool.query(
      `SELECT plan, subscription_amount_cents, current_period_end, cancel_at_period_end
         FROM users WHERE id = $1`,
      [user.id],
    );
    expect(stamped.rows[0]).toEqual({
      plan: "core_supporter",
      subscription_amount_cents: 500,
      current_period_end: new Date(1_802_000_000 * 1000),
      cancel_at_period_end: false,
    });

    // A renewal: only the period moves. The row is stamped, the ledger is not.
    const renewed = {
      ...core,
      items: subscription(subId, user.customerId, user.id, {
        planId: "core_supporter",
        unitAmount: 500,
        periodEnd: 1_804_600_000,
      }).items,
    };
    live.set(subId, renewed);
    expect(
      (await deliver(unique("evt"), "customer.subscription.updated", renewed))
        .status,
    ).toBe(200);
    const period = await pool.query(
      "SELECT current_period_end FROM users WHERE id = $1",
      [user.id],
    );
    expect(period.rows[0].current_period_end).toEqual(
      new Date(1_804_600_000 * 1000),
    );

    // An upgrade.
    const elite = subscription(subId, user.customerId, user.id, {
      planId: "elite_supporter",
      unitAmount: 2000,
    });
    live.set(subId, elite);
    await deliver(unique("evt"), "customer.subscription.updated", elite);

    // Stripe announces a cancellation twice, and the two usually arrive
    // together. The lock is what keeps churn from being counted twice.
    const canceled = {
      ...elite,
      status: "canceled",
      cancellation_details: { reason: "cancellation_requested" },
    };
    live.set(subId, canceled);
    const deletedId = unique("evt");
    const [a, b] = await Promise.all([
      deliver(unique("evt"), "customer.subscription.updated", elite),
      deliver(deletedId, "customer.subscription.deleted", canceled),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);

    // A redelivery is answered and adds nothing.
    const replay = await deliver(
      deletedId,
      "customer.subscription.deleted",
      canceled,
    );
    expect(await replay.json()).toEqual({ received: true, replay: true });

    const rows = await ledger("stripe_subscription_id", subId);
    expect(
      rows.map((r) => [
        r.kind,
        r.plan,
        r.mrr_cents,
        r.mrr_delta_cents,
        r.reason,
      ]),
    ).toEqual([
      ["subscription_started", "core_supporter", 500, 500, null],
      ["subscription_changed", "elite_supporter", 2000, 1500, null],
      ["subscription_canceled", "elite_supporter", 0, -2000, "customer"],
    ]);
    expect(rows.every((r) => r.user_id === user.id)).toBe(true);
    expect(rows.reduce((sum, r) => sum + (r.mrr_delta_cents ?? 0), 0)).toBe(0);

    const snapshot = await pool.query(
      `SELECT 1 FROM mrr_snapshots WHERE snapshot_date = (NOW() AT TIME ZONE 'UTC')::date`,
    );
    expect(snapshot.rows).toHaveLength(1);
  });

  it("records each failed renewal attempt, the two-strike cancel, and the payment that ends dunning", async () => {
    const user = await payingCustomer();
    const subId = unique("sub");
    const sub = subscription(subId, user.customerId, user.id, {
      planId: "pro_supporter",
      unitAmount: 1000,
    });
    live.set(subId, sub);
    await deliver(unique("evt"), "customer.subscription.created", sub);
    live.set(subId, { ...sub, status: "past_due" });

    const invoiceId = unique("in");
    const failed = (attempt: number) => ({
      id: invoiceId,
      customer: user.customerId,
      parent: { subscription_details: { subscription: subId } },
      billing_reason: "subscription_cycle",
      attempt_count: attempt,
      amount_due: 1000,
      currency: "usd",
      next_payment_attempt: attempt === 1 ? 1_800_400_000 : null,
    });
    const first = unique("evt");
    expect(
      (await deliver(first, "invoice.payment_failed", failed(1))).status,
    ).toBe(200);
    // A retried delivery of the same attempt is one row, not two.
    await deliver(first, "invoice.payment_failed", failed(1));
    expect(
      (await deliver(unique("evt"), "invoice.payment_failed", failed(2)))
        .status,
    ).toBe(200);
    expect(stripeCalls.cancel).toEqual([subId]);

    const attempts = (await ledger("stripe_invoice_id", invoiceId)).filter(
      (r) => r.kind === "payment_failed",
    );
    expect(
      attempts.map((r) => [
        r.user_id,
        r.attempt_count,
        r.amount_cents,
        r.next_attempt_at,
        r.detail,
      ]),
    ).toEqual([
      [
        user.id,
        1,
        1000,
        new Date(1_800_400_000 * 1000),
        { renewal: true, billingReason: "subscription_cycle" },
      ],
      [
        user.id,
        2,
        1000,
        null,
        { renewal: true, billingReason: "subscription_cycle" },
      ],
    ]);

    // A card fixed between the attempts instead: the payment clears dunning
    // and carries the plan and the MRR it kept.
    const other = await payingCustomer();
    const otherSub = unique("sub");
    const otherObject = subscription(otherSub, other.customerId, other.id, {
      planId: "pro_supporter",
      unitAmount: 1000,
    });
    live.set(otherSub, otherObject);
    await deliver(unique("evt"), "customer.subscription.created", otherObject);
    await pool.query(
      "UPDATE users SET subscription_status = 'past_due' WHERE id = $1",
      [other.id],
    );
    const paidInvoice = unique("in");
    await deliver(unique("evt"), "invoice.payment_succeeded", {
      id: paidInvoice,
      customer: other.customerId,
      parent: { subscription_details: { subscription: otherSub } },
      billing_reason: "subscription_cycle",
      amount_paid: 1000,
      currency: "usd",
    });
    const status = await pool.query(
      "SELECT subscription_status FROM users WHERE id = $1",
      [other.id],
    );
    expect(status.rows[0].subscription_status).toBe("active");
    expect(await ledger("stripe_invoice_id", paidInvoice)).toEqual([
      expect.objectContaining({
        kind: "payment_succeeded",
        user_id: other.id,
        plan: "pro_supporter",
        amount_cents: 1000,
        mrr_cents: 1000,
        detail: { billingReason: "subscription_cycle" },
      }),
    ]);
  });

  it("records a payment no account claims as unmatched", async () => {
    const invoiceId = unique("in");
    await deliver(unique("evt"), "invoice.payment_succeeded", {
      id: invoiceId,
      customer: unique("cus"),
      amount_paid: 900,
      currency: "usd",
    });
    expect(await ledger("stripe_invoice_id", invoiceId)).toEqual([
      expect.objectContaining({
        kind: "unmatched_payment",
        user_id: null,
        amount_cents: 900,
      }),
    ]);
  });

  it("records two partial refunds of one charge as what each added", async () => {
    const chargeId = unique("ch");
    const charge = {
      id: chargeId,
      customer: unique("cus"),
      payment_intent: unique("pi"),
      amount: 2000,
      refunded: false,
      currency: "usd",
    };
    await deliver(
      unique("evt"),
      "charge.refunded",
      { ...charge, amount_refunded: 500 },
      { previous_attributes: { amount_refunded: 0 } },
    );
    await deliver(
      unique("evt"),
      "charge.refunded",
      { ...charge, amount_refunded: 800 },
      { previous_attributes: { amount_refunded: 500 } },
    );

    const rows = await ledger("stripe_charge_id", chargeId);
    expect(rows.map((r) => [r.kind, r.amount_cents])).toEqual([
      ["refund", -500],
      ["refund", -300],
    ]);
  });

  it("records a dispute opening, alerts an admin, and records its close", async () => {
    const chargeId = unique("ch");
    const dispute = {
      id: unique("dp"),
      charge: chargeId,
      payment_intent: null,
      amount: 1000,
      currency: "usd",
      reason: "fraudulent",
      evidence_details: { due_by: 1_800_900_000 },
    };
    await deliver(unique("evt"), "charge.dispute.created", dispute);
    await deliver(unique("evt"), "charge.dispute.closed", {
      ...dispute,
      status: "lost",
    });

    const rows = await ledger("stripe_charge_id", chargeId);
    expect(rows.map((r) => [r.kind, r.detail])).toEqual([
      [
        "dispute_opened",
        {
          reason: "fraudulent",
          dueBy: new Date(1_800_900_000 * 1000).toISOString(),
        },
      ],
      ["dispute_closed", { status: "lost", reason: "fraudulent" }],
    ]);
    expect(alerts.map((a) => a.event)).toContain("stripe_dispute_opened");
  });
});
