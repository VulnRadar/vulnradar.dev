import { describe, it, expect, beforeEach, vi } from "vitest";
import { BILLING } from "@/tests/_helpers/billing";

/**
 * app/actions/stripe.ts's createSubscription() is mocked at the network/
 * database boundary: the pg pool and the Stripe SDK client returned by
 * getStripe(). Everything else (the plan lookup, the existing-subscription
 * branch) is the real code.
 */

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth/auth", () => ({
  getSession: () => mockGetSession(),
}));

const mockSubscriptionsCreate = vi.fn();
const mockSubscriptionsRetrieve = vi.fn();
const mockSubscriptionsUpdate = vi.fn();
const mockCustomersCreate = vi.fn();
const mockCustomersRetrieve = vi.fn();
const mockCustomersUpdate = vi.fn();
const mockPaymentIntentsCreate = vi.fn();
const mockPaymentIntentsRetrieve = vi.fn();
const mockBillingPortalSessionsCreate = vi.fn();

const mockGetStripe = vi.fn();
vi.mock("@/lib/billing/stripe", () => ({
  getStripe: () => mockGetStripe(),
}));

// A Next bundler marker that throws outside a server build.
vi.mock("server-only", () => ({}));

// Only the price lookup is faked (it would reach Stripe's search API). Which
// plan a live subscription is on is read by the real resolver, so the
// upgrade-or-downgrade decision below runs against the code that ships.
const mockGetOrCreateStripePriceId = vi.fn();
vi.mock("@/lib/billing/stripe-catalog", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/billing/stripe-catalog")>()),
  getOrCreateStripePriceId: (...args: unknown[]) =>
    mockGetOrCreateStripePriceId(...args),
}));

// No account here signed up through a referral; stripe-referral.test.ts
// covers the ones that did.
vi.mock("@/lib/referrals/discount", () => ({
  referralDiscountFor: async () => null,
}));

const mockCreditAiCreditPurchase = vi.fn();
const mockGetAiCreditBalance = vi.fn();
vi.mock("@/lib/billing/ai-usage", () => ({
  creditAiCreditPurchase: (...args: unknown[]) =>
    mockCreditAiCreditPurchase(...args),
  getAiCreditBalance: (...args: unknown[]) => mockGetAiCreditBalance(...args),
}));

const mockCreditGithubCreditPurchase = vi.fn();
const mockGetGithubCreditBalance = vi.fn();
vi.mock("@/lib/billing/github-review-usage", () => ({
  creditGithubCreditPurchase: (...args: unknown[]) =>
    mockCreditGithubCreditPurchase(...args),
  getGithubCreditBalance: (...args: unknown[]) =>
    mockGetGithubCreditBalance(...args),
}));

const mockCreditBrowserbaseCreditPurchase = vi.fn();
const mockGetBrowserbaseCreditBalanceSeconds = vi.fn();
vi.mock("@/lib/billing/browserbase-usage", () => ({
  creditBrowserbaseCreditPurchase: (...args: unknown[]) =>
    mockCreditBrowserbaseCreditPurchase(...args),
  getBrowserbaseCreditBalanceSeconds: (...args: unknown[]) =>
    mockGetBrowserbaseCreditBalanceSeconds(...args),
}));

const {
  createSubscription,
  confirmSubscription,
  createAiCreditPaymentIntent,
  confirmAiCreditPurchase,
  createBillingPortalSession,
  createGithubCreditPaymentIntent,
  confirmGithubCreditPurchase,
  createBrowserbaseCreditPaymentIntent,
  confirmBrowserbaseCreditPurchase,
} = await import("@/app/actions/stripe");

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSession.mockReset();
  mockSubscriptionsCreate.mockReset();
  mockSubscriptionsRetrieve.mockReset();
  mockSubscriptionsUpdate.mockReset();
  mockCustomersCreate.mockReset();
  mockCustomersRetrieve.mockReset();
  mockCustomersUpdate.mockReset();
  mockPaymentIntentsCreate.mockReset();
  mockPaymentIntentsRetrieve.mockReset();
  mockBillingPortalSessionsCreate.mockReset();
  mockGetOrCreateStripePriceId.mockReset();
  mockCreditAiCreditPurchase.mockReset();
  mockGetAiCreditBalance.mockReset();
  mockCreditGithubCreditPurchase.mockReset();
  mockGetGithubCreditBalance.mockReset();
  mockCreditBrowserbaseCreditPurchase.mockReset();
  mockGetBrowserbaseCreditBalanceSeconds.mockReset();

  mockGetSession.mockResolvedValue({ userId: 7 });
  mockGetStripe.mockReturnValue({
    subscriptions: {
      create: mockSubscriptionsCreate,
      retrieve: mockSubscriptionsRetrieve,
      update: mockSubscriptionsUpdate,
    },
    customers: {
      create: mockCustomersCreate,
      retrieve: mockCustomersRetrieve,
      update: mockCustomersUpdate,
    },
    paymentIntents: {
      create: mockPaymentIntentsCreate,
      retrieve: mockPaymentIntentsRetrieve,
    },
    billingPortal: { sessions: { create: mockBillingPortalSessionsCreate } },
  });
  mockGetOrCreateStripePriceId.mockResolvedValue("price_new");
  mockCreditAiCreditPurchase.mockResolvedValue({ credited: true });
  mockGetAiCreditBalance.mockResolvedValue(0);
  mockCreditGithubCreditPurchase.mockResolvedValue({ credited: true });
  mockGetGithubCreditBalance.mockResolvedValue(0);
  mockCreditBrowserbaseCreditPurchase.mockResolvedValue({ credited: true });
  mockGetBrowserbaseCreditBalanceSeconds.mockResolvedValue(0);
  // Default: the stored stripe_customer_id (cus_1 in every fixture below)
  // still resolves, matching the common case. The one test that exercises
  // a stale id overrides this.
  mockCustomersRetrieve.mockResolvedValue({ id: "cus_1", deleted: false });
});

/** A users row with a live subscription that a plan change switches in place. */
const switchableUser = {
  email: "user@example.com",
  name: "User",
  stripe_customer_id: "cus_1",
  stripe_subscription_id: "sub_existing",
  subscription_status: "active",
};

