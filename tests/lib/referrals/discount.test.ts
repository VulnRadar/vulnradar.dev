/**
 * referralDiscountFor: one test per rule of RF2 that can say no, and the one
 * case where every rule says yes. The pool, the settings, the program switch
 * and Stripe are faked; the SQL itself is not what is proven here.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";
import { PRODUCTS, type Product } from "@/lib/billing/catalog";

vi.mock("server-only", () => ({}));

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const program = vi.hoisted(() => ({ on: true }));
vi.mock("@/lib/referrals/program", () => ({
  isReferralProgramOn: async () => program.on,
}));

const settings = vi.hoisted(() => ({
  REFERRAL_DISCOUNT_PERCENT: 50,
  REFERRAL_DISCOUNT_WINDOW_DAYS: 90,
}));
vi.mock("@/lib/config/runtime-config", () => ({
  getSettings: async () => ({ ...settings }),
}));

const { referralDiscountFor } = await import("@/lib/referrals/discount");

const DAY = 24 * 60 * 60 * 1000;
const product = (id: string) => PRODUCTS.find((p) => p.id === id) as Product;

const invoicesList = vi.fn();
const couponsRetrieve = vi.fn();
const couponsCreate = vi.fn();
const stripe = {
  invoices: { list: invoicesList },
  coupons: { retrieve: couponsRetrieve, create: couponsCreate },
} as unknown as Stripe;

function referralRow(over: Record<string, unknown> = {}) {
  return {
    id: "41",
    state: "signed_up",
    on_hold: false,
    created_at: new Date(Date.now() - 5 * DAY),
    email_verified_at: new Date(),
    paid_before: false,
    ...over,
  };
}

const ask = (productId = "core_supporter_monthly", customerId = "cus_1") =>
  referralDiscountFor(7, {
    stripe,
    product: product(productId),
    customerId,
  });

beforeEach(() => {
  program.on = true;
  settings.REFERRAL_DISCOUNT_PERCENT = 50;
  settings.REFERRAL_DISCOUNT_WINDOW_DAYS = 90;
  mockQuery.mockReset();
  invoicesList.mockReset();
  couponsRetrieve.mockReset();
  couponsCreate.mockReset();
  mockQuery.mockResolvedValue({ rows: [referralRow()] });
  invoicesList.mockResolvedValue({ data: [] });
  couponsRetrieve.mockResolvedValue({});
});

describe("referralDiscountFor", () => {
  it("answers with the plan's coupon when every rule passes", async () => {
    await expect(ask()).resolves.toEqual({
      referralId: "41",
      couponId: "vr_referral_core_supporter_250",
      amountCents: 250,
    });
    expect(mockQuery.mock.calls[0][1]).toEqual([7]);
  });

  it("hands a trial subscription the repeating variant of the same amount", async () => {
    await expect(
      referralDiscountFor(7, {
        stripe,
        product: product("core_supporter_monthly"),
        customerId: "cus_1",
        trial: true,
      }),
    ).resolves.toEqual({
      referralId: "41",
      couponId: "vr_referral_trial_core_supporter_250",
      amountCents: 250,
    });
    expect(couponsRetrieve).toHaveBeenCalledWith(
      "vr_referral_trial_core_supporter_250",
    );
  });

  it("takes the same amount off a yearly plan as a monthly one", async () => {
    await expect(ask("core_supporter_yearly")).resolves.toMatchObject({
      couponId: "vr_referral_core_supporter_250",
      amountCents: 250,
    });
  });

  it("is null while the program is off, before reading anything", async () => {
    program.on = false;
    await expect(ask()).resolves.toBeNull();
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("is null for an account that came in without a referral", async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    await expect(ask()).resolves.toBeNull();
  });

  it("is null while the referral is on hold", async () => {
    mockQuery.mockResolvedValue({ rows: [referralRow({ on_hold: true })] });
    await expect(ask()).resolves.toBeNull();
  });

  it("is null for a rejected referral", async () => {
    mockQuery.mockResolvedValue({ rows: [referralRow({ state: "rejected" })] });
    await expect(ask()).resolves.toBeNull();
  });

  it("is null once the referral has already converted", async () => {
    mockQuery.mockResolvedValue({
      rows: [referralRow({ state: "converted" })],
    });
    await expect(ask()).resolves.toBeNull();
  });

  it("is null once the discount window has passed", async () => {
    mockQuery.mockResolvedValue({
      rows: [referralRow({ created_at: new Date(Date.now() - 91 * DAY) })],
    });
    await expect(ask()).resolves.toBeNull();
    settings.REFERRAL_DISCOUNT_WINDOW_DAYS = 120;
    await expect(ask()).resolves.not.toBeNull();
  });

  it("is null for an unverified account", async () => {
    mockQuery.mockResolvedValue({
      rows: [referralRow({ email_verified_at: null })],
    });
    await expect(ask()).resolves.toBeNull();
  });

  it("is null for an account the ledger or billing history has seen pay", async () => {
    mockQuery.mockResolvedValue({ rows: [referralRow({ paid_before: true })] });
    await expect(ask()).resolves.toBeNull();
  });

  it("is null when the Stripe customer already has a paid invoice", async () => {
    invoicesList.mockResolvedValue({ data: [{ amount_paid: 500 }] });
    await expect(ask()).resolves.toBeNull();
    expect(invoicesList).toHaveBeenCalledWith(
      expect.objectContaining({ customer: "cus_1", status: "paid" }),
    );
    expect(couponsRetrieve).not.toHaveBeenCalled();
  });

  it("does not count a paid invoice of zero as paying", async () => {
    invoicesList.mockResolvedValue({ data: [{ amount_paid: 0 }] });
    await expect(ask()).resolves.not.toBeNull();
  });

  it("skips the invoice check for an account with no Stripe customer yet", async () => {
    await expect(
      referralDiscountFor(7, {
        stripe,
        product: product("pro_supporter_monthly"),
        customerId: null,
      }),
    ).resolves.toMatchObject({ amountCents: 500 });
    expect(invoicesList).not.toHaveBeenCalled();
  });

  it("is null when the percent is set to 0", async () => {
    settings.REFERRAL_DISCOUNT_PERCENT = 0;
    await expect(ask()).resolves.toBeNull();
  });

  it("throws when the coupon cannot be had, for the caller to drop", async () => {
    couponsRetrieve.mockRejectedValue({ statusCode: 503 });
    await expect(ask()).rejects.toEqual({ statusCode: 503 });
  });
});
