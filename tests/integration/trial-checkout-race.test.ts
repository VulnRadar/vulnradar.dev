import { beforeAll, beforeEach, afterAll, expect, it, vi } from "vitest";
import pool from "@/lib/database/db";
import {
  clearSettings,
  createUser,
  describeIntegration,
  setSettings,
  unique,
} from "./_db";

/**
 * Two trial starts at the same moment (TR1, TR3). Both pass the eligibility
 * read, because neither has claimed yet; what has to stop the second is the
 * claim's unique index, and only Postgres can show that it does. Stripe is
 * faked and counts the subscriptions it was asked to create.
 */

vi.mock("server-only", () => ({}));
vi.mock("@/lib/config/constants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config/constants")>()),
  BILLING_ENABLED: true,
}));
vi.mock("@/lib/billing/stripe-catalog", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/billing/stripe-catalog")>()),
  getOrCreateStripePriceId: async () => "price_trial_race",
}));

const fake = vi.hoisted(() => {
  const intents = new Map<string, Record<string, unknown>>();
  const created: Array<{ customer: string; key: string }> = [];
  let next = 0;
  const stripe = {
    customers: {
      retrieve: async (id: string) => ({ id, deleted: false }),
    },
    setupIntents: {
      retrieve: async (id: string) => intents.get(id),
    },
    invoices: { list: async () => ({ data: [] }) },
    subscriptions: {
      create: async (
        params: { customer: string },
        options: { idempotencyKey: string },
      ) => {
        // Let the other start reach its claim before this one is recorded.
        await new Promise((resolve) => setTimeout(resolve, 20));
        created.push({
          customer: params.customer,
          key: options.idempotencyKey,
        });
        next += 1;
        return {
          id: `sub_race_${next}`,
          status: "trialing",
          trial_end: Math.floor(Date.now() / 1000) + 7 * 86_400,
        };
      },
    },
  };
  return { intents, created, stripe };
});
vi.mock("@/lib/billing/stripe", () => ({ getStripe: () => fake.stripe }));

const { startTrial } = await import("@/lib/billing/trial-subscription");

async function eligibleAccount(): Promise<{ id: number; customer: string }> {
  const user = await createUser();
  const customer = unique("cus");
  await pool.query(
    `UPDATE users SET stripe_customer_id = $1, email_verified_at = now()
      WHERE id = $2`,
    [customer, user.id],
  );
  return { id: user.id, customer };
}

/** A SetupIntent Stripe reports as succeeded for this account and card. */
function verifiedCard(
  account: { id: number; customer: string },
  fingerprint: string,
): string {
  const id = unique("seti");
  fake.intents.set(id, {
    id,
    status: "succeeded",
    customer: account.customer,
    metadata: { userId: String(account.id) },
    payment_method: { id: unique("pm"), card: { fingerprint } },
  });
  return id;
}

async function subscriptionsFor(customers: string[]) {
  return fake.created.filter((c) => customers.includes(c.customer));
}

describeIntegration("trial checkout: concurrent starts", () => {
  beforeAll(async () => {
    await setSettings({ BILLING_ENABLED: true, TRIALS_ENABLED: true });
  });
  afterAll(() => clearSettings());
  beforeEach(() => {
    fake.created.length = 0;
  });

  it("starts one trial when the same account starts two at once", async () => {
    const account = await eligibleAccount();
    const results = await Promise.all([
      startTrial(
        account.id,
        "pro_supporter_monthly",
        verifiedCard(account, unique("fp")),
      ),
      startTrial(
        account.id,
        "core_supporter_monthly",
        verifiedCard(account, unique("fp")),
      ),
    ]);

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toMatchObject({
      reason: "used_account",
    });
    expect(await subscriptionsFor([account.customer])).toHaveLength(1);
    const { rows } = await pool.query(
      "SELECT state FROM trial_claims WHERE user_id = $1",
      [account.id],
    );
    expect(rows).toEqual([{ state: "trialing" }]);
  });

  it("starts one trial when two accounts use the same card at once", async () => {
    const a = await eligibleAccount();
    const b = await eligibleAccount();
    const card = unique("fp");
    const results = await Promise.all([
      startTrial(a.id, "pro_supporter_monthly", verifiedCard(a, card)),
      startTrial(b.id, "pro_supporter_monthly", verifiedCard(b, card)),
    ]);

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toMatchObject({ reason: "used_card" });
    expect(await subscriptionsFor([a.customer, b.customer])).toHaveLength(1);
    const { rows } = await pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM trial_claims WHERE user_id = ANY($1::int[])",
      [[a.id, b.id]],
    );
    expect(rows[0].n).toBe(1);
  });
});