/** An active subscription billing the catalog price for `productId`. */
function liveSubscription(productId: string, interval: "month" | "year") {
  return {
    id: "sub_existing",
    status: "active",
    items: {
      data: [
        {
          id: "si_existing",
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

describe("createSubscription", () => {
  it("rejects when there is no logged-in session", async () => {
    mockGetSession.mockResolvedValueOnce(null);
    await expect(
      createSubscription("core_supporter_monthly", BILLING),
    ).rejects.toThrow(/logged in/i);
  });

  it("rejects an unknown product id", async () => {
    await expect(
      createSubscription("not_a_real_plan", BILLING),
    ).rejects.toThrow(/not found/i);
  });

  it("rejects a staff account trying to buy a plan below their granted Pro Supporter floor", async () => {
    // Staff (lib/billing/staff-plan.ts) already hold a real, granted
    // pro_supporter floor on promotion -- checked server-side, not just
    // hidden in the pricing/checkout UI, since a staff member could
    // otherwise call this action directly and self-downgrade below it.
    mockGetSession.mockResolvedValueOnce({ userId: 7, role: "admin" });
    await expect(
      createSubscription("core_supporter_monthly", BILLING),
    ).rejects.toThrow(/staff/i);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("allows a staff account to buy Elite Supporter for real -- that's a genuine purchase on top of their floor", async () => {
    mockGetSession.mockResolvedValueOnce({ userId: 7, role: "admin" });
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          email: "staff@example.com",
          name: "Staff",
          stripe_customer_id: "cus_1",
          stripe_subscription_id: null,
          subscription_status: null,
        },
      ],
    });
    mockSubscriptionsCreate.mockResolvedValue({
      id: "sub_new",
      latest_invoice: {
        confirmation_secret: { client_secret: "secret_abc" },
      },
    });

    await expect(
      createSubscription("elite_supporter_monthly", BILLING),
    ).resolves.toMatchObject({ kind: "new" });
  });

  it("moves a staff account to a plan at/below their floor in the DB, with no Stripe subscription", async () => {
    // The pricing-page bug: a staff member's granted floor is comped (no
    // Stripe customer/subscription), so a plan change to that floor or below
    // must update users.plan directly, never open a Stripe checkout that
    // would charge them for a tier their role already grants for free.
    mockGetSession.mockResolvedValueOnce({ userId: 7, role: "moderator" });
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          email: "staff@example.com",
          name: "Staff",
          stripe_customer_id: "cus_1",
          stripe_subscription_id: null,
          subscription_status: null,
        },
      ],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // UPDATE users SET plan
    mockQuery.mockResolvedValueOnce({ rows: [{ pre_staff_plan: null }] }); // syncPreStaffPlan read

    await expect(
      createSubscription("pro_supporter_monthly", BILLING),
    ).resolves.toEqual({
      kind: "db_updated",
      plan: "pro_supporter",
    });
    // No Stripe subscription was created.
    expect(mockSubscriptionsCreate).not.toHaveBeenCalled();
  });

  it("moves a super_admin down from Elite to Pro in the DB, with no Stripe charge", async () => {
    // The exact reported case: a super_admin (Elite floor) sees Pro as
    // "Downgrade to Pro"; clicking it must not create a paid subscription.
    mockGetSession.mockResolvedValueOnce({ userId: 7, role: "super_admin" });
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          email: "boss@example.com",
          name: "Boss",
          stripe_customer_id: null,
          stripe_subscription_id: null,
          subscription_status: null,
        },
      ],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // UPDATE users SET plan
    mockQuery.mockResolvedValueOnce({ rows: [{ pre_staff_plan: null }] }); // syncPreStaffPlan read

    await expect(
      createSubscription("pro_supporter_monthly", BILLING),
    ).resolves.toEqual({
      kind: "db_updated",
      plan: "pro_supporter",
    });
    expect(mockSubscriptionsCreate).not.toHaveBeenCalled();
  });

  it("allows a plain user account through the staff check", async () => {
    mockGetSession.mockResolvedValueOnce({ userId: 7, role: "user" });
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          email: "user@example.com",
          name: "User",
          stripe_customer_id: "cus_1",
          stripe_subscription_id: null,
          subscription_status: null,
        },
      ],
    });
    mockSubscriptionsCreate.mockResolvedValue({
      id: "sub_new",
      latest_invoice: {
        confirmation_secret: { client_secret: "secret_abc" },
      },
    });

    await expect(
      createSubscription("core_supporter_monthly", BILLING),
    ).resolves.toMatchObject({ kind: "new" });
  });

  it("creates a brand new subscription when the user has no existing one", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          email: "user@example.com",
          name: "User",
          stripe_customer_id: "cus_1",
          stripe_subscription_id: null,
          subscription_status: null,
        },
      ],
    });
    mockSubscriptionsCreate.mockResolvedValue({
      id: "sub_new",
      latest_invoice: {
        confirmation_secret: { client_secret: "secret_abc" },
      },
    });

    const result = await createSubscription("core_supporter_monthly", BILLING);

    expect(result).toEqual({
      kind: "new",
      clientSecret: "secret_abc",
      subscriptionId: "sub_new",
    });
    expect(mockSubscriptionsCreate).toHaveBeenCalledTimes(1);
    expect(mockSubscriptionsUpdate).not.toHaveBeenCalled();
  });

  it("reuses the catalog's Stripe price instead of creating a fresh product per checkout", async () => {
    // Regression test: createSubscription() used to call stripe.prices.create()
    // with an inline product_data on every single checkout attempt, which
    // Stripe treats as "create a brand new Product" each time -- every
    // checkout click left behind a throwaway Product in the dashboard.
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          email: "user@example.com",
          name: "User",
          stripe_customer_id: "cus_1",
          stripe_subscription_id: null,
          subscription_status: null,
        },
      ],
    });
    mockSubscriptionsCreate.mockResolvedValue({
      id: "sub_new",
      latest_invoice: {
        confirmation_secret: { client_secret: "secret_abc" },
      },
    });

    await createSubscription("core_supporter_monthly", BILLING);

    expect(mockGetOrCreateStripePriceId).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ id: "core_supporter_monthly" }),
    );
    expect(mockSubscriptionsCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [{ price: "price_new" }],
      }),
    );
  });

  it("expands latest_invoice.confirmation_secret, not just latest_invoice, when creating the subscription", async () => {
    // Regression test: `expand: ["latest_invoice"]` alone turns
    // latest_invoice into a full object but leaves confirmation_secret
    // undefined -- Stripe only populates it when the nested path is
    // expanded explicitly. That silently broke every checkout ("Failed to
    // create payment intent") despite Stripe creating the subscription and
    // PaymentIntent correctly server-side.
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          email: "user@example.com",
          name: "User",
          stripe_customer_id: "cus_1",
          stripe_subscription_id: null,
          subscription_status: null,
        },
      ],
    });
    mockSubscriptionsCreate.mockResolvedValue({
      id: "sub_new",
      latest_invoice: {
        confirmation_secret: { client_secret: "secret_abc" },
      },
    });

    await createSubscription("core_supporter_monthly", BILLING);

    expect(mockSubscriptionsCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        expand: ["latest_invoice.confirmation_secret"],
      }),
    );
  });

  it("reports success when the subscription settled with nothing left to confirm", async () => {
    // A customer with a working default payment method already on file can
    // have the first invoice paid synchronously -- no confirmation_secret
    // to hand back, but the subscription is genuinely active, not failed.
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          email: "user@example.com",
          name: "User",
          stripe_customer_id: "cus_1",
          stripe_subscription_id: null,
          subscription_status: null,
        },
      ],
    });
    mockSubscriptionsCreate.mockResolvedValue({
      id: "sub_settled",
      status: "active",
      latest_invoice: { confirmation_secret: null },
    });

    const result = await createSubscription("core_supporter_monthly", BILLING);

    expect(result).toEqual({
      kind: "switched",
      subscriptionId: "sub_settled",
    });
  });

  it("still throws when there is no client secret and the subscription is genuinely incomplete", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          email: "user@example.com",
          name: "User",
          stripe_customer_id: "cus_1",
          stripe_subscription_id: null,
          subscription_status: null,
        },
      ],
    });
    mockSubscriptionsCreate.mockResolvedValue({
      id: "sub_broken",
      status: "incomplete",
      latest_invoice: { confirmation_secret: null },
    });

    await expect(
      createSubscription("core_supporter_monthly", BILLING),
    ).rejects.toThrow(/payment intent/i);
  });

  it("switches the existing active subscription in place instead of creating a second one", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          email: "user@example.com",
          name: "User",
          stripe_customer_id: "cus_1",
          stripe_subscription_id: "sub_existing",
          subscription_status: "active",
        },
      ],
    });
    mockSubscriptionsRetrieve.mockResolvedValue(
      liveSubscription("elite_supporter_monthly", "month"),
    );
    mockSubscriptionsUpdate.mockResolvedValue({ id: "sub_existing" });

    const result = await createSubscription("core_supporter_monthly", BILLING);

    expect(result).toEqual({
      kind: "switched",
      subscriptionId: "sub_existing",
    });
    expect(mockSubscriptionsCreate).not.toHaveBeenCalled();
    expect(mockSubscriptionsUpdate).toHaveBeenCalledWith(
      "sub_existing",
      expect.objectContaining({
        items: [{ id: "si_existing", price: "price_new" }],
        proration_behavior: "create_prorations",
      }),
    );
  });

  describe("a switch that costs more is invoiced at once", () => {
    // sec-money-1. Every switch used to go out with create_prorations, which
    // grants the new price now and bills the difference on the NEXT renewal
    // invoice. Upgrade mid-cycle, cancel before the renewal, and that invoice
    // never comes: the higher tier was free. A move up the ladder, or onto a
    // different billing period, is now charged when it happens, and Stripe
    // only applies it once that charge is paid.
    beforeEach(() => {
      mockQuery.mockResolvedValueOnce({ rows: [switchableUser] });
    });

    it("charges an upgrade now and keeps the old price until the charge is paid", async () => {
      mockSubscriptionsRetrieve.mockResolvedValue(
        liveSubscription("core_supporter_monthly", "month"),
      );
      mockSubscriptionsUpdate.mockResolvedValue({
        id: "sub_existing",
        pending_update: null,
      });

      const result = await createSubscription(
        "elite_supporter_monthly",
        BILLING,
      );

      expect(result).toEqual({
        kind: "switched",
        subscriptionId: "sub_existing",
      });
      const [id, params] = mockSubscriptionsUpdate.mock.calls[0];
      expect(id).toBe("sub_existing");
      expect(params).toEqual({
        items: [{ id: "si_existing", price: "price_new" }],
        proration_behavior: "always_invoice",
        payment_behavior: "pending_if_incomplete",
      });
    });

    it("writes the new plan's metadata only after the charge went through", async () => {
      mockSubscriptionsRetrieve.mockResolvedValue(
        liveSubscription("core_supporter_monthly", "month"),
      );
      mockSubscriptionsUpdate.mockResolvedValue({
        id: "sub_existing",
        pending_update: null,
      });

      await createSubscription("elite_supporter_monthly", BILLING);

      expect(mockSubscriptionsUpdate).toHaveBeenCalledTimes(2);
      expect(mockSubscriptionsUpdate.mock.calls[1]).toEqual([
        "sub_existing",
        {
          cancel_at_period_end: false,
          metadata: expect.objectContaining({
            planId: "elite_supporter",
            productId: "elite_supporter_monthly",
            userId: "7",
          }),
        },
      ]);
    });

    it("treats monthly to yearly on the same plan as a charge now too", async () => {
      mockSubscriptionsRetrieve.mockResolvedValue(
        liveSubscription("pro_supporter_monthly", "month"),
      );
      mockSubscriptionsUpdate.mockResolvedValue({
        id: "sub_existing",
        pending_update: null,
      });

      await createSubscription("pro_supporter_yearly", BILLING);

      expect(mockSubscriptionsUpdate.mock.calls[0][1]).toEqual(
        expect.objectContaining({
          proration_behavior: "always_invoice",
          payment_behavior: "pending_if_incomplete",
        }),
      );
    });

    it("charges now when the current plan cannot be read, rather than deferring a charge that may never come", async () => {
      mockSubscriptionsRetrieve.mockResolvedValue({
        id: "sub_existing",
        status: "active",
        items: { data: [{ id: "si_existing" }] },
      });
      mockSubscriptionsUpdate.mockResolvedValue({
        id: "sub_existing",
        pending_update: null,
      });

      await createSubscription("core_supporter_monthly", BILLING);

      expect(mockSubscriptionsUpdate.mock.calls[0][1]).toEqual(
        expect.objectContaining({ proration_behavior: "always_invoice" }),
      );
    });

    it("keeps a downgrade on create_prorations, credited against the next invoice", async () => {
      mockSubscriptionsRetrieve.mockResolvedValue(
        liveSubscription("elite_supporter_monthly", "month"),
      );
      mockSubscriptionsUpdate.mockResolvedValue({ id: "sub_existing" });

      await createSubscription("core_supporter_monthly", BILLING);

      expect(mockSubscriptionsUpdate).toHaveBeenCalledTimes(1);
      const [, params] = mockSubscriptionsUpdate.mock.calls[0];
      expect(params.proration_behavior).toBe("create_prorations");
      expect(params).not.toHaveProperty("payment_behavior");
    });

    // Stripe resets the billing cycle and invoices on the spot whenever the
    // interval changes, whatever proration_behavior says. Without
    // pending_if_incomplete that invoice is allowed to fail and the new price
    // applies anyway, past_due, which still grants the plan. A move onto a
    // yearly price then holds the new plan for a year before a renewal comes
    // round for the two-strike rule to count, so a lower plan is no
    // exception.
    it.each([
      [
        "a lower plan on a longer period",
        "elite_supporter_monthly",
        "month",
        "pro_supporter_yearly",
      ],
      [
        "a lower plan on a shorter period",
        "elite_supporter_yearly",
        "year",
        "core_supporter_monthly",
      ],
    ] as const)(
      "holds %s until its invoice is paid",
      async (_label, current, interval, next) => {
        mockSubscriptionsRetrieve.mockResolvedValue(
          liveSubscription(current, interval),
        );
        mockSubscriptionsUpdate.mockResolvedValue({
          id: "sub_existing",
          pending_update: null,
        });

        await createSubscription(next);

        expect(mockSubscriptionsUpdate.mock.calls[0][1]).toEqual(
          expect.objectContaining({
            proration_behavior: "always_invoice",
            payment_behavior: "pending_if_incomplete",
          }),
        );
      },
    );

    it("leaves the plan alone and says so when the upgrade charge did not go through", async () => {
      mockSubscriptionsRetrieve.mockResolvedValue(
        liveSubscription("core_supporter_monthly", "month"),
      );
      mockSubscriptionsUpdate.mockResolvedValue({
        id: "sub_existing",
        pending_update: {
          expires_at: 1_900_000_000,
          subscription_items: [{ price: { id: "price_new" } }],
        },
      });

      // A result, not a throw: Next swaps a thrown server-action message for
      // a generic one in production, and the customer has to be told this.
      await expect(
        createSubscription("elite_supporter_monthly", BILLING),
      ).resolves.toEqual({
        kind: "upgrade_unpaid",
        subscriptionId: "sub_existing",
      });
      // No metadata naming the new plan reaches the subscription, so nothing
      // that reads it can grant a tier nobody paid for.
      expect(mockSubscriptionsUpdate).toHaveBeenCalledTimes(1);
    });
  });

  it("refuses to create a second subscription when Stripe could not be reached to check the existing one", async () => {
    // This is the double-bill. The retrieve above was written
    // `.catch(() => null)`, so a timeout answered "there is no existing
    // subscription" and the only code below that answer is the code that
    // creates one. The customer ended up with two live subscriptions and two
    // charges a month, and nothing anywhere said so. Failing the plan change
    // is the correct outcome: they can press the button again.
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          email: "user@example.com",
          name: "User",
          stripe_customer_id: "cus_1",
          stripe_subscription_id: "sub_existing",
          subscription_status: "active",
        },
      ],
    });
    mockSubscriptionsRetrieve.mockRejectedValue(
      Object.assign(new Error("Request timed out"), { statusCode: 500 }),
    );

    await expect(
      createSubscription("elite_supporter_monthly", BILLING),
    ).rejects.toThrow(/timed out/i);
    expect(mockSubscriptionsCreate).not.toHaveBeenCalled();
    expect(mockSubscriptionsUpdate).not.toHaveBeenCalled();
  });

  it("does create a new subscription when Stripe says the stored one genuinely does not exist", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          email: "user@example.com",
          name: "User",
          stripe_customer_id: "cus_1",
          stripe_subscription_id: "sub_vanished",
          subscription_status: "active",
        },
      ],
    });
    mockSubscriptionsRetrieve.mockRejectedValue(
      Object.assign(new Error("No such subscription: 'sub_vanished'"), {
        code: "resource_missing",
      }),
    );
    mockSubscriptionsCreate.mockResolvedValue({
      id: "sub_new",
      latest_invoice: {
        confirmation_secret: { client_secret: "secret_xyz" },
      },
    });

    const result = await createSubscription("core_supporter_monthly", BILLING);

    expect(result.kind).toBe("new");
    expect(mockSubscriptionsCreate).toHaveBeenCalledTimes(1);
  });

  it("refuses to create a duplicate Stripe customer when the retrieve failed for a reason other than a missing customer", async () => {
    // The same shape one level up. A blip on customers.retrieve created a
    // second customer and repointed users.stripe_customer_id at it, leaving
    // the real customer's live subscription attached to an id this app no
    // longer refers to, so every customer-keyed webhook stopped landing.
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          email: "user@example.com",
          name: "User",
          stripe_customer_id: "cus_real",
          stripe_subscription_id: null,
          subscription_status: null,
        },
      ],
    });
    mockCustomersRetrieve.mockRejectedValue(
      Object.assign(new Error("Stripe is temporarily unavailable"), {
        statusCode: 503,
      }),
    );

    await expect(
      createSubscription("core_supporter_monthly", BILLING),
    ).rejects.toThrow(/temporarily unavailable/i);
    expect(mockCustomersCreate).not.toHaveBeenCalled();
    expect(mockSubscriptionsCreate).not.toHaveBeenCalled();
  });

  it("falls back to creating a new subscription when the existing one is canceled", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          email: "user@example.com",
          name: "User",
          stripe_customer_id: "cus_1",
          stripe_subscription_id: "sub_old",
          subscription_status: "canceled",
        },
      ],
    });
    mockSubscriptionsCreate.mockResolvedValue({
      id: "sub_new",
      latest_invoice: {
        confirmation_secret: { client_secret: "secret_xyz" },
      },
    });

    const result = await createSubscription("core_supporter_monthly", BILLING);

    expect(result.kind).toBe("new");
    expect(mockSubscriptionsRetrieve).not.toHaveBeenCalled();
    expect(mockSubscriptionsCreate).toHaveBeenCalledTimes(1);
  });

  it("re-creates the Stripe customer when the stored id no longer resolves", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          email: "user@example.com",
          name: "User",
          stripe_customer_id: "cus_stale",
          stripe_subscription_id: null,
          subscription_status: null,
        },
      ],
    });
    // Stripe throws for a customer id it no longer recognizes -- account
    // reset, key swapped from live to test, or deleted in the dashboard.
    mockCustomersRetrieve.mockRejectedValueOnce(
      Object.assign(new Error("No such customer: 'cus_stale'"), {
        code: "resource_missing",
        param: "customer",
      }),
    );
    mockCustomersCreate.mockResolvedValueOnce({ id: "cus_fresh" });
    mockSubscriptionsCreate.mockResolvedValue({
      id: "sub_new",
      latest_invoice: {
        confirmation_secret: { client_secret: "secret_fresh" },
      },
    });

    const result = await createSubscription("core_supporter_monthly", BILLING);

    expect(result.kind).toBe("new");
    expect(mockCustomersCreate).toHaveBeenCalledTimes(1);
    // The fresh id must actually be the one used for the subscription, and
    // persisted back to the row, not just created and discarded.
    expect(mockSubscriptionsCreate).toHaveBeenCalledWith(
      expect.objectContaining({ customer: "cus_fresh" }),
    );
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE users SET stripe_customer_id"),
      ["cus_fresh", 7],
    );
  });

  it("treats a soft-deleted Stripe customer the same as a missing one", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          email: "user@example.com",
          name: "User",
          stripe_customer_id: "cus_deleted",
          stripe_subscription_id: null,
          subscription_status: null,
        },
      ],
    });
    mockCustomersRetrieve.mockResolvedValueOnce({
      id: "cus_deleted",
      deleted: true,
    });
    mockCustomersCreate.mockResolvedValueOnce({ id: "cus_fresh" });
    mockSubscriptionsCreate.mockResolvedValue({
      id: "sub_new",
      latest_invoice: {
        confirmation_secret: { client_secret: "secret_fresh" },
      },
    });

    const result = await createSubscription("core_supporter_monthly", BILLING);

    expect(result.kind).toBe("new");
    expect(mockCustomersCreate).toHaveBeenCalledTimes(1);
  });
});

