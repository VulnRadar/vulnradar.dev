import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * /donate takes a card from anyone, with no account. Pinned here: what is
 * refused before Stripe is asked for anything, and that the payment carries
 * nothing but the amount, the receipt address and the donation mark.
 */
vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));

const getSession = vi.fn();
vi.mock("@/lib/auth/auth", () => ({ getSession: () => getSession() }));

const create = vi.fn();
let stripe: unknown = { paymentIntents: { create } };
vi.mock("@/lib/billing/stripe", () => ({ getStripe: () => stripe }));

const config = vi.hoisted(() => ({ url: "https://vulnradar.dev", bot: false }));
vi.mock("@/lib/config/constants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config/constants")>()),
  get APP_URL() {
    return config.url;
  },
  get TURNSTILE_ENABLED() {
    return config.bot;
  },
}));

const checkRateLimit = vi.fn();
vi.mock("@/lib/rate-limiting/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limiting/rate-limit")>()),
  checkRateLimit: (...args: unknown[]) => checkRateLimit(...args),
}));
vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: async () => "203.0.113.9",
  rateLimitIpKey: (ip: string) => ip,
}));
const verifyTurnstile = vi.fn();
vi.mock("@/lib/auth/turnstile", () => ({
  verifyTurnstile: (...args: unknown[]) => verifyTurnstile(...args),
}));
vi.mock("@/lib/logging/log", () => ({ logError: vi.fn() }));

const { createDonationPaymentIntent } = await import("@/app/actions/donate");

const donation = { amountCents: 1000, email: "", turnstileToken: null };

beforeEach(() => {
  vi.clearAllMocks();
  stripe = { paymentIntents: { create } };
  config.url = "https://vulnradar.dev";
  config.bot = false;
  getSession.mockResolvedValue(null);
  create.mockResolvedValue({ client_secret: "cs_1" });
  checkRateLimit.mockResolvedValue({ allowed: true });
});

describe("createDonationPaymentIntent", () => {
  it("refuses staff who are signed in as somebody else", async () => {
    getSession.mockResolvedValue({ userId: 7, impersonatedBy: 1 });
    await expect(createDonationPaymentIntent(donation)).rejects.toThrow(
      /impersonation/,
    );
    expect(create).not.toHaveBeenCalled();
  });

  it("starts a plain payment tied to nobody", async () => {
    expect(
      await createDonationPaymentIntent({
        ...donation,
        email: " ada@example.org ",
      }),
    ).toEqual({ ok: true, clientSecret: "cs_1" });
    expect(create).toHaveBeenCalledWith({
      amount: 1000,
      currency: "usd",
      description: "Donation to VulnRadar",
      metadata: { purpose: "donation" },
      automatic_payment_methods: { enabled: true },
      receipt_email: "ada@example.org",
    });
  });

  it("sends no receipt address when none was given", async () => {
    await createDonationPaymentIntent(donation);
    expect(create.mock.calls[0][0]).not.toHaveProperty("receipt_email");
  });

  it.each([499, 100_001, 10.5, -500, NaN, "1000", null])(
    "refuses the amount %s",
    async (amountCents) => {
      expect(
        await createDonationPaymentIntent({
          ...donation,
          amountCents: amountCents as number,
        }),
      ).toEqual({ ok: false, reason: "amount" });
      expect(create).not.toHaveBeenCalled();
    },
  );

  it("refuses a broken email, a busy address and a failed bot check", async () => {
    expect(
      await createDonationPaymentIntent({ ...donation, email: "nope" }),
    ).toEqual({ ok: false, reason: "email" });

    checkRateLimit.mockResolvedValueOnce({ allowed: false });
    expect(await createDonationPaymentIntent(donation)).toEqual({
      ok: false,
      reason: "tooMany",
    });
    expect(checkRateLimit.mock.calls[0][0].key).toBe("donate:203.0.113.9");

    config.bot = true;
    verifyTurnstile.mockResolvedValue({ ok: false, status: 400, error: "x" });
    expect(await createDonationPaymentIntent(donation)).toEqual({
      ok: false,
      reason: "botCheck",
    });
    expect(create).not.toHaveBeenCalled();
  });

  it("is closed without Stripe, and on a self-hosted copy", async () => {
    stripe = null;
    expect(await createDonationPaymentIntent(donation)).toEqual({
      ok: false,
      reason: "closed",
    });
    stripe = { paymentIntents: { create } };
    config.url = "https://scanner.example.org";
    expect(await createDonationPaymentIntent(donation)).toEqual({
      ok: false,
      reason: "closed",
    });
    expect(create).not.toHaveBeenCalled();
  });

  it("says it failed when Stripe refuses", async () => {
    create.mockRejectedValue(new Error("no"));
    expect(await createDonationPaymentIntent(donation)).toEqual({
      ok: false,
      reason: "failed",
    });
  });
});
