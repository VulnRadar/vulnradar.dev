/**
 * The referee coupon: half the plan's monthly price at the shipped setting,
 * an id that changes with the amount (so a settings change makes a new coupon
 * instead of editing one a subscription already carries), looked up before it
 * is created. Stripe is faked.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";
import { getPlanById, type Plan } from "@/lib/billing/catalog";

vi.mock("server-only", () => ({}));

const {
  getOrCreateReferralCoupon,
  getOrCreateReferralTrialCoupon,
  referralCouponId,
  referralDiscountCents,
  referralTrialCouponId,
} = await import("@/lib/billing/referral-coupon");

const plan = (id: string) => getPlanById(id) as Plan;

const retrieve = vi.fn();
const create = vi.fn();
const stripe = { coupons: { retrieve, create } } as unknown as Stripe;

beforeEach(() => {
  retrieve.mockReset();
  create.mockReset();
});

describe("referralDiscountCents", () => {
  it("is half the monthly price of each paid plan at 50%", () => {
    expect(referralDiscountCents(plan("core_supporter"), 50)).toBe(250);
    expect(referralDiscountCents(plan("pro_supporter"), 50)).toBe(500);
    expect(referralDiscountCents(plan("elite_supporter"), 50)).toBe(1000);
  });

  it("follows a settings change", () => {
    expect(referralDiscountCents(plan("core_supporter"), 30)).toBe(150);
    expect(referralDiscountCents(plan("pro_supporter"), 25)).toBe(250);
  });
});

describe("referralCouponId", () => {
  it("names the plan and the amount, so a new amount is a new coupon", () => {
    expect(referralCouponId(plan("core_supporter"), 250)).toBe(
      "vr_referral_core_supporter_250",
    );
    expect(referralCouponId(plan("core_supporter"), 150)).not.toBe(
      referralCouponId(plan("core_supporter"), 250),
    );
  });
});

describe("getOrCreateReferralCoupon", () => {
  it("reuses a coupon Stripe already has and creates nothing", async () => {
    retrieve.mockResolvedValue({ id: "vr_referral_pro_supporter_500" });
    await expect(
      getOrCreateReferralCoupon(stripe, plan("pro_supporter"), 50),
    ).resolves.toEqual({
      couponId: "vr_referral_pro_supporter_500",
      amountCents: 500,
    });
    expect(retrieve).toHaveBeenCalledWith("vr_referral_pro_supporter_500");
    expect(create).not.toHaveBeenCalled();
  });

  it("creates a once-only usd amount_off coupon with an idempotency key when missing", async () => {
    retrieve.mockRejectedValue({ code: "resource_missing", statusCode: 404 });
    create.mockResolvedValue({});
    await getOrCreateReferralCoupon(stripe, plan("elite_supporter"), 50);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "vr_referral_elite_supporter_1000",
        amount_off: 1000,
        currency: "usd",
        duration: "once",
      }),
      {
        idempotencyKey: expect.stringContaining(
          "vr_referral_elite_supporter_1000",
        ),
      },
    );
  });

  it("never creates after a lookup that failed for any reason but missing", async () => {
    retrieve.mockRejectedValue({ statusCode: 500 });
    await expect(
      getOrCreateReferralCoupon(stripe, plan("core_supporter"), 50),
    ).rejects.toEqual({ statusCode: 500 });
    expect(create).not.toHaveBeenCalled();
  });

  it("takes a coupon another checkout created a moment earlier", async () => {
    retrieve.mockRejectedValue({ code: "resource_missing" });
    create.mockRejectedValue({ code: "resource_already_exists" });
    await expect(
      getOrCreateReferralCoupon(stripe, plan("core_supporter"), 50),
    ).resolves.toEqual({
      couponId: "vr_referral_core_supporter_250",
      amountCents: 250,
    });
  });
});

describe("getOrCreateReferralTrialCoupon", () => {
  it("has its own id, so it never collides with the once coupon of the same amount", () => {
    expect(referralTrialCouponId(plan("pro_supporter"), 500)).toBe(
      "vr_referral_trial_pro_supporter_500",
    );
    expect(referralTrialCouponId(plan("pro_supporter"), 500)).not.toBe(
      referralCouponId(plan("pro_supporter"), 500),
    );
  });

  it("creates the same amount repeating for one month, so the $0 trial invoice does not spend it", async () => {
    retrieve.mockRejectedValue({ code: "resource_missing", statusCode: 404 });
    create.mockResolvedValue({});
    await expect(
      getOrCreateReferralTrialCoupon(stripe, plan("pro_supporter"), 50),
    ).resolves.toEqual({
      couponId: "vr_referral_trial_pro_supporter_500",
      amountCents: 500,
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "vr_referral_trial_pro_supporter_500",
        amount_off: 500,
        currency: "usd",
        duration: "repeating",
        duration_in_months: 1,
      }),
      {
        idempotencyKey: expect.stringContaining(
          "vr_referral_trial_pro_supporter_500",
        ),
      },
    );
  });

  it("reuses the trial coupon Stripe already has", async () => {
    retrieve.mockResolvedValue({ id: "vr_referral_trial_core_supporter_250" });
    await getOrCreateReferralTrialCoupon(stripe, plan("core_supporter"), 50);
    expect(retrieve).toHaveBeenCalledWith(
      "vr_referral_trial_core_supporter_250",
    );
    expect(create).not.toHaveBeenCalled();
  });
});