const badgeRow = { rows: [{ id: 9 }] };

describe("confirmSubscription", () => {
  it("rejects when there is no logged-in session", async () => {
    mockGetSession.mockResolvedValueOnce(null);
    await expect(confirmSubscription("sub_1")).rejects.toThrow(/logged in/i);
  });

  it("rejects a subscription that belongs to a different account", async () => {
    // Authorization: createSubscription() always stamps the creating
    // user's id into metadata. Without this check, any logged-in user
    // could pass a stranger's subscription id and have their own account
    // upgraded off someone else's payment.
    mockSubscriptionsRetrieve.mockResolvedValue({
      id: "sub_1",
      status: "active",
      customer: "cus_1",
      metadata: { userId: "999", productId: "elite_supporter_monthly" },
    });

    await expect(confirmSubscription("sub_1")).rejects.toThrow(
      /does not belong/i,
    );
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("writes the real plan and grants the badge for an active subscription", async () => {
    mockSubscriptionsRetrieve.mockResolvedValue({
      id: "sub_1",
      status: "active",
      customer: "cus_1",
      metadata: { userId: "7", productId: "elite_supporter_monthly" },
    });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // UPDATE users
    mockQuery.mockResolvedValueOnce(badgeRow); // badge SELECT
    mockQuery.mockResolvedValueOnce({ rows: [] }); // badge INSERT

    const result = await confirmSubscription("sub_1");

    expect(result).toEqual({ plan: "elite_supporter", active: true });
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("plan = $1");
    expect(params).toEqual([
      "elite_supporter",
      "sub_1",
      "active",
      "cus_1",
      7,
      null,
    ]);
    const [badgeInsertSql] = mockQuery.mock.calls[2];
    expect(badgeInsertSql).toContain("user_badges");
  });

  it("records the recurring interval for a paid subscription (MRR amortization)", async () => {
    mockSubscriptionsRetrieve.mockResolvedValue({
      id: "sub_1",
      status: "active",
      customer: "cus_1",
      metadata: { userId: "7", productId: "elite_supporter_yearly" },
      items: { data: [{ price: { recurring: { interval: "year" } } }] },
    });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // UPDATE users
    mockQuery.mockResolvedValueOnce(badgeRow); // badge SELECT
    mockQuery.mockResolvedValueOnce({ rows: [] }); // badge INSERT

    await confirmSubscription("sub_1");

    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("billing_interval = $6");
    expect(params).toEqual([
      "elite_supporter",
      "sub_1",
      "active",
      "cus_1",
      7,
      "year",
    ]);
  });

  it("does not grant a plan whose upgrade is still waiting on its payment", async () => {
    // A pending_if_incomplete switch whose invoice has not been paid sits on
    // pending_update and Stripe keeps billing the old price. The subscription
    // itself still reads active, so status alone would hand out the new tier.
    mockSubscriptionsRetrieve.mockResolvedValue({
      id: "sub_1",
      status: "active",
      customer: "cus_1",
      metadata: { userId: "7", productId: "elite_supporter_monthly" },
      pending_update: { expires_at: 1_900_000_000 },
      latest_invoice: { id: "in_1", status: "open" },
    });

    const result = await confirmSubscription("sub_1");

    expect(result.active).toBe(false);
    expect(
      mockQuery.mock.calls.some(([sql, params]) =>
        String(sql).includes("plan = $1")
          ? (params as unknown[])[0] === "elite_supporter"
          : false,
      ),
    ).toBe(false);
    expect(
      mockQuery.mock.calls.some(([sql]) => String(sql).includes("user_badges")),
    ).toBe(false);
  });

  it("grants the plan once the invoice behind a pending update is paid", async () => {
    mockSubscriptionsRetrieve.mockResolvedValue({
      id: "sub_1",
      status: "active",
      customer: "cus_1",
      metadata: { userId: "7", productId: "elite_supporter_monthly" },
      pending_update: { expires_at: 1_900_000_000 },
      latest_invoice: { id: "in_1", status: "paid" },
    });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // UPDATE users
    mockQuery.mockResolvedValueOnce(badgeRow); // badge SELECT
    mockQuery.mockResolvedValueOnce({ rows: [] }); // badge INSERT

    const result = await confirmSubscription("sub_1");

    expect(result).toEqual({ plan: "elite_supporter", active: true });
  });

  it("asks Stripe for the latest invoice, which is what says whether the charge cleared", async () => {
    mockSubscriptionsRetrieve.mockResolvedValue({
      id: "sub_1",
      status: "incomplete",
      customer: "cus_1",
      metadata: { userId: "7", productId: "elite_supporter_monthly" },
    });
    mockQuery.mockResolvedValue({ rows: [] });

    await confirmSubscription("sub_1");

    expect(mockSubscriptionsRetrieve).toHaveBeenCalledWith(
      "sub_1",
      expect.objectContaining({
        expand: expect.arrayContaining(["latest_invoice"]),
      }),
    );
  });

  it("writes free and revokes the badge for a subscription that isn't paid yet", async () => {
    mockSubscriptionsRetrieve.mockResolvedValue({
      id: "sub_1",
      status: "incomplete",
      customer: "cus_1",
      metadata: { userId: "7", productId: "elite_supporter_monthly" },
    });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // UPDATE users
    mockQuery.mockResolvedValueOnce(badgeRow); // badge SELECT
    mockQuery.mockResolvedValueOnce({ rows: [] }); // badge DELETE

    const result = await confirmSubscription("sub_1");

    expect(result).toEqual({ plan: "free", active: false });
    const [, params] = mockQuery.mock.calls[0];
    expect(params).toEqual(["free", "sub_1", "incomplete", "cus_1", 7, null]);
    const [badgeDeleteSql] = mockQuery.mock.calls[2];
    expect(badgeDeleteSql).toContain("DELETE FROM user_badges");
  });
});

describe("createAiCreditPaymentIntent", () => {
  it("rejects when there is no logged-in session", async () => {
    mockGetSession.mockResolvedValueOnce(null);
    await expect(
      createAiCreditPaymentIntent("ai_credits_1m", BILLING),
    ).rejects.toThrow(/logged in/i);
  });

  it("rejects an unknown tier id", async () => {
    await expect(
      createAiCreditPaymentIntent("not_a_real_tier", BILLING),
    ).rejects.toThrow(/not found/i);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("creates a real one-time PaymentIntent (mode: payment) with the tier's amount and metadata, never a Checkout Session", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          email: "user@example.com",
          name: "User",
          stripe_customer_id: "cus_1",
        },
      ],
    });
    mockPaymentIntentsCreate.mockResolvedValue({
      id: "pi_new",
      client_secret: "pi_new_secret",
    });

    const result = await createAiCreditPaymentIntent("ai_credits_1m", BILLING);

    expect(result).toEqual({
      clientSecret: "pi_new_secret",
      paymentIntentId: "pi_new",
    });
    expect(mockPaymentIntentsCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 1000,
        currency: "usd",
        customer: "cus_1",
        automatic_payment_methods: { enabled: true },
        metadata: expect.objectContaining({
          userId: "7",
          aiCreditTierId: "ai_credits_1m",
        }),
      }),
    );
  });

  it("creates a Stripe customer when the user has none yet", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        { email: "new@example.com", name: "New", stripe_customer_id: null },
      ],
    });
    mockCustomersCreate.mockResolvedValueOnce({ id: "cus_new" });
    mockPaymentIntentsCreate.mockResolvedValue({
      id: "pi_new",
      client_secret: "secret",
    });

    await createAiCreditPaymentIntent("ai_credits_1m", BILLING);

    expect(mockCustomersCreate).toHaveBeenCalledTimes(1);
    expect(mockPaymentIntentsCreate).toHaveBeenCalledWith(
      expect.objectContaining({ customer: "cus_new" }),
    );
  });

  it("re-creates the Stripe customer when the stored id no longer resolves", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          email: "user@example.com",
          name: "User",
          stripe_customer_id: "cus_stale",
        },
      ],
    });
    mockCustomersRetrieve.mockRejectedValueOnce(
      Object.assign(new Error("No such customer: 'cus_stale'"), {
        code: "resource_missing",
      }),
    );
    mockCustomersCreate.mockResolvedValueOnce({ id: "cus_fresh" });
    mockPaymentIntentsCreate.mockResolvedValue({
      id: "pi_new",
      client_secret: "secret",
    });

    await createAiCreditPaymentIntent("ai_credits_1m", BILLING);

    expect(mockCustomersCreate).toHaveBeenCalledTimes(1);
    expect(mockPaymentIntentsCreate).toHaveBeenCalledWith(
      expect.objectContaining({ customer: "cus_fresh" }),
    );
  });

  it("throws when the created PaymentIntent has no client secret", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          email: "user@example.com",
          name: "User",
          stripe_customer_id: "cus_1",
        },
      ],
    });
    mockPaymentIntentsCreate.mockResolvedValue({
      id: "pi_broken",
      client_secret: null,
    });

    await expect(
      createAiCreditPaymentIntent("ai_credits_1m", BILLING),
    ).rejects.toThrow(/payment intent/i);
  });
});

