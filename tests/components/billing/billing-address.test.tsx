// @vitest-environment jsdom
/**
 * Every checkout that takes a new payment (a subscription, a credit pack, a
 * trial) mounts Stripe's Address Element in billing mode, opens it filled in
 * from the Stripe customer, and sends nothing to the server until the address
 * is complete. Stripe is faked; what the element itself validates per country
 * is Stripe's.
 */
import "../../_helpers/dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-intl", async (importOriginal) =>
  (await import("../shared/_intl")).englishIntl(await importOriginal()),
);
vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: "dark" }) }));
vi.mock("@stripe/stripe-js", () => ({ loadStripe: () => null }));
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ isStaff: false }),
}));

const addressOptions = vi.fn();
const addressValue = vi.fn();
const submit = vi.fn();
vi.mock("@stripe/react-stripe-js", () => ({
  Elements: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  PaymentElement: () => <div data-qa="payment-element" />,
  AddressElement: ({ options }: { options: unknown }) => {
    addressOptions(options);
    return <div data-qa="address-element" />;
  },
  useStripe: () => ({ confirmPayment: vi.fn(), confirmSetup: vi.fn() }),
  useElements: () => ({
    submit,
    getElement: (type: string) =>
      type === "address" ? { getValue: addressValue } : null,
  }),
}));

const actions = vi.hoisted(() => ({
  getSavedBillingDetails: vi.fn(),
  createSubscription: vi.fn(),
  createAiCreditPaymentIntent: vi.fn(),
  createTrialSetup: vi.fn(),
}));
vi.mock("@/app/actions/stripe", () => ({
  ...actions,
  confirmSubscription: vi.fn(),
  startTrialCheckout: vi.fn(),
  confirmAiCreditPurchase: vi.fn(),
  createGithubCreditPaymentIntent: vi.fn(),
  confirmGithubCreditPurchase: vi.fn(),
  createBrowserbaseCreditPaymentIntent: vi.fn(),
  confirmBrowserbaseCreditPurchase: vi.fn(),
}));

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Intl } from "@/tests/_helpers/intl";
import { BILLING } from "@/tests/_helpers/billing";
import { getMessages } from "@/lib/i18n/messages";

const { StripeCheckout } = await import("@/components/billing/stripe-checkout");
const { CreditCheckout } = await import("@/components/billing/credit-checkout");
const { TrialCheckout } = await import("@/components/billing/trial-checkout");
const { CREDIT_KINDS } = await import("@/components/billing/credit-kinds");

const ADDRESS_INCOMPLETE = (await getMessages("en")).billing.errors
  .addressIncomplete;

const CHECKOUTS = [
  {
    name: "a new subscription",
    action: actions.createSubscription,
    button: "Subscribe",
    ui: (
      <StripeCheckout
        productId="core_supporter_monthly"
        planName="Core"
        amountCents={500}
        hasActiveSubscription={false}
      />
    ),
  },
  {
    name: "a credit pack",
    action: actions.createAiCreditPaymentIntent,
    button: /^Pay /,
    ui: (
      <CreditCheckout
        kind={CREDIT_KINDS.ai}
        tier={CREDIT_KINDS.ai.tiers[0]}
        onSuccess={vi.fn()}
      />
    ),
  },
  {
    name: "a trial",
    action: actions.createTrialSetup,
    button: "Start 7-day trial",
    ui: (
      <TrialCheckout
        productId="pro_supporter_monthly"
        days={7}
        onStarted={vi.fn()}
        onRefused={vi.fn()}
      />
    ),
  },
];

beforeEach(() => {
  submit.mockResolvedValue({});
  actions.getSavedBillingDetails.mockResolvedValue(null);
  // Never resolves: these tests stop at the call itself.
  for (const action of [
    actions.createSubscription,
    actions.createAiCreditPaymentIntent,
    actions.createTrialSetup,
  ]) {
    action.mockReturnValue(new Promise(() => {}));
  }
});
afterEach(() => vi.clearAllMocks());

describe.each(CHECKOUTS)("the checkout for $name", ({ ui, action, button }) => {
  it("mounts the Address Element in billing mode beside the card form", async () => {
    render(<Intl>{ui}</Intl>);
    await screen.findByRole("button", { name: button });
    expect(document.querySelector('[data-qa="address-element"]')).toBeTruthy();
    expect(document.querySelector('[data-qa="payment-element"]')).toBeTruthy();
    expect(addressOptions).toHaveBeenLastCalledWith(
      expect.objectContaining({ mode: "billing" }),
    );
  });

  it("opens filled in with the address already on the Stripe customer", async () => {
    actions.getSavedBillingDetails.mockResolvedValue({
      name: BILLING.name,
      address: { ...BILLING.address, line2: null },
    });
    render(<Intl>{ui}</Intl>);
    await screen.findByRole("button", { name: button });
    expect(addressOptions).toHaveBeenLastCalledWith(
      expect.objectContaining({
        defaultValues: {
          name: BILLING.name,
          address: { ...BILLING.address, line2: null },
        },
      }),
    );
  });

  it("sends nothing to the server while the address is incomplete", async () => {
    addressValue.mockResolvedValue({ complete: false, value: BILLING });
    render(<Intl>{ui}</Intl>);
    fireEvent.click(await screen.findByRole("button", { name: button }));
    expect(await screen.findByText(ADDRESS_INCOMPLETE)).toBeTruthy();
    expect(action).not.toHaveBeenCalled();
  });

  it("sends the completed address with the purchase", async () => {
    addressValue.mockResolvedValue({ complete: true, value: BILLING });
    render(<Intl>{ui}</Intl>);
    fireEvent.click(await screen.findByRole("button", { name: button }));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    expect(action.mock.calls[0][1]).toEqual(BILLING);
  });
});
