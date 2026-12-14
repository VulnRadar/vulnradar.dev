import { BILLING_ENABLED } from "@/lib/config/constants";
import { getSettings } from "@/lib/config/runtime-config";

/**
 * Whether the referral program runs at all: the compiled billing switch, the
 * runtime one and REFERRALS_ENABLED, all three. With any of them off nothing
 * referral-related renders, the referral routes answer 404, a referral link
 * goes to plain signup and the workers do nothing, which is what a
 * self-hosted instance without billing needs.
 */
export async function isReferralProgramOn(): Promise<boolean> {
  if (!BILLING_ENABLED) return false;
  const s = await getSettings(["BILLING_ENABLED", "REFERRALS_ENABLED"]);
  return s.BILLING_ENABLED && s.REFERRALS_ENABLED;
}

/**
 * Whether the money side runs: conversion, payout, expiry, reversal and the
 * earned and reversed mail. REFERRALS_ENABLED only gates the entry points, so
 * switching the program off never strands a reward that was already earned
 * (terms section 8). Billing, compiled and runtime, still has to be on.
 */
export async function referralLedgerRuns(): Promise<boolean> {
  if (!BILLING_ENABLED) return false;
  const s = await getSettings(["BILLING_ENABLED"]);
  return s.BILLING_ENABLED;
}

export interface ReferralSettings {
  discountPercent: number;
  rewardPercent: number;
  holdDays: number;
  attributionDays: number;
  discountWindowDays: number;
  maxRewardsPerYear: number;
  lifetimeCapCents: number;
  creditExpiryDays: number;
  signupsPerCodePerDay: number;
}

/** The program's numbers, as the admin set them. */
export async function readReferralSettings(): Promise<ReferralSettings> {
  const s = await getSettings([
    "REFERRAL_DISCOUNT_PERCENT",
    "REFERRAL_REWARD_PERCENT",
    "REFERRAL_HOLD_DAYS",
    "REFERRAL_ATTRIBUTION_DAYS",
    "REFERRAL_DISCOUNT_WINDOW_DAYS",
    "REFERRAL_MAX_REWARDS_PER_YEAR",
    "REFERRAL_LIFETIME_CAP_CENTS",
    "REFERRAL_CREDIT_EXPIRY_DAYS",
    "REFERRAL_SIGNUPS_PER_CODE_PER_DAY",
  ]);
  return {
    discountPercent: s.REFERRAL_DISCOUNT_PERCENT,
    rewardPercent: s.REFERRAL_REWARD_PERCENT,
    holdDays: s.REFERRAL_HOLD_DAYS,
    attributionDays: s.REFERRAL_ATTRIBUTION_DAYS,
    discountWindowDays: s.REFERRAL_DISCOUNT_WINDOW_DAYS,
    maxRewardsPerYear: s.REFERRAL_MAX_REWARDS_PER_YEAR,
    lifetimeCapCents: s.REFERRAL_LIFETIME_CAP_CENTS,
    creditExpiryDays: s.REFERRAL_CREDIT_EXPIRY_DAYS,
    signupsPerCodePerDay: s.REFERRAL_SIGNUPS_PER_CODE_PER_DAY,
  };
}
