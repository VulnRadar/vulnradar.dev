import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A plan switch during a trial (TR7): the trial end stays where it was and
 * nothing is invoiced, whichever way the switch goes. The pool and Stripe are
 * faked; the existing-subscription branch of createSubscription is the real
 * code.
 */

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth/auth", () => ({ getSession: () => mockGetSession() }));
vi.mock("server-only", () => ({}));

const stripe = {
  subscriptions: { create: vi.fn(), retrieve: vi.fn(), update: vi.fn() },
  customers: { create: vi.fn(), retrieve: vi.fn() },
};
vi.mock("@/lib/billing/stripe", () => ({ getStripe: () => stripe }));

vi.mock("@/lib/billing/stripe-catalog", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/billing/stripe-catalog")>()),
  getOrCreateStripePriceId: async () => "price_new",
}));
vi.mock("@/lib/referrals/discount", () => ({
  referralDiscountFor: async () => null,
}));

const { createSubscription } = await import("@/app/actions/stripe");

function trialingSubscription(productId: string, interval: "month" | "year") {
  return {
    id: "sub_trial",
    status: "trialing",
    trial_end: 1_800_000_000,
    items: {
      data: [
        {
          id: "si_trial",
          price: {
            id: "price_old",
            metadata: { vulnradar_id: productId },
            recurring: { interval, interval_count: 1 },
          },
        },
      ],
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ userId: 7, role: "user" });
  mockQuery.mockResolvedValue({
    rows: [
      {
        email: "user@example.com",
        name: "User",
        stripe_customer_id: "cus_1",
        stripe_subscription_id: "sub_trial",
        subscription_status: "trialing",
      },
    ],
  });
  stripe.customers.retrieve.mockResolvedValue({ id: "cus_1", deleted: false });
  stripe.subscriptions.update.mockResolvedValue({ id: "sub_trial" });
});

describe("createSubscription while trialing", () => {
  it.each([
    [
      "an upgrade",
      "core_supporter_monthly",
      "month",
      "elite_supporter_monthly",
    ],
    [
      "a downgrade",
      "elite_supporter_monthly",
      "month",
      "core_supporter_monthly",
    ],
    [
      "a change of period",
      "pro_supporter_monthly",
      "month",
      "pro_supporter_yearly",
    ],
  ] as const)(
    "keeps the trial end and invoices nothing on %s",
    async (_label, from, interval, to) => {
      stripe.subscriptions.retrieve.mockResolvedValue(
        trialingSubscription(from, interval),
      );

      await expect(createSubscription(to)).resolves.toEqual({
        kind: "switched",
        subscriptionId: "sub_trial",
      });

      expect(stripe.subscriptions.update).toHaveBeenCalledTimes(1);
      const [id, params] = stripe.subscriptions.update.mock.calls[0];
      expect(id).toBe("sub_trial");
      expect(params).toMatchObject({
        items: [{ id: "si_trial", price: "price_new" }],
        proration_behavior: "none",
        cancel_at_period_end: false,
        metadata: expect.objectContaining({ productId: to, userId: "7" }),
      });
      expect(params).not.toHaveProperty("trial_end");
      expect(params).not.toHaveProperty("payment_behavior");
      expect(stripe.subscriptions.create).not.toHaveBeenCalled();
    },
  );
});
