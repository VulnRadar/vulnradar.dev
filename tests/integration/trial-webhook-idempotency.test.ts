import { it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import Stripe from "stripe";
import pool from "@/lib/database/db";
import { flushAuditEvents } from "@/lib/audit/record";
import { DUE_SQL } from "@/lib/billing/trial-reminders";
import { PRODUCTS } from "@/lib/billing/catalog";
import { trialNoticeFor } from "@/lib/billing/trial-offer";
import {
  describeIntegration,
  createUser,
  unique,
  setSettings,
  clearSettings,
} from "./_db";

/**
 * The trial ledger moved by the real Stripe webhook route against a real
 * PostgreSQL: created, updated (converted and canceled), deleted and
 * trial_will_end, each delivered twice in a row and twice at once, move the
 * claim once and leave one audit row. A faked pool cannot settle this: the
 * moves are conditional UPDATEs whose WHERE is the whole guarantee, and the
 * concurrent deliveries race for the same row and the same event claim.
 *
 * Also the reminder's selection, run as written against the boot schema.
 *
 * Stripe's API is faked (the signature stays real), and so are email and the
 * admin alert channel.
 */

vi.mock("server-only", () => ({}));

const live = vi.hoisted(() => new Map<string, Record<string, unknown>>());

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
    },
    customers: { retrieve: async () => ({ email: null }) },
    products: { retrieve: async () => ({ metadata: {} }) },
  }),
}));

vi.mock("@/lib/email/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email/email")>()),
  sendEmail: async () => undefined,
}));

vi.mock("@/lib/admin/alert-webhook", () => ({
  sendAdminAlert: async () => ({ delivered: false, reason: "test" }),
}));

const { POST } = await import("@/app/api/v3/webhooks/stripe/route");

const realWebhooks = new Stripe("sk_test_fake_key_for_signature_tests_only")
  .webhooks;
const SECRET = "whsec_integration_trials";
const originalSecret = process.env.STRIPE_WEBHOOK_SECRET;

let clock = 1_800_000_000;