describe("confirmAiCreditPurchase", () => {
  it("rejects when there is no logged-in session", async () => {
    mockGetSession.mockResolvedValueOnce(null);
    await expect(confirmAiCreditPurchase("pi_1")).rejects.toThrow(/logged in/i);
  });

  it("rejects a PaymentIntent that belongs to a different account", async () => {
    // Authorization: createAiCreditPaymentIntent always stamps the
    // creating user's id into metadata. Without this check, any logged-in
    // user could pass a stranger's PaymentIntent id and have their own
    // account credited off someone else's payment.
    mockPaymentIntentsRetrieve.mockResolvedValue({
      id: "pi_1",
      status: "succeeded",
      metadata: { userId: "999", aiCreditTierId: "ai_credits_1m" },
    });

    await expect(confirmAiCreditPurchase("pi_1")).rejects.toThrow(
      /does not belong/i,
    );
    expect(mockCreditAiCreditPurchase).not.toHaveBeenCalled();
  });

  it("credits the balance and reports success for a succeeded PaymentIntent with a known tier", async () => {
    mockPaymentIntentsRetrieve.mockResolvedValue({
      id: "pi_1",
      status: "succeeded",
      metadata: { userId: "7", aiCreditTierId: "ai_credits_1m" },
    });
    mockCreditAiCreditPurchase.mockResolvedValue({ credited: true });
    mockGetAiCreditBalance.mockResolvedValue(1_000_000);

    const result = await confirmAiCreditPurchase("pi_1");

    expect(result).toEqual({
      succeeded: true,
      tokens: 1_000_000,
      balance: 1_000_000,
    });
    expect(mockCreditAiCreditPurchase).toHaveBeenCalledWith(
      "pi_1",
      7,
      1_000_000,
    );
  });

  it("still reports success and the real balance when the webhook already won the crediting race", async () => {
    // creditAiCreditPurchase is idempotent -- this action can lose the race
    // to the payment_intent.succeeded webhook and get credited: false back,
    // but the purchase still succeeded and the UI should show that, not an
    // error.
    mockPaymentIntentsRetrieve.mockResolvedValue({
      id: "pi_1",
      status: "succeeded",
      metadata: { userId: "7", aiCreditTierId: "ai_credits_1m" },
    });
    mockCreditAiCreditPurchase.mockResolvedValue({ credited: false });
    mockGetAiCreditBalance.mockResolvedValue(1_000_000);

    const result = await confirmAiCreditPurchase("pi_1");

    expect(result).toEqual({
      succeeded: true,
      tokens: 1_000_000,
      balance: 1_000_000,
    });
  });

  it("does not credit and reports not-succeeded for a PaymentIntent that hasn't cleared yet", async () => {
    mockPaymentIntentsRetrieve.mockResolvedValue({
      id: "pi_1",
      status: "processing",
      metadata: { userId: "7", aiCreditTierId: "ai_credits_1m" },
    });
    mockGetAiCreditBalance.mockResolvedValue(500);

    const result = await confirmAiCreditPurchase("pi_1");

    expect(result).toEqual({ succeeded: false, tokens: 0, balance: 500 });
    expect(mockCreditAiCreditPurchase).not.toHaveBeenCalled();
  });

  it("does not credit when the PaymentIntent succeeded but the tier id doesn't resolve", async () => {
    mockPaymentIntentsRetrieve.mockResolvedValue({
      id: "pi_1",
      status: "succeeded",
      metadata: { userId: "7", aiCreditTierId: "not_a_real_tier" },
    });
    mockGetAiCreditBalance.mockResolvedValue(0);

    const result = await confirmAiCreditPurchase("pi_1");

    expect(result).toEqual({ succeeded: false, tokens: 0, balance: 0 });
    expect(mockCreditAiCreditPurchase).not.toHaveBeenCalled();
  });
});

