import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.fn();
vi.mock("@/lib/database/db", () => ({ default: { query } }));

let settings: Record<string, unknown> = {};
vi.mock("@/lib/config/runtime-config", () => ({
  getSettings: async (keys: string[]) =>
    Object.fromEntries(keys.map((k) => [k, settings[k]])),
  getSetting: async (key: string) => settings[key],
}));

const checkTrialEligibility = vi.fn();
vi.mock("@/lib/billing/trial-eligibility", () => ({
  checkTrialEligibility: (...args: unknown[]) => checkTrialEligibility(...args),
  isTrialProgramOn: async () =>
    Boolean(settings.BILLING_ENABLED && settings.TRIALS_ENABLED),
}));

vi.mock("server-only", () => ({}));

vi.mock("@/lib/config/constants", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  BILLING_ENABLED: true,
}));

const { PRODUCTS } = await import("@/lib/billing/catalog");
const { trialOfferFor, trialNoticeFor } =
  await import("@/lib/billing/trial-offer");

beforeEach(() => {
  vi.clearAllMocks();
  settings = {
    BILLING_ENABLED: true,
    TRIALS_ENABLED: true,
    TRIAL_DAYS: 7,
    TRIAL_REMINDER_HOURS: 48,
    REFERRALS_ENABLED: true,
    REFERRAL_DISCOUNT_PERCENT: 50,
  };
});

describe("trialOfferFor", () => {
  it("offers a signed-out visitor the configured days without asking who they are", async () => {
    settings.TRIAL_DAYS = 10;
    await expect(trialOfferFor(null)).resolves.toEqual({
      days: 10,
      eligible: true,
    });
    expect(checkTrialEligibility).not.toHaveBeenCalled();
  });

  it("offers an eligible member the trial", async () => {
    checkTrialEligibility.mockResolvedValue({ ok: true });
    await expect(trialOfferFor(5)).resolves.toEqual({
      days: 7,
      eligible: true,
    });
    expect(checkTrialEligibility).toHaveBeenCalledWith({ userId: 5 });
  });

  it("asks with the impersonating admin, so an impersonation is never eligible", async () => {
    checkTrialEligibility.mockResolvedValue({
      ok: false,
      reason: "impersonating",
      message: "no",
    });
    await expect(trialOfferFor(5, 1)).resolves.toEqual({
      days: 7,
      eligible: false,
    });
    expect(checkTrialEligibility).toHaveBeenCalledWith({
      userId: 5,
      impersonatedBy: 1,
    });
  });

  it("still reports the program to an ineligible member, so the FAQ can say trials exist", async () => {
    for (const reason of ["used_account", "paid_before", "gifted", "staff"]) {
      checkTrialEligibility.mockResolvedValue({
        ok: false,
        reason,
        message: "no",
      });
      await expect(trialOfferFor(5)).resolves.toEqual({
        days: 7,
        eligible: false,
      });
    }
  });

  it("offers nothing while trials are off, and does not look anyone up", async () => {
    settings.TRIALS_ENABLED = false;
    await expect(trialOfferFor(null)).resolves.toBeNull();
    await expect(trialOfferFor(5)).resolves.toBeNull();
    expect(checkTrialEligibility).not.toHaveBeenCalled();
  });

  it("offers nothing while runtime billing is off", async () => {
    settings.BILLING_ENABLED = false;
    await expect(trialOfferFor(null)).resolves.toBeNull();
  });
});

describe("trialNoticeFor", () => {
  const endsAt = new Date(Date.now() + 40 * 3_600_000);

  it("asks only for a trialing claim inside the reminder window", async () => {
    query.mockResolvedValue({
      rows: [
        { plan: "pro_supporter", billing_interval: "month", trial_end: endsAt },
      ],
    });
    const notice = await trialNoticeFor(9);
    expect(notice).toEqual({
      planName: "Pro",
      endsAt: endsAt.toISOString(),
      amountCents: 1000,
      interval: "month",
    });
    const [sql, params] = query.mock.calls[0];
    // A canceled claim is not 'trialing', so it never reminds of a charge.
    expect(sql).toContain("state = 'trialing'");
    expect(sql).toContain("trial_end <= NOW()");
    expect(params).toEqual([9, 48]);
  });

  it("states the discounted first invoice for a referred member, the way the checkout and the mail do", async () => {
    query.mockResolvedValue({
      rows: [
        {
          plan: "pro_supporter",
          billing_interval: "year",
          trial_end: endsAt,
          referred: true,
        },
      ],
    });
    const yearly = PRODUCTS.find(
      (p) => p.planId === "pro_supporter" && p.interval === "year",
    )!;
    const notice = await trialNoticeFor(9);
    // 50% of the MONTHLY price ($10), off whatever interval was bought.
    expect(notice?.amountCents).toBe(yearly.priceInCents - 500);
    // The referral is read from a live, not-on-hold signed_up row.
    expect(query.mock.calls[0][0]).toMatch(
      /r\.state = 'signed_up' AND NOT r\.on_hold/,
    );
  });

  it("states the full price when the referral program is off or the member was not referred", async () => {
    const row = {
      plan: "pro_supporter",
      billing_interval: "month",
      trial_end: endsAt,
    };
    query.mockResolvedValue({ rows: [{ ...row, referred: false }] });
    expect((await trialNoticeFor(9))?.amountCents).toBe(1000);
    settings.REFERRALS_ENABLED = false;
    query.mockResolvedValue({ rows: [{ ...row, referred: true }] });
    expect((await trialNoticeFor(9))?.amountCents).toBe(1000);
  });

  it("uses the reminder window from the setting", async () => {
    settings.TRIAL_REMINDER_HOURS = 72;
    query.mockResolvedValue({ rows: [] });
    await trialNoticeFor(9);
    expect(query.mock.calls[0][1]).toEqual([9, 72]);
  });

  it("prices a yearly trial at the yearly product", async () => {
    query.mockResolvedValue({
      rows: [
        { plan: "core_supporter", billing_interval: "year", trial_end: endsAt },
      ],
    });
    const notice = await trialNoticeFor(9);
    expect(notice?.interval).toBe("year");
    expect(notice?.amountCents).toBeGreaterThan(1000);
  });

  it("is null when there is no such claim", async () => {
    query.mockResolvedValue({ rows: [] });
    await expect(trialNoticeFor(9)).resolves.toBeNull();
  });

  it("is null for a plan the catalog does not know", async () => {
    query.mockResolvedValue({
      rows: [{ plan: "legacy", billing_interval: "month", trial_end: endsAt }],
    });
    await expect(trialNoticeFor(9)).resolves.toBeNull();
  });

  it("is null while runtime billing is off", async () => {
    settings.BILLING_ENABLED = false;
    await expect(trialNoticeFor(9)).resolves.toBeNull();
    expect(query).not.toHaveBeenCalled();
  });

  it("still answers with the trial program switched off, so a promised charge is never hidden", async () => {
    settings.TRIALS_ENABLED = false;
    query.mockResolvedValue({
      rows: [
        { plan: "pro_supporter", billing_interval: "month", trial_end: endsAt },
      ],
    });
    await expect(trialNoticeFor(9)).resolves.not.toBeNull();
  });
});
