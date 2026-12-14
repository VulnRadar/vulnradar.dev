import { describe, it, expect, vi, beforeEach } from "vitest";

const compiled = vi.hoisted(() => ({ BILLING_ENABLED: true }));
vi.mock("@/lib/config/constants", () => ({
  get BILLING_ENABLED() {
    return compiled.BILLING_ENABLED;
  },
}));

const stored = vi.hoisted(() => ({}) as Record<string, unknown>);
vi.mock("@/lib/config/runtime-config", async () => {
  const { SETTINGS_REGISTRY } = await import("@/lib/config/registry");
  return {
    getSettings: vi.fn(async (keys: string[]) =>
      Object.fromEntries(
        keys.map((k) => [
          k,
          k in stored
            ? stored[k]
            : SETTINGS_REGISTRY[k as keyof typeof SETTINGS_REGISTRY].default,
        ]),
      ),
    ),
  };
});

import {
  isReferralProgramOn,
  readReferralSettings,
  referralLedgerRuns,
} from "@/lib/referrals/program";

beforeEach(() => {
  compiled.BILLING_ENABLED = true;
  for (const key of Object.keys(stored)) delete stored[key];
});

describe("isReferralProgramOn", () => {
  it("is off as shipped: REFERRALS_ENABLED starts false", async () => {
    expect(await isReferralProgramOn()).toBe(false);
  });

  it("is on only when all three switches are", async () => {
    stored.REFERRALS_ENABLED = true;
    expect(await isReferralProgramOn()).toBe(true);
  });

  it("is off when the runtime billing switch is off", async () => {
    stored.REFERRALS_ENABLED = true;
    stored.BILLING_ENABLED = false;
    expect(await isReferralProgramOn()).toBe(false);
  });

  it("is off when the build has billing compiled out, whatever the settings say", async () => {
    stored.REFERRALS_ENABLED = true;
    compiled.BILLING_ENABLED = false;
    expect(await isReferralProgramOn()).toBe(false);
  });
});

describe("referralLedgerRuns", () => {
  it("runs with REFERRALS_ENABLED off, which is how it ships", async () => {
    expect(await referralLedgerRuns()).toBe(true);
  });

  it("stops when the runtime billing switch is off", async () => {
    stored.BILLING_ENABLED = false;
    expect(await referralLedgerRuns()).toBe(false);
  });

  it("stops when the build has billing compiled out", async () => {
    compiled.BILLING_ENABLED = false;
    expect(await referralLedgerRuns()).toBe(false);
  });
});

describe("readReferralSettings", () => {
  it("returns the shipped numbers", async () => {
    expect(await readReferralSettings()).toEqual({
      discountPercent: 50,
      rewardPercent: 50,
      holdDays: 30,
      attributionDays: 30,
      discountWindowDays: 90,
      maxRewardsPerYear: 12,
      lifetimeCapCents: 24000,
      creditExpiryDays: 365,
      signupsPerCodePerDay: 20,
    });
  });

  it("follows an admin's edit", async () => {
    stored.REFERRAL_HOLD_DAYS = 45;
    expect((await readReferralSettings()).holdDays).toBe(45);
  });
});