describe("createBillingPortalSession", () => {
  it("throws when not logged in", async () => {
    mockGetSession.mockResolvedValue(null);
    await expect(createBillingPortalSession()).rejects.toThrow("logged in");
    expect(mockBillingPortalSessionsCreate).not.toHaveBeenCalled();
  });

  it("throws when Stripe is not configured", async () => {
    mockGetStripe.mockReturnValue(null);
    await expect(createBillingPortalSession()).rejects.toThrow(
      "not configured",
    );
  });

  it("throws when the user has no stored Stripe customer id (e.g. staff-granted or gifted plan)", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ stripe_customer_id: null }] });
    await expect(createBillingPortalSession()).rejects.toThrow(
      "No billing account found",
    );
    expect(mockBillingPortalSessionsCreate).not.toHaveBeenCalled();
  });

  it("creates a portal session for the caller's own stored customer id and returns its URL", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ stripe_customer_id: "cus_7" }],
    });
    mockBillingPortalSessionsCreate.mockResolvedValue({
      url: "https://billing.stripe.com/session/test_123",
    });

    const result = await createBillingPortalSession();

    expect(result).toEqual({
      url: "https://billing.stripe.com/session/test_123",
    });
    expect(mockBillingPortalSessionsCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        customer: "cus_7",
        return_url: expect.stringContaining("/profile?tab=billing"),
      }),
    );
  });
});

