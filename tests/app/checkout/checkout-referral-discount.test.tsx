// @vitest-environment jsdom
/**
 * /checkout/<product>: the referral discount the server answers is a line in
 * the order summary before the card form, the total is what is due after it,
 * and the card form is mounted for that amount. No answer, no line. The
 * Stripe form itself is stubbed to report the amount it was given.
 */
import "../../_helpers/dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { Intl } from "../../_helpers/intl";

const preview = vi.fn();
vi.mock("@/app/actions/trial", () => ({
  getTrialOffer: async () => null,
  getTrialNotice: async () => null,
}));
vi.mock("@/app/actions/stripe", () => ({
  previewReferralDiscount: (...args: unknown[]) => preview(...args),
}));
vi.mock("@/components/billing/stripe-checkout", () => ({
  StripeCheckout: ({ amountCents }: { amountCents: number }) => (
    <p data-testid="form-amount">{amountCents}</p>
  ),
}));
vi.mock("@/components/billing/checkout-shell", () => ({
  CheckoutShell: ({ children }: { children: ReactNode }) => (
    <main>{children}</main>
  ),
}));
vi.mock("@/lib/hooks/use-plan-limits", async () => {
  const { PLANS } = await import("@/lib/billing/catalog");
  return {
    usePlanLimits: () => Object.fromEntries(PLANS.map((p) => [p.id, p.limits])),
  };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

const { default: CheckoutPage } =
  await import("@/app/checkout/[productId]/page");

function open(productId: string) {
  // Marked as already settled, the way React marks a promise it has read, so
  // use(params) returns at once instead of suspending the test's root.
  const params = Object.assign(Promise.resolve({ productId }), {
    status: "fulfilled",
    value: { productId },
  });
  return render(
    <Intl>
      <CheckoutPage params={params} />
    </Intl>,
  );
}

beforeEach(() => {
  preview.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify({ userId: 7, subscriptionStatus: null }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    ),
  );
});

describe("checkout referral discount", () => {
  it("shows the returned discount and the amount due after it before payment", async () => {
    preview.mockResolvedValue({ discountCents: 250 });
    open("core_supporter_monthly");

    expect(
      await screen.findByText("Referral discount, this first payment only"),
    ).toBeTruthy();
    expect(screen.getByText("-$2.50")).toBeTruthy();
    expect(screen.getByText("$2.50", { selector: "span" })).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByTestId("form-amount").textContent).toBe("250"),
    );
    expect(preview).toHaveBeenCalledWith("core_supporter_monthly");
    // Renewals are the full price.
    expect(screen.getByText(/Renews every month at \$5 /)).toBeTruthy();
  });

  it("takes the discount off the first year on a yearly plan", async () => {
    preview.mockResolvedValue({ discountCents: 250 });
    open("core_supporter_yearly");
    await waitFor(() =>
      expect(screen.getByTestId("form-amount").textContent).toBe("4550"),
    );
    expect(screen.getByText("-$2.50")).toBeTruthy();
  });

  it("shows no line and the full price when there is no discount", async () => {
    preview.mockResolvedValue(null);
    open("core_supporter_monthly");
    await waitFor(() =>
      expect(screen.getByTestId("form-amount").textContent).toBe("500"),
    );
    expect(screen.queryByText(/Referral discount/)).toBeNull();
  });

  it("treats a failed preview as no discount", async () => {
    preview.mockRejectedValue(new Error("offline"));
    open("core_supporter_monthly");
    await waitFor(() =>
      expect(screen.getByTestId("form-amount").textContent).toBe("500"),
    );
    expect(screen.queryByText(/Referral discount/)).toBeNull();
  });
});
