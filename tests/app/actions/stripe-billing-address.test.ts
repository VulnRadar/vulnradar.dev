import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BILLING } from "@/tests/_helpers/billing";

/**
 * The billing address a checkout collects goes to the Stripe customer and
 * nowhere else. Pinned here: it reaches customers.update before anything is
 * billed (a subscription's first invoice copies the customer's address when it
 * is finalized, inside subscriptions.create), it never reaches our database or
 * a log line, and a payload that cannot be an address is refused before Stripe
 * is asked for anything.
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
  customers: { create: vi.fn(), retrieve: vi.fn(), update: vi.fn() },
  paymentIntents: { create: vi.fn() },
};
vi.mock("@/lib/billing/stripe", () => ({ getStripe: () => stripe }));

vi.mock("@/lib/billing/stripe-catalog", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/billing/stripe-catalog")>()),
  getOrCreateStripePriceId: async () => "price_new",
}));

vi.mock("@/lib/referrals/discount", () => ({
  referralDiscountFor: async () => null,
}));

const {
  createSubscription,
  createAiCreditPaymentIntent,
  createGithubCreditPaymentIntent,
  createBrowserbaseCreditPaymentIntent,
  getSavedBillingDetails,
} = await import("@/app/actions/stripe");

const newUser = {
  email: "user@example.com",
  name: "User",
  stripe_customer_id: "cus_1",
  stripe_subscription_id: null,
  subscription_status: null,
};

const ADDRESS_VALUES = [
  BILLING.name,
  ...Object.values(BILLING.address).filter((v) => v.length > 2),
];

let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ userId: 7 });
  mockQuery.mockResolvedValue({ rows: [newUser] });
  stripe.customers.retrieve.mockResolvedValue({ id: "cus_1", deleted: false });
  stripe.customers.update.mockResolvedValue({ id: "cus_1" });
  stripe.subscriptions.create.mockResolvedValue({
    id: "sub_new",
    latest_invoice: { confirmation_secret: { client_secret: "secret_abc" } },
  });
  stripe.paymentIntents.create.mockResolvedValue({
    id: "pi_new",
    client_secret: "pi_secret",
  });
  consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map(
    (level) => vi.spyOn(console, level).mockImplementation(() => {}),
  );
});

afterEach(() => {
  for (const spy of consoleSpies) spy.mockRestore();
});

/** Nothing about the address reached a SQL statement, its params or a log. */
function expectAddressKeptOut() {
  const written = JSON.stringify([
    mockQuery.mock.calls,
    ...consoleSpies.map((spy) => spy.mock.calls),
  ]);
  for (const value of ADDRESS_VALUES) expect(written).not.toContain(value);
}

const CREDIT_INTENTS = [
  ["AI", () => createAiCreditPaymentIntent("ai_credits_1m", BILLING)],
  [
    "GitHub",
    () => createGithubCreditPaymentIntent("github_credits_1m", BILLING),
  ],
  [
    "browser",
    () =>
      createBrowserbaseCreditPaymentIntent("browserbase_credits_30m", BILLING),
  ],
] as const;