// The GitHub-review and live-browser credit packs were the two untested price/
// quantity-selection paths on this file (AUDIT-013#cov-17). They are separate
// catalogs with separate metadata keys and separate balances, so a copy-paste
// slip between them charges for one pack and credits another, and the only
// place that shows up is a customer complaint or a hand reconciliation against
// Stripe. Each assertion below pins one decision that picks a price, a
// quantity, or who gets credited.

describe("createGithubCreditPaymentIntent", () => {
  it("rejects when there is no logged-in session", async () => {
    mockGetSession.mockResolvedValue(null);
    await expect(
      createGithubCreditPaymentIntent("github_credits_1m", BILLING),
    ).rejects.toThrow("logged in");
    expect(mockPaymentIntentsCreate).not.toHaveBeenCalled();
  });

  it("rejects an unknown tier id rather than charging a default amount", async () => {
    await expect(
      createGithubCreditPaymentIntent("not_a_tier", BILLING),
    ).rejects.toThrow("not found");
    expect(mockPaymentIntentsCreate).not.toHaveBeenCalled();
  });

  it("charges the catalog price for the requested tier and stamps githubCreditTierId, not aiCreditTierId", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ email: "a@b.c", name: "A", stripe_customer_id: "cus_1" }],
    });
    mockPaymentIntentsCreate.mockResolvedValue({
      id: "pi_gh",
      client_secret: "cs_gh",
    });

    const result = await createGithubCreditPaymentIntent(
      "github_credits_3m",
      BILLING,
    );

    expect(result).toEqual({
      clientSecret: "cs_gh",
      paymentIntentId: "pi_gh",
    });
    expect(mockPaymentIntentsCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 2500,
        currency: "usd",
        customer: "cus_1",
        metadata: { userId: "7", githubCreditTierId: "github_credits_3m" },
      }),
    );
  });

  it("throws rather than returning a half-built intent when Stripe gives back no client secret", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ email: "a@b.c", name: "A", stripe_customer_id: "cus_1" }],
    });
    mockPaymentIntentsCreate.mockResolvedValue({
      id: "pi_gh",
      client_secret: null,
    });

    await expect(
      createGithubCreditPaymentIntent("github_credits_1m", BILLING),
    ).rejects.toThrow("Failed to create payment intent");
  });
});

