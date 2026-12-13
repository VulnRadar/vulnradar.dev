import { describe, it, expect, vi } from "vitest";
import type Stripe from "stripe";
import fixture from "@/tests/fixtures/billing/stripe-subscriptions-list.json";

vi.mock("server-only", () => ({}));
const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const {
  compareWithStripe,
  listStripeSubscriptions,
  reconcileWithStripe,
  toStripeFact,
  RECONCILE_MAX_PAGES,
  RECONCILE_TIMEOUT_MS,
} = await import("@/lib/admin/revenue/reconcile");

type Sub = Stripe.Subscription;
const subs = fixture.stripe.data as unknown as Sub[];
const planOf = (s: Sub) =>
  s.items.data[0].price.metadata.vulnradar_id.replace(/_(monthly|yearly)$/, "");
const meta = {
  checkedAt: new Date("2026-10-31T12:00:00Z"),
  stripeMode: "test" as const,
  truncated: false,
};

describe("compareWithStripe (F4)", () => {
  const result = compareWithStripe(
    subs.map((s) => toStripeFact(s, planOf(s))),
    fixture.local,
    meta,
  );
  const ids = (kind: string) =>
    result.drift
      .filter((d) => d.kind === kind)
      .map((d) => d.stripeSubscriptionId ?? d.stripeCustomerId);

  it("finds each kind of drift and nothing else", () => {
    expect(ids("stripe_only")).toEqual(["sub_4"]);
    expect(ids("local_only")).toEqual(["sub_5"]);
    expect(ids("status_mismatch")).toEqual(["sub_2"]);
    expect(ids("amount_mismatch")).toEqual(["sub_3"]);
    expect(ids("plan_mismatch")).toEqual([]);
    expect(result.driftTotal).toBe(4);
  });

  it("says what each side holds", () => {
    expect(result.drift.find((d) => d.kind === "status_mismatch")).toEqual({
      kind: "status_mismatch",
      stripeSubscriptionId: "sub_2",
      stripeCustomerId: "cus_2",
      userId: 2,
      stripe: "past_due",
      local: "active",
    });
    expect(
      result.drift.find((d) => d.kind === "amount_mismatch"),
    ).toMatchObject({ userId: 3, stripe: "400", local: "500" });
    expect(result.drift.find((d) => d.kind === "local_only")).toMatchObject({
      userId: 5,
      stripeCustomerId: "cus_5",
      stripe: null,
    });
  });

  it("totals Stripe's MRR from active and past-due subscriptions, a yearly one at a twelfth", () => {
    expect(result.stripeMrrCents).toBe(2400);
    expect(result.localMrrCents).toBe(2500);
    expect(result.subscriptionsChecked).toBe(5);
  });

  it("reads an active subscription set to cancel at period end as canceling", () => {
    const sub = { ...subs[0], cancel_at_period_end: true } as Sub;
    const local = [{ ...fixture.local[0], subscription_status: "canceling" }];
    expect(
      compareWithStripe([toStripeFact(sub, "core_supporter")], local, meta)
        .drift,
    ).toEqual([]);
    expect(
      compareWithStripe(
        [toStripeFact(sub, "core_supporter")],
        [fixture.local[0]],
        meta,
      ).drift,
    ).toEqual([
      expect.objectContaining({ kind: "status_mismatch", stripe: "canceling" }),
    ]);
  });

  it("matches by customer when the account names an old subscription", () => {
    const local = [{ ...fixture.local[0], stripeSubscriptionId: "sub_gone" }];
    const r = compareWithStripe(
      [toStripeFact(subs[0], "core_supporter")],
      local,
      meta,
    );
    expect(r.drift).toEqual([]);
  });

  it("reports a plan the price names that the account does not hold", () => {
    const local = [{ ...fixture.local[0], plan: "elite_supporter" }];
    const r = compareWithStripe(
      [toStripeFact(subs[0], "core_supporter")],
      local,
      meta,
    );
    expect(r.drift).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "plan_mismatch",
          stripe: "core_supporter",
          local: "elite_supporter",
        }),
      ]),
    );
  });

  it("returns at most 50 rows and the full count", () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      toStripeFact(
        { ...subs[3], id: `sub_x${i}`, customer: `cus_x${i}` } as Sub,
        null,
      ),
    );
    const r = compareWithStripe(many, [], meta);
    expect(r.drift).toHaveLength(50);
    expect(r.driftTotal).toBe(60);
  });
});

describe("listStripeSubscriptions", () => {
  it("pages with starting_after, a timeout on every call, and stops at five pages", async () => {
    const list = vi.fn(
      async (params: { starting_after?: string }, _options?: unknown) => ({
        data: [{ id: `sub_after_${params.starting_after ?? "start"}` }],
        has_more: true,
      }),
    );
    const stripe = { subscriptions: { list } } as unknown as Stripe;

    const { subscriptions, truncated } = await listStripeSubscriptions(stripe);

    expect(list).toHaveBeenCalledTimes(RECONCILE_MAX_PAGES);
    expect(truncated).toBe(true);
    expect(subscriptions).toHaveLength(RECONCILE_MAX_PAGES);
    expect(list.mock.calls[1][0]).toMatchObject({
      status: "all",
      limit: 100,
      starting_after: "sub_after_start",
    });
    for (const call of list.mock.calls) {
      expect(call[1]).toEqual({ timeout: RECONCILE_TIMEOUT_MS });
    }
  });

  it("stops at the last page", async () => {
    const list = vi.fn(async () => fixture.stripe);
    const stripe = { subscriptions: { list } } as unknown as Stripe;

    const { subscriptions, truncated } = await listStripeSubscriptions(stripe);

    expect(list).toHaveBeenCalledTimes(1);
    expect(truncated).toBe(false);
    expect(subscriptions).toHaveLength(5);
  });
});

describe("reconcileWithStripe", () => {
  it("lists without an expand Stripe refuses and reads each product once, with the timeout", async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    const sub = (id: string, product: string) =>
      ({
        id,
        customer: `cus_${id}`,
        status: "active",
        cancel_at_period_end: false,
        metadata: {},
        items: {
          data: [
            {
              price: {
                unit_amount: 500,
                recurring: { interval: "month", interval_count: 1 },
                metadata: {},
                product,
              },
            },
          ],
        },
      }) as unknown as Sub;
    const list = vi.fn(async () => ({
      data: [sub("a", "prod_1"), sub("b", "prod_1"), sub("c", "prod_gone")],
      has_more: false,
    }));
    const retrieve = vi.fn(async (id: string) => {
      if (id === "prod_gone") throw new Error("timeout");
      return { id, metadata: { vulnradar_id: "core_supporter_monthly" } };
    });
    const stripe = {
      subscriptions: { list },
      products: { retrieve },
    } as unknown as Stripe;

    const result = await reconcileWithStripe(stripe, "test");

    // Five segments (data.items.data.price.product) is past Stripe's limit of four.
    for (const call of list.mock.calls as unknown[][]) {
      expect(call[0]).not.toHaveProperty("expand");
    }
    expect(retrieve.mock.calls).toEqual([
      ["prod_1", undefined, { timeout: RECONCILE_TIMEOUT_MS }],
      ["prod_gone", undefined, { timeout: RECONCILE_TIMEOUT_MS }],
    ]);
    expect(result.subscriptionsChecked).toBe(3);
    expect(result.stripeMrrCents).toBe(1500);
  });
});