function deliver(id: string, type: string, object: Record<string, unknown>) {
  clock += 60;
  const payload = JSON.stringify({
    id,
    type,
    created: clock,
    data: { object },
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

/** Twice at once, then once more: three deliveries of one event. */
async function deliverRepeatedly(
  id: string,
  type: string,
  object: Record<string, unknown>,
) {
  const both = await Promise.all([
    deliver(id, type, object),
    deliver(id, type, object),
  ]);
  const again = await deliver(id, type, object);
  for (const res of [...both, again]) expect(res.status).toBe(200);
}

const hash = () => randomBytes(32).toString("hex");

async function trialingMember() {
  const user = await createUser();
  const customerId = unique("cus");
  await pool.query("UPDATE users SET stripe_customer_id = $1 WHERE id = $2", [
    customerId,
    user.id,
  ]);
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO trial_claims
       (user_id, email_hash, card_fp_hash, plan, billing_interval, state)
     VALUES ($1, $2, $3, 'pro_supporter', 'month', 'claimed')
     RETURNING id`,
    [user.id, hash(), hash()],
  );
  const subId = unique("sub");
  const start = clock;
  const sub = (over: Record<string, unknown> = {}) => ({
    id: subId,
    customer: customerId,
    status: "trialing",
    cancel_at_period_end: false,
    trial_start: start,
    trial_end: start + 7 * 86_400,
    metadata: {
      userId: String(user.id),
      planId: "pro_supporter",
      trialClaimId: rows[0].id,
    },
    items: {
      data: [
        {
          quantity: 1,
          current_period_end: start + 7 * 86_400,
          price: {
            unit_amount: 1000,
            recurring: { interval: "month", interval_count: 1 },
          },
        },
      ],
    },
    ...over,
  });
  return { user, claimId: Number(rows[0].id), subId, sub };
}

async function claimRow(id: number) {
  const { rows } = await pool.query<{
    state: string;
    stripe_subscription_id: string | null;
    trial_end: Date | null;
    converted_at: Date | null;
    canceled_at: Date | null;
  }>(
    `SELECT state, stripe_subscription_id, trial_end, converted_at, canceled_at
       FROM trial_claims WHERE id = $1`,
    [id],
  );
  return rows[0];
}

async function auditCount(action: string, userId: number): Promise<number> {
  await flushAuditEvents();
  const { rows } = await pool.query<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM admin_audit_log
      WHERE action = $1 AND target_user_id = $2`,
    [action, userId],
  );
  return rows[0].n;
}

describeIntegration("Stripe webhook: the trial ledger", () => {
  beforeAll(() => {
    process.env.STRIPE_WEBHOOK_SECRET = SECRET;
  });

  afterAll(() => {
    if (originalSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = originalSecret;
  });

  beforeEach(() => {
    live.clear();
  });

  it("starts, converts, and writes one row for each, however often Stripe delivers", async () => {
    const t = await trialingMember();
    live.set(t.subId, t.sub());

    await deliverRepeatedly(
      unique("evt"),
      "customer.subscription.created",
      t.sub(),
    );
    const started = await claimRow(t.claimId);
    expect(started.state).toBe("trialing");
    expect(started.stripe_subscription_id).toBe(t.subId);
    expect(started.trial_end).toEqual(
      new Date((t.sub().trial_end as number) * 1000),
    );
    expect(await auditCount("billing.trial_started", t.user.id)).toBe(1);

    live.set(t.subId, t.sub({ status: "active" }));
    await deliverRepeatedly(
      unique("evt"),
      "customer.subscription.updated",
      t.sub({ status: "active" }),
    );
    const converted = await claimRow(t.claimId);
    expect(converted.state).toBe("converted");
    expect(converted.converted_at).not.toBeNull();
    expect(await auditCount("billing.trial_converted", t.user.id)).toBe(1);

    // A paid plan ending later is not a trial ending.
    live.set(t.subId, t.sub({ status: "canceled" }));
    await deliverRepeatedly(
      unique("evt"),
      "customer.subscription.deleted",
      t.sub({ status: "canceled" }),
    );
    expect((await claimRow(t.claimId)).state).toBe("converted");
    expect(await auditCount("billing.trial_ended", t.user.id)).toBe(0);
  });

  it("moves the claim to the plan a trial was switched to, and the conversion names it", async () => {
    const t = await trialingMember();
    live.set(t.subId, t.sub());
    await deliver(unique("evt"), "customer.subscription.created", t.sub());

    const switched = (over: Record<string, unknown> = {}) => {
      const s = t.sub(over);
      return {
        ...s,
        metadata: { ...(s.metadata as object), planId: "core_supporter" },
        items: {
          data: [
            {
              ...(s.items as { data: object[] }).data[0],
              price: {
                unit_amount: 5000,
                recurring: { interval: "year", interval_count: 1 },
              },
            },
          ],
        },
      };
    };
    live.set(t.subId, switched());
    await deliverRepeatedly(
      unique("evt"),
      "customer.subscription.updated",
      switched(),
    );
    const { rows } = await pool.query<{
      plan: string;
      billing_interval: string;
      state: string;
    }>("SELECT plan, billing_interval, state FROM trial_claims WHERE id = $1", [
      t.claimId,
    ]);
    expect(rows[0]).toEqual({
      plan: "core_supporter",
      billing_interval: "year",
      state: "trialing",
    });

    // What the dashboard says it will charge is the plan it was switched to,
    // less the referral discount the trial coupon carries.
    await setSettings({
      BILLING_ENABLED: true,
      REFERRALS_ENABLED: true,
      REFERRAL_DISCOUNT_PERCENT: 50,
    });
    await pool.query(
      `INSERT INTO referrals
         (referee_user_id, referee_email_hash, code, state, source)
       VALUES ($1, $2, 'SWITCHED', 'signed_up', 'link')`,
      [t.user.id, hash()],
    );
    await pool.query(
      `UPDATE trial_claims SET trial_end = NOW() + interval '1 day'
        WHERE id = $1`,
      [t.claimId],
    );
    const yearly = PRODUCTS.find(
      (p) => p.planId === "core_supporter" && p.interval === "year",
    )!;
    const notice = await trialNoticeFor(t.user.id);
    expect(notice).toMatchObject({ planName: "Core", interval: "year" });
    expect(notice?.amountCents).toBe(yearly.priceInCents - 250);
    await clearSettings();
    live.set(t.subId, switched({ status: "active" }));
    await deliver(
      unique("evt"),
      "customer.subscription.updated",
      switched({ status: "active" }),
    );
    await flushAuditEvents();
    const audit = await pool.query<{ metadata: { plan: string } }>(
      `SELECT metadata FROM admin_audit_log
        WHERE action = 'billing.trial_converted' AND target_user_id = $1`,
      [t.user.id],
    );
    expect(audit.rows[0]?.metadata.plan).toBe("core_supporter");
  });

  it("cancels once, returns to trialing, and ends once when the trial runs out unpaid", async () => {
    const t = await trialingMember();
    live.set(t.subId, t.sub());
    await deliver(unique("evt"), "customer.subscription.created", t.sub());

    live.set(t.subId, t.sub({ cancel_at_period_end: true }));
    await deliverRepeatedly(
      unique("evt"),
      "customer.subscription.updated",
      t.sub({ cancel_at_period_end: true }),
    );
    const canceled = await claimRow(t.claimId);
    expect(canceled.state).toBe("canceled");
    expect(canceled.canceled_at).not.toBeNull();
    expect(await auditCount("billing.trial_canceled", t.user.id)).toBe(1);

    live.set(t.subId, t.sub());
    await deliverRepeatedly(
      unique("evt"),
      "customer.subscription.updated",
      t.sub(),
    );
    const resumed = await claimRow(t.claimId);
    expect(resumed.state).toBe("trialing");
    expect(resumed.canceled_at).toBeNull();

    live.set(t.subId, t.sub({ status: "canceled" }));
    await deliverRepeatedly(
      unique("evt"),
      "customer.subscription.deleted",
      t.sub({ status: "canceled" }),
    );
    expect((await claimRow(t.claimId)).state).toBe("ended");
    expect(await auditCount("billing.trial_ended", t.user.id)).toBe(1);
    expect(await auditCount("billing.trial_canceled", t.user.id)).toBe(1);
  });

  it("repairs a claim the checkout left failed with the subscription on it", async () => {
    const t = await trialingMember();
    await pool.query(
      `UPDATE trial_claims SET state = 'failed', stripe_subscription_id = $1
        WHERE id = $2`,
      [t.subId, t.claimId],
    );
    live.set(t.subId, t.sub());
    await deliverRepeatedly(
      unique("evt"),
      "customer.subscription.created",
      t.sub(),
    );
    expect((await claimRow(t.claimId)).state).toBe("trialing");
    expect(await auditCount("billing.trial_started", t.user.id)).toBe(1);
  });

  it("records trial_will_end once and moves nothing", async () => {
    const t = await trialingMember();
    live.set(t.subId, t.sub());
    await deliver(unique("evt"), "customer.subscription.created", t.sub());
    const before = await claimRow(t.claimId);

    const id = unique("evt");
    await deliverRepeatedly(
      id,
      "customer.subscription.trial_will_end",
      t.sub(),
    );

    expect(await claimRow(t.claimId)).toEqual(before);
    const { rows } = await pool.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM processed_stripe_events WHERE event_id = $1`,
      [id],
    );
    expect(rows[0].n).toBe(1);
  });

  it("selects for a reminder only a trial still running inside the window and not yet claimed", async () => {
    const hours = 48;
    const due = await trialingMember();
    const canceled = await trialingMember();
    const later = await trialingMember();
    const ended = await trialingMember();
    const set = (id: number, sub: string, state: string, endsIn: string) =>
      pool.query(
        `UPDATE trial_claims
            SET state = $3, stripe_subscription_id = $2,
                trial_end = NOW() + $4::interval
          WHERE id = $1`,
        [id, sub, state, endsIn],
      );
    await set(due.claimId, due.subId, "trialing", "24 hours");
    await set(canceled.claimId, canceled.subId, "canceled", "24 hours");
    await set(later.claimId, later.subId, "trialing", "5 days");
    await set(ended.claimId, ended.subId, "trialing", "-1 hour");

    const pick = async () =>
      (await pool.query<{ id: string }>(DUE_SQL, [hours, 500])).rows.map((r) =>
        Number(r.id),
      );
    const ours = [due, canceled, later, ended].map((t) => t.claimId);
    expect((await pick()).filter((id) => ours.includes(id))).toEqual([
      due.claimId,
    ]);

    await pool.query(
      `INSERT INTO lifecycle_emails (user_id, kind, subject_key)
       VALUES ($1, 'trial_ending', $2)`,
      [due.user.id, due.subId],
    );
    expect((await pick()).filter((id) => ours.includes(id))).toEqual([]);
  });
});
