import { beforeEach, describe, expect, it, vi } from "vitest";
import { BILLING } from "@/tests/_helpers/billing";

/**
 * setupTrial and startTrial (TR3, TR4, TR8) with Stripe, the pool, the
 * eligibility rules and the claim ledger faked. What is proven: the order
 * (verified card, then eligibility with its fingerprint, then the claim, then
 * Stripe), that nothing the client could send reaches Stripe, and that a
 * failed create gives the claim back. tests/integration/trial-checkout-race
 * proves the claim's unique indexes against Postgres.
 */

vi.mock("server-only", () => ({}));

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const stripe = {
  customers: { create: vi.fn(), retrieve: vi.fn(), update: vi.fn() },
  setupIntents: { create: vi.fn(), retrieve: vi.fn() },
  subscriptions: { create: vi.fn() },
};
vi.mock("@/lib/billing/stripe", () => ({ getStripe: () => stripe }));
vi.mock("@/lib/billing/stripe-catalog", () => ({
  getOrCreateStripePriceId: async () => "price_pro_monthly",
}));
vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: async (key: string) => (key === "TRIAL_DAYS" ? 7 : undefined),
}));

const eligibility = vi.hoisted(() => ({ check: vi.fn() }));
vi.mock("@/lib/billing/trial-eligibility", () => ({
  checkTrialEligibility: eligibility.check,
  TRIAL_REFUSAL_TEXT: {
    used_card: "This card has already been used for a free trial.",
  },
}));

const claims = vi.hoisted(() => ({
  claimTrial: vi.fn(),
  releaseClaim: vi.fn(),
  markTrialing: vi.fn(),
  markFailed: vi.fn(),
}));
vi.mock("@/lib/billing/trial-claims", () => claims);

const referral = vi.hoisted(() => ({ discountFor: vi.fn() }));
vi.mock("@/lib/referrals/discount", () => ({
  referralDiscountFor: referral.discountFor,
}));

const audit = vi.hoisted(() => ({ emit: vi.fn() }));
vi.mock("@/lib/audit/record", () => ({ emitAuditEvent: audit.emit }));

const { setupTrial, startTrial } =
  await import("@/lib/billing/trial-subscription");

const USED_CARD = {
  ok: false,
  reason: "used_card",
  message: "This card has already been used for a free trial.",
};

function setupIntent(over: Record<string, unknown> = {}) {
  return {
    id: "seti_1",
    status: "succeeded",
    customer: "cus_1",
    metadata: { userId: "7", productId: "pro_supporter_monthly" },
    payment_method: { id: "pm_1", card: { fingerprint: "fp_card" } },
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockQuery.mockResolvedValue({
    rows: [{ email: "a@example.com", name: "A", stripe_customer_id: "cus_1" }],
  });
  stripe.customers.retrieve.mockResolvedValue({ id: "cus_1", deleted: false });
  stripe.setupIntents.create.mockResolvedValue({
    id: "seti_1",
    client_secret: "seti_1_secret",
  });
  stripe.setupIntents.retrieve.mockResolvedValue(setupIntent());
  stripe.subscriptions.create.mockResolvedValue({
    id: "sub_trial",
    status: "trialing",
    trial_end: 1_800_000_000,
  });
  eligibility.check.mockResolvedValue({ ok: true });
  claims.claimTrial.mockResolvedValue({ ok: true, id: 42, extra: false });
  claims.releaseClaim.mockResolvedValue(undefined);
  claims.markTrialing.mockResolvedValue(undefined);
  claims.markFailed.mockResolvedValue(undefined);
  referral.discountFor.mockResolvedValue(null);
});

describe("setupTrial", () => {
  it("creates an off-session card SetupIntent on the account's customer and claims nothing", async () => {
    await expect(setupTrial(7, "pro_supporter_monthly")).resolves.toEqual({
      ok: true,
      clientSecret: "seti_1_secret",
      setupIntentId: "seti_1",
    });
    expect(eligibility.check).toHaveBeenCalledWith({ userId: 7 });
    expect(stripe.setupIntents.create).toHaveBeenCalledWith({
      customer: "cus_1",
      usage: "off_session",
      allowed_payment_method_types: ["card"],
      metadata: { userId: "7", productId: "pro_supporter_monthly" },
    });
    expect(claims.claimTrial).not.toHaveBeenCalled();
    expect(stripe.subscriptions.create).not.toHaveBeenCalled();
  });

  it("puts the billing address on the customer before the card step", async () => {
    await setupTrial(7, "pro_supporter_monthly", BILLING);
    expect(stripe.customers.update).toHaveBeenCalledWith("cus_1", BILLING);
    expect(stripe.customers.update.mock.invocationCallOrder[0]).toBeLessThan(
      stripe.setupIntents.create.mock.invocationCallOrder[0],
    );
  });

  it("creates the customer when the account has none yet", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ email: "a@example.com", name: null, stripe_customer_id: null }],
    });
    stripe.customers.create.mockResolvedValue({ id: "cus_new" });
    await setupTrial(7, "pro_supporter_monthly");
    expect(stripe.setupIntents.create).toHaveBeenCalledWith(
      expect.objectContaining({ customer: "cus_new" }),
    );
  });

  it("answers an ineligible account with its reason before touching Stripe", async () => {
    const paid = {
      ok: false,
      reason: "paid_before",
      message: "Trials are for accounts that have not paid before.",
    };
    eligibility.check.mockResolvedValue(paid);
    await expect(setupTrial(7, "pro_supporter_monthly")).resolves.toEqual(paid);
    expect(stripe.setupIntents.create).not.toHaveBeenCalled();
  });
});

