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
    expect(referralDiscountCents(plan("pro"), 50)).toBe(450);
    expect(referralDiscountCents(plan("team"), 50)).toBe(1450);
    expect(referralDiscountCents(plan("business"), 50)).toBe(3950);
  });

  it("follows a settings change", () => {
    expect(referralDiscountCents(plan("pro"), 30)).toBe(270);
    expect(referralDiscountCents(plan("team"), 25)).toBe(725);
  });
});

describe("referralCouponId", () => {
  it("names the plan and the amount, so a new amount is a new coupon", () => {
    expect(referralCouponId(plan("pro"), 250)).toBe("vr_referral_pro_250");
    expect(referralCouponId(plan("pro"), 150)).not.toBe(
      referralCouponId(plan("pro"), 250),
    );
  });
});

describe("getOrCreateReferralCoupon", () => {
  it("reuses a coupon Stripe already has and creates nothing", async () => {
    retrieve.mockResolvedValue({ id: "vr_referral_team_1450" });
    await expect(
      getOrCreateReferralCoupon(stripe, plan("team"), 50),
    ).resolves.toEqual({
      couponId: "vr_referral_team_1450",
      amountCents: 1450,
    });
    expect(retrieve).toHaveBeenCalledWith("vr_referral_team_1450");
    expect(create).not.toHaveBeenCalled();
  });

  it("creates a once-only usd amount_off coupon with an idempotency key when missing", async () => {
    retrieve.mockRejectedValue({ code: "resource_missing", statusCode: 404 });
    create.mockResolvedValue({});
    await getOrCreateReferralCoupon(stripe, plan("business"), 50);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "vr_referral_business_3950",
        amount_off: 3950,
        currency: "usd",
        duration: "once",
      }),
      {
        idempotencyKey: expect.stringContaining("vr_referral_business_3950"),
      },
    );
  });

  it("never creates after a lookup that failed for any reason but missing", async () => {
    retrieve.mockRejectedValue({ statusCode: 500 });
    await expect(
      getOrCreateReferralCoupon(stripe, plan("pro"), 50),
    ).rejects.toEqual({ statusCode: 500 });
    expect(create).not.toHaveBeenCalled();
  });

  it("takes a coupon another checkout created a moment earlier", async () => {
    retrieve.mockRejectedValue({ code: "resource_missing" });
    create.mockRejectedValue({ code: "resource_already_exists" });
    await expect(
      getOrCreateReferralCoupon(stripe, plan("pro"), 50),
    ).resolves.toEqual({
      couponId: "vr_referral_pro_450",
      amountCents: 450,
    });
  });
});

describe("getOrCreateReferralTrialCoupon", () => {
  it("has its own id, so it never collides with the once coupon of the same amount", () => {
    expect(referralTrialCouponId(plan("team"), 500)).toBe(
      "vr_referral_trial_team_500",
    );
    expect(referralTrialCouponId(plan("team"), 500)).not.toBe(
      referralCouponId(plan("team"), 500),
    );
  });

  it("creates the same amount repeating for one month, so the $0 trial invoice does not spend it", async () => {
    retrieve.mockRejectedValue({ code: "resource_missing", statusCode: 404 });
    create.mockResolvedValue({});
    await expect(
      getOrCreateReferralTrialCoupon(stripe, plan("team"), 50),
    ).resolves.toEqual({
      couponId: "vr_referral_trial_team_1450",
      amountCents: 1450,
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "vr_referral_trial_team_1450",
        amount_off: 1450,
        currency: "usd",
        duration: "repeating",
        duration_in_months: 1,
      }),
      {
        idempotencyKey: expect.stringContaining("vr_referral_trial_team_1450"),
      },
    );
  });

  it("reuses the trial coupon Stripe already has", async () => {
    retrieve.mockResolvedValue({ id: "vr_referral_trial_pro_450" });
    await getOrCreateReferralTrialCoupon(stripe, plan("pro"), 50);
    expect(retrieve).toHaveBeenCalledWith("vr_referral_trial_pro_450");
    expect(create).not.toHaveBeenCalled();
  });
});
