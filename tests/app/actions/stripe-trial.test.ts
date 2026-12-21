import { beforeEach, describe, expect, it, vi } from "vitest";
import { BILLING } from "@/tests/_helpers/billing";

/**
 * The trial actions and a plan switch during a trial (TR7). The actions only
 * add the session: the user comes from it, never from the client, and an
 * impersonation session is refused before anything reaches Stripe. A switch
 * keeps the trial end and invoices nothing, whichever way it goes. The pool,
 * Stripe and lib/billing/trial-subscription are faked; the existing
 * subscription branch of createSubscription is the real code.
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
const coupon = vi.hoisted(() => ({ trial: vi.fn() }));
vi.mock("@/lib/billing/referral-coupon", () => ({
  getOrCreateReferralTrialCoupon: coupon.trial,
}));
vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: async (key: string) =>
    key === "REFERRAL_DISCOUNT_PERCENT" ? 20 : undefined,
}));

const trial = vi.hoisted(() => ({ setupTrial: vi.fn(), startTrial: vi.fn() }));
vi.mock("@/lib/billing/trial-subscription", () => trial);

const { createSubscription, createTrialSetup, startTrialCheckout } =
  await import("@/app/actions/stripe");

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
      expect(params).not.toHaveProperty("discounts");
      expect(stripe.subscriptions.create).not.toHaveBeenCalled();
    },
  );

  it("moves a referee's unspent trial coupon to the new plan's amount", async () => {
    stripe.subscriptions.retrieve.mockResolvedValue({
      ...trialingSubscription("elite_supporter_yearly", "year"),
      metadata: { referral_id: "41" },
    });
    coupon.trial.mockResolvedValue({
      couponId: "vr_referral_trial_core_supporter_100",
      amountCents: 100,
    });

    await createSubscription("core_supporter_monthly");

    expect(coupon.trial).toHaveBeenCalledWith(
      stripe,
      expect.objectContaining({ id: "core_supporter" }),
      20,
    );
    expect(stripe.subscriptions.update.mock.calls[0][1]).toMatchObject({
      discounts: [{ coupon: "vr_referral_trial_core_supporter_100" }],
      proration_behavior: "none",
    });
  });
});

describe("trial actions", () => {
  it("take the user from the session", async () => {
    trial.setupTrial.mockResolvedValue({ ok: true, clientSecret: "s" });
    await createTrialSetup("pro_supporter_monthly", BILLING);
    expect(trial.setupTrial).toHaveBeenCalledWith(
      7,
      "pro_supporter_monthly",
      BILLING,
    );

    trial.startTrial.mockResolvedValue({ ok: false, reason: "used_card" });
    await startTrialCheckout("pro_supporter_monthly", "seti_1");
    expect(trial.startTrial).toHaveBeenCalledWith(
      7,
      "pro_supporter_monthly",
      "seti_1",
    );
  });

  it("refuse an impersonation session before anything reaches Stripe", async () => {
    mockGetSession.mockResolvedValue({ userId: 7, impersonatedBy: 1 });
    await expect(
      createTrialSetup("pro_supporter_monthly", BILLING),
    ).rejects.toThrow(/impersonation/);
    await expect(
      startTrialCheckout("pro_supporter_monthly", "seti_1"),
    ).rejects.toThrow(/impersonation/);
    expect(trial.setupTrial).not.toHaveBeenCalled();
    expect(trial.startTrial).not.toHaveBeenCalled();
  });

  it("refuse a signed-out caller", async () => {
    mockGetSession.mockResolvedValue(null);
    await expect(
      createTrialSetup("pro_supporter_monthly", BILLING),
    ).rejects.toThrow(/logged in/);
    await expect(
      startTrialCheckout("pro_supporter_monthly", "seti_1"),
    ).rejects.toThrow(/logged in/);
  });

  it("write the plan right away once the trial started", async () => {
    trial.startTrial.mockResolvedValue({
      ok: true,
      subscriptionId: "sub_trial",
      trialEnd: 1_800_000_000,
    });
    stripe.subscriptions.retrieve.mockResolvedValue({
      ...trialingSubscription("pro_supporter_monthly", "month"),
      customer: "cus_1",
      metadata: { userId: "7", productId: "pro_supporter_monthly" },
    });
    await expect(
      startTrialCheckout("pro_supporter_monthly", "seti_1"),
    ).resolves.toMatchObject({ ok: true });
    const write = mockQuery.mock.calls.find(([sql]) =>
      /UPDATE users SET\s+plan = \$1/.test(sql),
    );
    expect(write?.[1]).toEqual(
      expect.arrayContaining(["pro_supporter", "sub_trial", "trialing"]),
    );
  });
});
