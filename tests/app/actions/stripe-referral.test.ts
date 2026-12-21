/**
 * The referee discount inside createSubscription and the preview the checkout
 * page asks for: the coupon goes only on a brand new subscription, is decided
 * from the session's own account, and a failure to get it costs the discount
 * and never the purchase. Stripe and the pool are faked.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BILLING } from "@/tests/_helpers/billing";

vi.mock("server-only", () => ({}));

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth/auth", () => ({
  getSession: () => mockGetSession(),
}));

const subscriptionsCreate = vi.fn();
const subscriptionsRetrieve = vi.fn();
const subscriptionsUpdate = vi.fn();
const customersRetrieve = vi.fn();
const stripe = {
  subscriptions: {
    create: subscriptionsCreate,
    retrieve: subscriptionsRetrieve,
    update: subscriptionsUpdate,
  },
  customers: { retrieve: customersRetrieve, create: vi.fn(), update: vi.fn() },
  products: { retrieve: vi.fn() },
};
vi.mock("@/lib/billing/stripe", () => ({ getStripe: () => stripe }));

vi.mock("@/lib/billing/stripe-catalog", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/billing/stripe-catalog")>()),
  getOrCreateStripePriceId: async () => "price_new",
}));

const referralDiscountFor = vi.fn();
vi.mock("@/lib/referrals/discount", () => ({
  referralDiscountFor: (...args: unknown[]) => referralDiscountFor(...args),
}));

const { createSubscription, previewReferralDiscount } =
  await import("@/app/actions/stripe");

const newUser = {
  email: "b@example.com",
  name: "B",
  stripe_customer_id: "cus_1",
  stripe_subscription_id: null,
  subscription_status: null,
};
const payingUser = {
  ...newUser,
  stripe_subscription_id: "sub_existing",
  subscription_status: "active",
};
const discount = {
  referralId: "41",
  couponId: "vr_referral_core_supporter_250",
  amountCents: 250,
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  mockQuery.mockReset();
  mockGetSession.mockReset();
  subscriptionsCreate.mockReset();
  subscriptionsRetrieve.mockReset();
  subscriptionsUpdate.mockReset();
  customersRetrieve.mockReset();
  referralDiscountFor.mockReset();
  mockGetSession.mockResolvedValue({ userId: 7 });
  customersRetrieve.mockResolvedValue({ id: "cus_1", deleted: false });
  subscriptionsCreate.mockResolvedValue({
    id: "sub_new",
    latest_invoice: { confirmation_secret: { client_secret: "secret_abc" } },
  });
});

describe("createSubscription with a referral", () => {
  it("puts the coupon and the referral id on a new subscription and returns the amount", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [newUser] });
    referralDiscountFor.mockResolvedValue(discount);

    await expect(
      createSubscription("core_supporter_monthly", BILLING),
    ).resolves.toEqual({
      kind: "new",
      clientSecret: "secret_abc",
      subscriptionId: "sub_new",
      discountCents: 250,
    });
    expect(referralDiscountFor).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ customerId: "cus_1" }),
    );
    const params = subscriptionsCreate.mock.calls[0][0];
    expect(params.discounts).toEqual([
      { coupon: "vr_referral_core_supporter_250" },
    ]);
    expect(params.metadata).toMatchObject({ referral_id: "41", userId: "7" });
  });

  it("decides from the session's account only: the action takes a product id and the billing address, nothing naming an account", async () => {
    mockGetSession.mockResolvedValue({ userId: 12 });
    mockQuery.mockResolvedValueOnce({ rows: [newUser] });
    referralDiscountFor.mockResolvedValue(null);
    await createSubscription("core_supporter_monthly", BILLING);
    expect(createSubscription.length).toBe(2);
    expect(referralDiscountFor.mock.calls[0][0]).toBe(12);
  });

  it("creates the subscription without the discount when there is none", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [newUser] });
    referralDiscountFor.mockResolvedValue(null);
    const result = await createSubscription("core_supporter_monthly", BILLING);
    expect(result).not.toHaveProperty("discountCents");
    const params = subscriptionsCreate.mock.calls[0][0];
    expect(params).not.toHaveProperty("discounts");
    expect(params.metadata).not.toHaveProperty("referral_id");
  });

  it("still creates the subscription when the coupon lookup throws, and logs it", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [newUser] });
    referralDiscountFor.mockRejectedValue(new Error("stripe timeout"));
    await expect(
      createSubscription("core_supporter_monthly", BILLING),
    ).resolves.toMatchObject({ kind: "new", subscriptionId: "sub_new" });
    expect(subscriptionsCreate.mock.calls[0][0]).not.toHaveProperty(
      "discounts",
    );
    expect(console.error).toHaveBeenCalledWith(
      "[Stripe] referral discount skipped:",
      expect.any(Error),
    );
  });

  it("never asks for or applies a coupon on a plan switch", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [payingUser] });
    referralDiscountFor.mockResolvedValue(discount);
    subscriptionsRetrieve.mockResolvedValue({
      id: "sub_existing",
      status: "active",
      items: {
        data: [
          {
            id: "si_1",
            price: {
              metadata: { vulnradar_id: "core_supporter_monthly" },
              recurring: { interval: "month", interval_count: 1 },
            },
          },
        ],
      },
    });
    subscriptionsUpdate.mockResolvedValue({ id: "sub_existing" });

    await expect(
      createSubscription("pro_supporter_monthly", BILLING),
    ).resolves.toMatchObject({ kind: "switched" });
    expect(referralDiscountFor).not.toHaveBeenCalled();
    expect(subscriptionsCreate).not.toHaveBeenCalled();
    for (const [, params] of subscriptionsUpdate.mock.calls) {
      expect(params).not.toHaveProperty("discounts");
    }
  });

  it("never asks on the staff floor path", async () => {
    mockGetSession.mockResolvedValue({ userId: 7, role: "admin" });
    mockQuery.mockResolvedValue({ rows: [newUser] });
    await expect(
      createSubscription("pro_supporter_monthly", BILLING),
    ).resolves.toMatchObject({ kind: "db_updated" });
    expect(referralDiscountFor).not.toHaveBeenCalled();
  });
});

describe("previewReferralDiscount", () => {
  it("answers the amount for an account with no live subscription", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [newUser] });
    referralDiscountFor.mockResolvedValue(discount);
    await expect(
      previewReferralDiscount("core_supporter_yearly"),
    ).resolves.toEqual({ discountCents: 250 });
  });

  it("is null for an account already paying, which can only switch", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [payingUser] });
    referralDiscountFor.mockResolvedValue(discount);
    await expect(
      previewReferralDiscount("core_supporter_monthly"),
    ).resolves.toBeNull();
    expect(referralDiscountFor).not.toHaveBeenCalled();
  });

  it("is null signed out, for an unknown product, and on any failure", async () => {
    mockGetSession.mockResolvedValueOnce(null);
    await expect(
      previewReferralDiscount("core_supporter_monthly"),
    ).resolves.toBeNull();
    await expect(previewReferralDiscount("nope")).resolves.toBeNull();
    mockQuery.mockResolvedValueOnce({ rows: [newUser] });
    referralDiscountFor.mockRejectedValue(new Error("db down"));
    await expect(
      previewReferralDiscount("core_supporter_monthly"),
    ).resolves.toBeNull();
  });

  it("refuses an impersonation session before reading anything", async () => {
    mockGetSession.mockResolvedValue({ userId: 7, impersonatedBy: 1 });
    await expect(
      previewReferralDiscount("core_supporter_monthly"),
    ).rejects.toThrow(/impersonation/);
    expect(mockQuery).not.toHaveBeenCalled();
  });
});