describe("confirmGithubCreditPurchase", () => {
  it("refuses a PaymentIntent stamped with a different account's id", async () => {
    mockPaymentIntentsRetrieve.mockResolvedValue({
      id: "pi_gh",
      status: "succeeded",
      metadata: { userId: "99", githubCreditTierId: "github_credits_1m" },
    });

    await expect(confirmGithubCreditPurchase("pi_gh")).rejects.toThrow(
      "does not belong to your account",
    );
    expect(mockCreditGithubCreditPurchase).not.toHaveBeenCalled();
  });

  it("credits exactly the tier's token count to the session's own account", async () => {
    mockPaymentIntentsRetrieve.mockResolvedValue({
      id: "pi_gh",
      status: "succeeded",
      metadata: { userId: "7", githubCreditTierId: "github_credits_8m" },
    });
    mockGetGithubCreditBalance.mockResolvedValue(8_000_000);

    const result = await confirmGithubCreditPurchase("pi_gh");

    expect(mockCreditGithubCreditPurchase).toHaveBeenCalledWith(
      "pi_gh",
      7,
      8_000_000,
    );
    expect(result).toEqual({
      succeeded: true,
      tokens: 8_000_000,
      balance: 8_000_000,
    });
  });

  it("does not credit a PaymentIntent that has not cleared", async () => {
    mockPaymentIntentsRetrieve.mockResolvedValue({
      id: "pi_gh",
      status: "requires_payment_method",
      metadata: { userId: "7", githubCreditTierId: "github_credits_1m" },
    });

    const result = await confirmGithubCreditPurchase("pi_gh");

    expect(mockCreditGithubCreditPurchase).not.toHaveBeenCalled();
    expect(result.succeeded).toBe(false);
    expect(result.tokens).toBe(0);
  });

  it("does not credit when the payment cleared but the tier id no longer resolves", async () => {
    mockPaymentIntentsRetrieve.mockResolvedValue({
      id: "pi_gh",
      status: "succeeded",
      metadata: { userId: "7", githubCreditTierId: "github_credits_retired" },
    });

    const result = await confirmGithubCreditPurchase("pi_gh");

    expect(mockCreditGithubCreditPurchase).not.toHaveBeenCalled();
    expect(result).toEqual({ succeeded: false, tokens: 0, balance: 0 });
  });
});

describe("createBrowserbaseCreditPaymentIntent", () => {
  it("rejects an unknown tier id rather than charging a default amount", async () => {
    await expect(
      createBrowserbaseCreditPaymentIntent("not_a_tier", BILLING),
    ).rejects.toThrow("not found");
    expect(mockPaymentIntentsCreate).not.toHaveBeenCalled();
  });

  it("charges the catalog price for the requested tier and stamps browserbaseCreditTierId", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ email: "a@b.c", name: "A", stripe_customer_id: "cus_1" }],
    });
    mockPaymentIntentsCreate.mockResolvedValue({
      id: "pi_bb",
      client_secret: "cs_bb",
    });

    const result = await createBrowserbaseCreditPaymentIntent(
      "browserbase_credits_220m",
      BILLING,
    );

    expect(result).toEqual({
      clientSecret: "cs_bb",
      paymentIntentId: "pi_bb",
    });
    expect(mockPaymentIntentsCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 3000,
        currency: "usd",
        customer: "cus_1",
        metadata: {
          userId: "7",
          browserbaseCreditTierId: "browserbase_credits_220m",
        },
      }),
    );
  });

  it("creates a Stripe customer when the account has none yet, and bills that new customer", async () => {
    mockQuery
      .mockResolvedValueOnce({
        rows: [{ email: "a@b.c", name: "A", stripe_customer_id: null }],
      })
      .mockResolvedValueOnce({ rows: [] });
    mockCustomersCreate.mockResolvedValue({ id: "cus_new" });
    mockPaymentIntentsCreate.mockResolvedValue({
      id: "pi_bb",
      client_secret: "cs_bb",
    });

    await createBrowserbaseCreditPaymentIntent(
      "browserbase_credits_30m",
      BILLING,
    );

    expect(mockCustomersCreate).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: { userId: "7" } }),
    );
    expect(mockPaymentIntentsCreate).toHaveBeenCalledWith(
      expect.objectContaining({ customer: "cus_new" }),
    );
  });
});