describe("startTrial", () => {
  it("checks the verified card, claims, then creates a 7 day trial on that card", async () => {
    await expect(
      startTrial(7, "pro_supporter_monthly", "seti_1"),
    ).resolves.toEqual({
      ok: true,
      subscriptionId: "sub_trial",
      trialEnd: 1_800_000_000,
    });
    expect(eligibility.check).toHaveBeenCalledWith({
      userId: 7,
      cardFingerprint: "fp_card",
    });
    expect(claims.claimTrial).toHaveBeenCalledWith({
      userId: 7,
      email: "a@example.com",
      cardFingerprint: "fp_card",
      plan: "pro_supporter",
      billingInterval: "month",
    });
    const [params, options] = stripe.subscriptions.create.mock.calls[0];
    expect(params).toEqual({
      customer: "cus_1",
      items: [{ price: "price_pro_monthly" }],
      trial_period_days: 7,
      default_payment_method: "pm_1",
      trial_settings: { end_behavior: { missing_payment_method: "cancel" } },
      metadata: {
        planId: "pro_supporter",
        productId: "pro_supporter_monthly",
        userId: "7",
        scansPerDay: expect.any(String),
        trialClaimId: "42",
      },
    });
    expect(options.idempotencyKey).toMatch(/^trial-subscription-.*-42-seti_1$/);
    expect(claims.markTrialing).toHaveBeenCalledWith(42, {
      subscriptionId: "sub_trial",
      trialEnd: new Date(1_800_000_000 * 1000),
    });
    expect(claims.releaseClaim).not.toHaveBeenCalled();
  });

  it.each([
    ["not succeeded", setupIntent({ status: "requires_payment_method" })],
    ["another customer's", setupIntent({ customer: "cus_other" })],
    [
      "another user's",
      setupIntent({ metadata: { userId: "8", productId: "x" } }),
    ],
    ["missing a card", setupIntent({ payment_method: "pm_1" })],
  ])("refuses a SetupIntent that is %s", async (_label, intent) => {
    stripe.setupIntents.retrieve.mockResolvedValue(intent);
    await expect(
      startTrial(7, "pro_supporter_monthly", "seti_1"),
    ).resolves.toMatchObject({ ok: false, reason: "card_not_confirmed" });
    expect(eligibility.check).not.toHaveBeenCalled();
    expect(claims.claimTrial).not.toHaveBeenCalled();
    expect(stripe.subscriptions.create).not.toHaveBeenCalled();
  });

  it("refuses a card that already held a trial, with its sentence", async () => {
    eligibility.check.mockResolvedValue(USED_CARD);
    await expect(
      startTrial(7, "pro_supporter_monthly", "seti_1"),
    ).resolves.toEqual(USED_CARD);
    expect(claims.claimTrial).not.toHaveBeenCalled();
    expect(stripe.subscriptions.create).not.toHaveBeenCalled();
    expect(audit.emit).toHaveBeenCalledWith({
      event: "billing.trial_refused",
      adminId: 7,
      targetUserId: 7,
      metadata: { reason: "used_card", plan: "pro_supporter" },
    });
  });

  it("refuses when the claim loses to another one at the same moment", async () => {
    claims.claimTrial.mockResolvedValue({ ok: false, reason: "used_card" });
    await expect(
      startTrial(7, "pro_supporter_monthly", "seti_1"),
    ).resolves.toEqual(USED_CARD);
    expect(stripe.subscriptions.create).not.toHaveBeenCalled();
    expect(audit.emit).toHaveBeenCalledTimes(1);
  });

  it("gives the claim back when Stripe refuses the subscription", async () => {
    stripe.subscriptions.create.mockRejectedValue(new Error("stripe down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      startTrial(7, "pro_supporter_monthly", "seti_1"),
    ).resolves.toMatchObject({ ok: false, reason: "stripe_failed" });
    expect(claims.releaseClaim).toHaveBeenCalledWith(42);
    expect(claims.markTrialing).not.toHaveBeenCalled();
  });

  it("keeps the claim as failed with the subscription when only the database write fails", async () => {
    claims.markTrialing.mockRejectedValue(new Error("db down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      startTrial(7, "pro_supporter_monthly", "seti_1"),
    ).resolves.toMatchObject({ ok: true, subscriptionId: "sub_trial" });
    expect(claims.markFailed).toHaveBeenCalledWith(42, "sub_trial");
    expect(claims.releaseClaim).not.toHaveBeenCalled();
  });

  it("puts the repeating referral coupon on a trial so the first paid invoice gets it", async () => {
    referral.discountFor.mockResolvedValue({
      referralId: "41",
      couponId: "vr_referral_trial_pro_supporter_500",
      amountCents: 500,
    });
    await expect(
      startTrial(7, "pro_supporter_monthly", "seti_1"),
    ).resolves.toMatchObject({ ok: true, discountCents: 500 });
    expect(referral.discountFor).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ customerId: "cus_1", trial: true }),
    );
    expect(stripe.subscriptions.create.mock.calls[0][0]).toMatchObject({
      discounts: [{ coupon: "vr_referral_trial_pro_supporter_500" }],
      metadata: expect.objectContaining({ referral_id: "41" }),
    });
  });

  it("starts the trial without a discount when the referral lookup fails", async () => {
    referral.discountFor.mockRejectedValue(new Error("stripe timeout"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      startTrial(7, "pro_supporter_monthly", "seti_1"),
    ).resolves.toMatchObject({ ok: true });
    expect(stripe.subscriptions.create.mock.calls[0][0]).not.toHaveProperty(
      "discounts",
    );
  });
});
