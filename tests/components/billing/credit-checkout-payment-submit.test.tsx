// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, renderHook } from "@testing-library/react";
import "../../_helpers/dom";
import { Intl } from "../../_helpers/intl";
import { getMessages } from "@/lib/i18n/messages";

/**
 * usePaymentSubmit is the submit path both Stripe checkouts share. What it
 * decides is what a customer is told about a card they just typed in, so each
 * outcome of Stripe's two calls is pinned here: the message shown, and that
 * the button is released again on every failure.
 */
const stripe = vi.hoisted(() => ({
  submit: vi.fn(),
  confirmPayment: vi.fn(),
  getValue: vi.fn(),
}));

vi.mock("@stripe/react-stripe-js", () => ({
  useStripe: () => ({ confirmPayment: stripe.confirmPayment }),
  useElements: () => ({
    submit: stripe.submit,
    getElement: (type: string) =>
      type === "address" ? { getValue: stripe.getValue } : null,
  }),
}));

/** What the Address Element hands back once every field it asks for is filled. */
const COMPLETE_ADDRESS = {
  complete: true,
  value: {
    name: "Ada Lovelace",
    address: {
      line1: "1 Peachtree St",
      line2: null,
      city: "Atlanta",
      state: "GA",
      postal_code: "30303",
      country: "US",
    },
  },
};

const { usePaymentSubmit } =
  await import("@/components/billing/use-payment-submit");

// The two fallbacks are catalog sentences now: read them the way the page does.
const { errors: CHECKOUT_ERRORS } = (await getMessages("en")).billing;

const NOT_COMPLETED = "Your bank did not complete the payment.";

beforeEach(() => {
  stripe.submit.mockReset();
  stripe.confirmPayment.mockReset();
  stripe.getValue.mockReset();
  stripe.getValue.mockResolvedValue(COMPLETE_ADDRESS);
});

function started() {
  const hook = renderHook(() => usePaymentSubmit(), { wrapper: Intl });
  act(() => {
    expect(hook.result.current.begin()).toBe(true);
  });
  expect(hook.result.current.isProcessing).toBe(true);
  return hook;
}

describe("usePaymentSubmit", () => {
  it("passes valid card details and hands back the billing address", async () => {
    stripe.submit.mockResolvedValue({});
    const { result } = started();
    let billing: unknown = null;
    await act(async () => {
      billing = await result.current.validateCard();
    });
    expect(billing).toEqual({
      name: "Ada Lovelace",
      address: { ...COMPLETE_ADDRESS.value.address, line2: "" },
    });
    expect(result.current.error).toBeNull();
    expect(result.current.isProcessing).toBe(true);
  });

  it("blocks the submit while the billing address is incomplete", async () => {
    stripe.submit.mockResolvedValue({});
    stripe.getValue.mockResolvedValue({ ...COMPLETE_ADDRESS, complete: false });
    const { result } = started();
    await act(async () => {
      expect(await result.current.validateCard()).toBeNull();
    });
    expect(result.current.error).toBe(CHECKOUT_ERRORS.addressIncomplete);
    expect(result.current.isProcessing).toBe(false);
  });

  it("shows Stripe's own card error, or the shared fallback when it gave none", async () => {
    for (const [given, shown] of [
      ["Your card number is incomplete.", "Your card number is incomplete."],
      [undefined, CHECKOUT_ERRORS.cardInvalid],
    ]) {
      stripe.submit.mockResolvedValue({ error: { message: given } });
      const { result } = started();
      await act(async () => {
        expect(await result.current.validateCard()).toBeNull();
      });
      expect(result.current.error).toBe(shown);
      expect(result.current.isProcessing).toBe(false);
    }
  });

  it.each(["succeeded", "processing"])(
    "treats a %s intent as paid, and returns to the success page for its kind",
    async (status) => {
      stripe.confirmPayment.mockResolvedValue({ paymentIntent: { status } });
      const { result } = started();
      await act(async () => {
        expect(
          await result.current.confirm(
            "pi_secret",
            "/checkout/success?kind=ai",
            "x",
          ),
        ).toBe(true);
      });
      const [args] = stripe.confirmPayment.mock.calls[0];
      expect(args.clientSecret).toBe("pi_secret");
      expect(args.redirect).toBe("if_required");
      expect(args.confirmParams.return_url).toMatch(
        /\/checkout\/success\?kind=ai$/,
      );
    },
  );

  it("says nothing was charged when Stripe errors without a message", async () => {
    stripe.confirmPayment.mockResolvedValue({ error: {} });
    const { result } = started();
    await act(async () => {
      expect(
        await result.current.confirm(
          "s",
          "/checkout/success?kind=ai",
          NOT_COMPLETED,
        ),
      ).toBe(false);
    });
    expect(result.current.error).toBe(CHECKOUT_ERRORS.stripeSilent);
    expect(result.current.isProcessing).toBe(false);
  });

  it("shows the caller's message for an intent the bank did not complete", async () => {
    stripe.confirmPayment.mockResolvedValue({
      paymentIntent: { status: "requires_payment_method" },
    });
    const { result } = started();
    await act(async () => {
      expect(
        await result.current.confirm(
          "s",
          "/checkout/success?kind=ai",
          NOT_COMPLETED,
        ),
      ).toBe(false);
    });
    expect(result.current.error).toBe(NOT_COMPLETED);
    expect(result.current.isProcessing).toBe(false);
  });
});

describe("the two checkouts", () => {
  it.each(["stripe-checkout.tsx", "credit-checkout.tsx"])(
    "%s submits through the shared hook, with no local copy of the error copy",
    (file) => {
      const source = readFileSync(
        path.join(process.cwd(), "components/billing", file),
        "utf8",
      );
      expect(source).toContain("usePaymentSubmit()");
      expect(source).not.toMatch(/await stripe\.confirmPayment\(/);
      expect(source).not.toContain("Your card details did not validate");
      expect(source).not.toContain("did not say why");
    },
  );
});
