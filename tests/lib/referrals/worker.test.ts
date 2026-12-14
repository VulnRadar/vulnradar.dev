import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  on: true,
  stripe: {} as object | null,
  order: [] as string[],
}));

vi.mock("@/lib/referrals/program", () => ({
  isReferralProgramOn: async () => state.on,
}));
vi.mock("@/lib/billing/stripe", () => ({ getStripe: () => state.stripe }));

const passes = vi.hoisted(() => ({
  runPayoutPass: vi.fn(async () => {
    state.order.push("payout");
  }),
  runExpiryPass: vi.fn(async () => {
    state.order.push("expiry");
  }),
  runReferralMailPass: vi.fn(async () => {
    state.order.push("mail");
  }),
}));
vi.mock("@/lib/referrals/payout", () => ({
  runPayoutPass: passes.runPayoutPass,
  runExpiryPass: passes.runExpiryPass,
}));
vi.mock("@/lib/referrals/mailer", () => ({
  runReferralMailPass: passes.runReferralMailPass,
}));
const logError = vi.hoisted(() => vi.fn());
vi.mock("@/lib/logging/log", () => ({ logError }));

const {
  runReferralPass,
  schedulePeriodicReferralPass,
  stopPeriodicReferralPass,
  REFERRAL_PASS_INTERVAL_MS,
} = await import("@/lib/referrals/worker");

beforeEach(() => {
  state.on = true;
  state.stripe = {};
  state.order = [];
  vi.clearAllMocks();
});

afterEach(() => {
  stopPeriodicReferralPass();
  vi.useRealTimers();
});

describe("runReferralPass", () => {
  it("runs the payout, the expiry and the mail, in that order", async () => {
    await runReferralPass();
    expect(state.order).toEqual(["payout", "expiry", "mail"]);
    expect(passes.runPayoutPass).toHaveBeenCalledWith(state.stripe);
  });

  it("does nothing while the program is off", async () => {
    state.on = false;
    await runReferralPass();
    expect(state.order).toEqual([]);
  });

  it("does nothing when Stripe is not configured", async () => {
    state.stripe = null;
    await runReferralPass();
    expect(state.order).toEqual([]);
  });

  it("still sends the mail when the payout pass throws", async () => {
    passes.runPayoutPass.mockRejectedValueOnce(new Error("db down"));
    await runReferralPass();
    expect(state.order).toEqual(["expiry", "mail"]);
    expect(logError).toHaveBeenCalledWith(
      "referrals",
      "the referral payout pass failed",
      expect.any(Error),
    );
  });
});

describe("schedulePeriodicReferralPass", () => {
  it("ticks every 15 minutes until stopped", async () => {
    vi.useFakeTimers();
    schedulePeriodicReferralPass();
    expect(REFERRAL_PASS_INTERVAL_MS).toBe(15 * 60 * 1000);
    await vi.advanceTimersByTimeAsync(REFERRAL_PASS_INTERVAL_MS);
    expect(passes.runPayoutPass).toHaveBeenCalledTimes(1);
    stopPeriodicReferralPass();
    await vi.advanceTimersByTimeAsync(REFERRAL_PASS_INTERVAL_MS);
    expect(passes.runPayoutPass).toHaveBeenCalledTimes(1);
  });

  it("re-arming replaces the timer rather than adding a second", async () => {
    vi.useFakeTimers();
    schedulePeriodicReferralPass();
    schedulePeriodicReferralPass();
    await vi.advanceTimersByTimeAsync(REFERRAL_PASS_INTERVAL_MS);
    expect(passes.runPayoutPass).toHaveBeenCalledTimes(1);
  });
});
