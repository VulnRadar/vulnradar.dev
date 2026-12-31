/**
 * checkTrialEligibility: one test per reason it can give, each with its
 * sentence, and the case where every rule says yes. The pool, the settings
 * and Stripe are faked; the SQL is proven by tests/integration.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const flags = vi.hoisted(() => ({
  compiled: true,
  BILLING_ENABLED: true,
  TRIALS_ENABLED: true,
}));
vi.mock("@/lib/config/constants", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  get BILLING_ENABLED() {
    return flags.compiled;
  },
}));
vi.mock("@/lib/config/runtime-config", () => ({
  getSettings: async () => ({
    BILLING_ENABLED: flags.BILLING_ENABLED,
    TRIALS_ENABLED: flags.TRIALS_ENABLED,
  }),
}));

const invoicesList = vi.fn();
const stripeState = vi.hoisted(() => ({ on: true }));
vi.mock("@/lib/billing/stripe", () => ({
  getStripe: () =>
    stripeState.on ? { invoices: { list: invoicesList } } : null,
}));

process.env.AUTH_SECRET = "trial-eligibility-test-secret";

const { checkTrialEligibility, TRIAL_REFUSAL_TEXT } =
  await import("@/lib/billing/trial-eligibility");
const { trialHash } = await import("@/lib/billing/trial-claims");

function userRow(over: Record<string, unknown> = {}) {
  return {
    email: "dev@example.com",
    email_verified_at: new Date(),
    disabled_at: null,
    role: "user",
    stripe_customer_id: "cus_1",
    gifted: false,
    paid_before: false,
    used_account: false,
    has_extra: false,
    ...over,
  };
}

function answer(
  user: Record<string, unknown> = {},
  used: { account?: boolean; email?: boolean; card?: boolean } = {},
) {
  mockQuery.mockImplementation(async (sql: string) =>
    /FROM users u/.test(sql)
      ? { rows: [userRow(user)] }
      : { rows: [{ account: false, email: false, card: false, ...used }] },
  );
}

beforeEach(() => {
  mockQuery.mockReset();
  invoicesList.mockReset();
  invoicesList.mockResolvedValue({ data: [] });
  Object.assign(flags, {
    compiled: true,
    BILLING_ENABLED: true,
    TRIALS_ENABLED: true,
  });
  stripeState.on = true;
  answer();
});

const check = (
  over: { impersonatedBy?: number; cardFingerprint?: string } = {},
) => checkTrialEligibility({ userId: 7, ...over });

describe("checkTrialEligibility", () => {
  it("lets a verified account that never paid or trialled start one", async () => {
    expect(await check({ cardFingerprint: "fp_new" })).toEqual({ ok: true });
    expect(invoicesList).toHaveBeenCalledWith({
      customer: "cus_1",
      status: "paid",
      limit: 100,
    });
  });

  it.each([
    [
      "trials_off",
      () => {
        flags.TRIALS_ENABLED = false;
      },
      {},
    ],
    [
      "trials_off",
      () => {
        flags.BILLING_ENABLED = false;
      },
      {},
    ],
    [
      "trials_off",
      () => {
        flags.compiled = false;
      },
      {},
    ],
    ["impersonating", () => {}, { impersonatedBy: 3 }],
    ["disabled", () => answer({ disabled_at: new Date() }), {}],
    ["staff", () => answer({ role: "admin" }), {}],
    ["unverified", () => answer({ email_verified_at: null }), {}],
    ["gifted", () => answer({ gifted: true }), {}],
    ["disposable_email", () => answer({ email: "someone@mailinator.com" }), {}],
    ["paid_before", () => answer({ paid_before: true }), {}],
    [
      "paid_before",
      () => invoicesList.mockResolvedValue({ data: [{ amount_paid: 900 }] }),
      {},
    ],
    ["used_account", () => answer({ used_account: true }), {}],
    ["used_email", () => answer({}, { email: true }), {}],
    [
      "used_card",
      () => answer({}, { card: true }),
      { cardFingerprint: "fp_old" },
    ],
  ] as const)(
    "refuses with %s and its sentence",
    async (reason, setup, over) => {
      setup();
      expect(await check(over)).toEqual({
        ok: false,
        reason,
        message: TRIAL_REFUSAL_TEXT[reason],
      });
    },
  );

  it("names the account when its own claim landed between the two reads", async () => {
    answer({}, { account: true, email: true });
    expect(await check()).toMatchObject({ reason: "used_account" });
  });

  it("asks about the address and the card by their keyed digests", async () => {
    await check({ cardFingerprint: "fp_x" });
    const used = mockQuery.mock.calls.find(([sql]) =>
      /email_hash = \$1/.test(sql),
    )!;
    expect(used[1]).toEqual([
      trialHash("dev@example.com"),
      trialHash("fp_x"),
      expect.any(Number),
    ]);
  });

  it("skips the used checks for an account staff allowed one more trial", async () => {
    answer(
      { used_account: true, has_extra: true },
      { email: true, card: true },
    );
    expect(await check({ cardFingerprint: "fp_old" })).toEqual({ ok: true });
  });

  it("does not count a zero amount invoice as paying", async () => {
    invoicesList.mockResolvedValue({ data: [{ amount_paid: 0 }] });
    expect(await check()).toEqual({ ok: true });
  });

  it("skips the Stripe check when there is no customer or no Stripe", async () => {
    answer({ stripe_customer_id: null });
    expect(await check()).toEqual({ ok: true });
    stripeState.on = false;
    answer();
    expect(await check()).toEqual({ ok: true });
    expect(invoicesList).not.toHaveBeenCalled();
  });

  it("throws rather than answering when Stripe fails", async () => {
    invoicesList.mockRejectedValue(new Error("stripe down"));
    await expect(check()).rejects.toThrow("stripe down");
  });

  it("writes every sentence without a dash", () => {
    for (const text of Object.values(TRIAL_REFUSAL_TEXT)) {
      expect(text).not.toMatch(/[–—·]/);
    }
  });
});