describe("confirmBrowserbaseCreditPurchase", () => {
  it("refuses a PaymentIntent stamped with a different account's id", async () => {
    mockPaymentIntentsRetrieve.mockResolvedValue({
      id: "pi_bb",
      status: "succeeded",
      metadata: {
        userId: "99",
        browserbaseCreditTierId: "browserbase_credits_30m",
      },
    });

    await expect(confirmBrowserbaseCreditPurchase("pi_bb")).rejects.toThrow(
      "does not belong to your account",
    );
    expect(mockCreditBrowserbaseCreditPurchase).not.toHaveBeenCalled();
  });

  it("credits the tier's minutes converted to seconds, and reports minutes back", async () => {
    mockPaymentIntentsRetrieve.mockResolvedValue({
      id: "pi_bb",
      status: "succeeded",
      metadata: {
        userId: "7",
        browserbaseCreditTierId: "browserbase_credits_100m",
      },
    });
    mockGetBrowserbaseCreditBalanceSeconds.mockResolvedValue(6000);

    const result = await confirmBrowserbaseCreditPurchase("pi_bb");

    // 100 minutes bought, 6000 seconds credited. The unit conversion is the
    // whole reason this branch is worth a test: crediting 100 here instead of
    // 100 * 60 silently sells 100 seconds for the price of 100 minutes.
    expect(mockCreditBrowserbaseCreditPurchase).toHaveBeenCalledWith(
      "pi_bb",
      7,
      6000,
    );
    expect(result).toEqual({
      succeeded: true,
      minutes: 100,
      balanceSeconds: 6000,
    });
  });

  it("does not credit a PaymentIntent that has not cleared", async () => {
    mockPaymentIntentsRetrieve.mockResolvedValue({
      id: "pi_bb",
      status: "processing",
      metadata: {
        userId: "7",
        browserbaseCreditTierId: "browserbase_credits_30m",
      },
    });

    const result = await confirmBrowserbaseCreditPurchase("pi_bb");

    expect(mockCreditBrowserbaseCreditPurchase).not.toHaveBeenCalled();
    expect(result.succeeded).toBe(false);
    expect(result.minutes).toBe(0);
  });
});

// A plan switch prorates against the card already on file, a new subscription
// or a credit purchase can be paid from what the customer's Stripe customer
// already holds (a saved card, a credit balance, a coupon), and the billing
// portal can cancel, change the card or download every invoice: none of it is
// for a staff member who opened the account to reproduce a bug. Each refuses
// with the impersonation guard's sentence, thrown because a server action has
// no response to return it in, and before Stripe or the database is touched.
describe("during an impersonation", () => {
  const IMPERSONATED = { userId: 7, impersonatedBy: 2 };
  const switchable = {
    email: "user@example.com",
    name: "User",
    stripe_customer_id: "cus_1",
    stripe_subscription_id: "sub_existing",
    subscription_status: "active",
  };

  function expectNothingTouched() {
    expect(mockGetStripe).not.toHaveBeenCalled();
    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockCustomersCreate).not.toHaveBeenCalled();
    expect(mockSubscriptionsCreate).not.toHaveBeenCalled();
    expect(mockSubscriptionsUpdate).not.toHaveBeenCalled();
    expect(mockPaymentIntentsCreate).not.toHaveBeenCalled();
  }

  beforeEach(() => {
    mockGetStripe.mockClear();
  });

  it("refuses to start a new subscription for the customer", async () => {
    mockGetSession.mockResolvedValue(IMPERSONATED);
    mockQuery.mockResolvedValueOnce({
      rows: [{ ...switchable, stripe_subscription_id: null }],
    });
    mockSubscriptionsCreate.mockResolvedValue({
      id: "sub_new",
      status: "active",
      latest_invoice: null,
    });

    await expect(
      createSubscription("core_supporter_monthly", BILLING),
    ).rejects.toThrow(/impersonation session.*admin/i);
    expectNothingTouched();
  });

  it("refuses the staff floor plan change too, which never reaches Stripe", async () => {
    mockGetSession.mockResolvedValue({ ...IMPERSONATED, role: "moderator" });

    await expect(
      createSubscription("pro_supporter_monthly", BILLING),
    ).rejects.toThrow(/impersonation session.*admin/i);
    expectNothingTouched();
  });

  it.each([
    [
      "createAiCreditPaymentIntent",
      () => createAiCreditPaymentIntent("ai_credits_1m", BILLING),
    ],
    [
      "createGithubCreditPaymentIntent",
      () => createGithubCreditPaymentIntent("github_credits_1m", BILLING),
    ],
    [
      "createBrowserbaseCreditPaymentIntent",
      () =>
        createBrowserbaseCreditPaymentIntent(
          "browserbase_credits_30m",
          BILLING,
        ),
    ],
  ])("%s refuses to start a payment on the customer", async (_name, start) => {
    mockGetSession.mockResolvedValue(IMPERSONATED);
    mockPaymentIntentsCreate.mockResolvedValue({
      id: "pi_1",
      client_secret: "pi_1_secret",
    });

    await expect(start()).rejects.toThrow(/impersonation session.*admin/i);
    expectNothingTouched();
  });

  it("refuses to switch the customer's live subscription to another price", async () => {
    mockGetSession.mockResolvedValue(IMPERSONATED);
    mockQuery.mockResolvedValueOnce({ rows: [switchable] });
    mockSubscriptionsRetrieve.mockResolvedValue({
      id: "sub_existing",
      status: "active",
      items: { data: [{ id: "si_existing" }] },
    });

    await expect(
      createSubscription("elite_supporter_monthly", BILLING),
    ).rejects.toThrow(/impersonation session.*admin/i);
    expect(mockSubscriptionsUpdate).not.toHaveBeenCalled();
    expect(mockSubscriptionsCreate).not.toHaveBeenCalled();
  });

  it("refuses to open the customer's billing portal", async () => {
    mockGetSession.mockResolvedValue(IMPERSONATED);
    mockQuery.mockResolvedValueOnce({
      rows: [{ stripe_customer_id: "cus_1" }],
    });

    await expect(createBillingPortalSession()).rejects.toThrow(
      /impersonation session.*admin/i,
    );
    expect(mockBillingPortalSessionsCreate).not.toHaveBeenCalled();
  });

  it("still opens the portal for the account holder", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ stripe_customer_id: "cus_1" }],
    });
    mockBillingPortalSessionsCreate.mockResolvedValue({
      url: "https://billing.stripe.test/s",
    });
    await expect(createBillingPortalSession()).resolves.toEqual({
      url: "https://billing.stripe.test/s",
    });
  });
});