describe("a new subscription", () => {
  it("puts the address on the Stripe customer before the first invoice exists", async () => {
    await expect(
      createSubscription("core_supporter_monthly", BILLING),
    ).resolves.toMatchObject({ kind: "new" });

    expect(stripe.customers.update).toHaveBeenCalledWith("cus_1", BILLING);
    expect(stripe.customers.update.mock.invocationCallOrder[0]).toBeLessThan(
      stripe.subscriptions.create.mock.invocationCallOrder[0],
    );
    expectAddressKeptOut();
  });

  it("is not created without an address", async () => {
    await expect(createSubscription("core_supporter_monthly")).resolves.toEqual(
      { kind: "address_required" },
    );
    expect(stripe.subscriptions.create).not.toHaveBeenCalled();
    expect(stripe.customers.update).not.toHaveBeenCalled();
  });

  it("is refused before Stripe is asked anything when a required field is missing", async () => {
    for (const broken of [
      { ...BILLING, name: "  " },
      { ...BILLING, address: { ...BILLING.address, line1: "" } },
      { ...BILLING, address: { ...BILLING.address, country: "" } },
      { ...BILLING, address: { ...BILLING.address, country: "USA" } },
    ]) {
      await expect(
        createSubscription("core_supporter_monthly", broken),
      ).rejects.toThrow(/billing name and address are required/);
    }
    expect(mockQuery).not.toHaveBeenCalled();
    expect(stripe.customers.update).not.toHaveBeenCalled();
    expect(stripe.subscriptions.create).not.toHaveBeenCalled();
  });

  it("is not needed for a plan switch, which bills the customer as it is", async () => {
    mockQuery.mockResolvedValue({
      rows: [
        {
          ...newUser,
          stripe_subscription_id: "sub_existing",
          subscription_status: "active",
        },
      ],
    });
    stripe.subscriptions.retrieve.mockResolvedValue({
      id: "sub_existing",
      status: "active",
      items: {
        data: [
          {
            id: "si_existing",
            price: {
              id: "price_old",
              metadata: { vulnradar_id: "elite_supporter_monthly" },
              recurring: { interval: "month", interval_count: 1 },
            },
          },
        ],
      },
    });
    stripe.subscriptions.update.mockResolvedValue({ id: "sub_existing" });

    await expect(createSubscription("core_supporter_monthly")).resolves.toEqual(
      { kind: "switched", subscriptionId: "sub_existing" },
    );
    expect(stripe.customers.update).not.toHaveBeenCalled();
  });
});

describe.each(CREDIT_INTENTS)("a %s credit purchase", (_kind, start) => {
  it("puts the address on the Stripe customer before the payment intent", async () => {
    await start();
    expect(stripe.customers.update).toHaveBeenCalledWith("cus_1", BILLING);
    expect(stripe.customers.update.mock.invocationCallOrder[0]).toBeLessThan(
      stripe.paymentIntents.create.mock.invocationCallOrder[0],
    );
    expectAddressKeptOut();
  });
});

it("a credit purchase with no address line is refused before Stripe is asked", async () => {
  await expect(
    createAiCreditPaymentIntent("ai_credits_1m", {
      ...BILLING,
      address: { ...BILLING.address, line1: " " },
    }),
  ).rejects.toThrow(/billing name and address are required/);
  expect(mockQuery).not.toHaveBeenCalled();
  expect(stripe.customers.update).not.toHaveBeenCalled();
  expect(stripe.paymentIntents.create).not.toHaveBeenCalled();
});

describe("getSavedBillingDetails", () => {
  it("reads the name and address back from the Stripe customer", async () => {
    mockQuery.mockResolvedValue({ rows: [{ stripe_customer_id: "cus_1" }] });
    stripe.customers.retrieve.mockResolvedValue({
      id: "cus_1",
      deleted: false,
      name: BILLING.name,
      address: BILLING.address,
    });
    await expect(getSavedBillingDetails()).resolves.toEqual(BILLING);
    expectAddressKeptOut();
  });

  it("is null for an account with no Stripe customer, and creates none", async () => {
    mockQuery.mockResolvedValue({ rows: [{ stripe_customer_id: null }] });
    await expect(getSavedBillingDetails()).resolves.toBeNull();
    expect(stripe.customers.retrieve).not.toHaveBeenCalled();
    expect(stripe.customers.create).not.toHaveBeenCalled();
  });

  it("is refused to an impersonation session", async () => {
    mockGetSession.mockResolvedValue({ userId: 7, impersonatedBy: 1 });
    await expect(getSavedBillingDetails()).rejects.toThrow(/impersonation/);
    expect(stripe.customers.retrieve).not.toHaveBeenCalled();
  });
});
