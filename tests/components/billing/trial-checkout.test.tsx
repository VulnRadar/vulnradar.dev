// @vitest-environment jsdom
/**
 * The card step of a trial and the sentence it rests on. Stripe is faked: what
 * is proved here is the order (verify the card, confirm the SetupIntent, then
 * start), that the browser sends nothing but ids, and that a refusal reaches
 * the page as a reason code instead of a dead end.
 */
import "../../_helpers/dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-intl", async (importOriginal) =>
  (await import("../shared/_intl")).englishIntl(await importOriginal()),
);
vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: "dark" }) }));
vi.mock("@stripe/stripe-js", () => ({ loadStripe: () => null }));

const submit = vi.fn();
const confirmSetup = vi.fn();
vi.mock("@stripe/react-stripe-js", () => ({
  Elements: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  PaymentElement: () => <div data-qa="payment-element" />,
  AddressElement: () => <div data-qa="address-element" />,
  useStripe: () => ({ confirmSetup }),
  useElements: () => ({
    submit,
    getElement: () => ({
      getValue: async () => ({ complete: true, value: BILLING }),
    }),
  }),
}));

const createTrialSetup = vi.fn();
const startTrialCheckout = vi.fn();
vi.mock("@/app/actions/stripe", () => ({
  createTrialSetup: (...a: unknown[]) => createTrialSetup(...a),
  startTrialCheckout: (...a: unknown[]) => startTrialCheckout(...a),
  getSavedBillingDetails: async () => null,
}));

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Intl } from "@/tests/_helpers/intl";
import { BILLING } from "@/tests/_helpers/billing";

const {
  TrialCheckout,
  TrialSummary,
  toRefusalReason,
  formatUsdExact,
  trialChargeDate,
} = await import("@/components/billing/trial-checkout");

const setupOk = (id: string) => ({
  ok: true,
  clientSecret: `${id}_secret_x`,
  setupIntentId: id,
});
const denied = (reason: string) => ({ ok: false, reason, message: "English" });

beforeEach(() => {
  submit.mockResolvedValue({});
});
afterEach(() => {
  vi.clearAllMocks();
  createTrialSetup.mockReset();
  startTrialCheckout.mockReset();
});

function open() {
  const onStarted = vi.fn();
  const onRefused = vi.fn();
  render(
    <Intl>
      <TrialCheckout
        productId="pro_supporter_monthly"
        days={7}
        onStarted={onStarted}
        onRefused={onRefused}
      />
    </Intl>,
  );
  return { onStarted, onRefused };
}

// The form mounts once the saved billing address has been read.
const startButton = () =>
  screen.findByRole("button", { name: "Start 7-day trial" });

describe("the trial summary", () => {
  it("says nothing is charged today and what is charged when", () => {
    const { container } = render(
      <Intl>
        <TrialSummary
          days={7}
          planName="Pro"
          interval="month"
          firstChargeCents={1000}
        />
      </Intl>,
    );
    const text = container.textContent ?? "";
    expect(text).toContain("Today: $0.00.");
    expect(text).toContain(
      "$10.00 for Pro, monthly, unless you cancel before then.",
    );
    // fmt.date formats in the reader's own time zone, not the provider's UTC.
    const date = trialChargeDate(7).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
    expect(text).toContain(`On ${date}:`);
  });

  it("says yearly for a yearly plan and shows the discounted first payment", () => {
    const { container } = render(
      <Intl>
        <TrialSummary
          days={7}
          planName="Pro"
          interval="year"
          firstChargeCents={9500}
        />
      </Intl>,
    );
    expect(container.textContent).toContain(
      "$95.00 for Pro, yearly, unless you cancel before then.",
    );
  });

  it("counts the days from the start", () => {
    const from = Date.UTC(2026, 11, 1, 12);
    expect(trialChargeDate(7, from).toISOString()).toBe(
      "2026-12-08T12:00:00.000Z",
    );
  });

  it("always prints two decimals", () => {
    const fmt = { number: (n: number) => n.toFixed(2) } as never;
    expect(formatUsdExact(0, fmt)).toBe("0.00");
  });
});

describe("refusal reasons", () => {
  it("keeps the reasons the server can send and folds anything else into unknown", () => {
    expect(toRefusalReason("used_card")).toBe("used_card");
    expect(toRefusalReason("paid_before")).toBe("paid_before");
    expect(toRefusalReason("something_new")).toBe("unknown");
    expect(toRefusalReason(undefined)).toBe("unknown");
  });
});

describe("a sentence for every refusal", () => {
  it("has one in every language for each reason the page recognises", async () => {
    const { CATALOG } = await import("@/lib/i18n/messages/catalog");
    for (const locale of ["en", "de", "es", "fr", "ja", "pt-BR"] as const) {
      const refused = (
        CATALOG[locale].billing as unknown as {
          trial: { refused: Record<string, string> };
        }
      ).trial.refused;
      for (const reason of Object.keys(refused)) {
        // Every key is a reason the page maps to itself (or the unknown one).
        expect(toRefusalReason(reason)).toBe(reason);
        expect(refused[reason].length).toBeGreaterThan(10);
      }
      expect(Object.keys(refused)).toHaveLength(12);
    }
  });
});

describe("starting a trial", () => {
  it("verifies the card, confirms the SetupIntent, then starts, sending only ids", async () => {
    createTrialSetup.mockResolvedValue(setupOk("seti_1"));
    startTrialCheckout.mockResolvedValue({
      ok: true,
      subscriptionId: "sub_1",
      trialEnd: null,
    });
    confirmSetup.mockResolvedValue({
      setupIntent: { id: "seti_1", status: "succeeded" },
    });
    const { onStarted, onRefused } = open();

    fireEvent.click(await startButton());
    await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(1));

    expect(onRefused).not.toHaveBeenCalled();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(createTrialSetup).toHaveBeenCalledWith(
      "pro_supporter_monthly",
      BILLING,
    );
    expect(confirmSetup).toHaveBeenCalledWith(
      expect.objectContaining({
        clientSecret: "seti_1_secret_x",
        redirect: "if_required",
      }),
    );
    // No price, no length, no fingerprint, no discount: the server owns those.
    // The address went to the setup step, which puts it on the customer.
    expect(startTrialCheckout).toHaveBeenCalledWith(
      "pro_supporter_monthly",
      "seti_1",
    );
  });

  it("does not call the server when the card form does not validate", async () => {
    submit.mockResolvedValue({
      error: { message: "Your card number is incomplete." },
    });
    const { onStarted } = open();
    fireEvent.click(await startButton());
    expect(
      await screen.findByText("Your card number is incomplete."),
    ).toBeTruthy();
    expect(createTrialSetup).not.toHaveBeenCalled();
    expect(onStarted).not.toHaveBeenCalled();
  });

  it("hands a refusal at setup to the page with its reason", async () => {
    createTrialSetup.mockResolvedValue(denied("used_account"));
    const { onStarted, onRefused } = open();
    fireEvent.click(await startButton());
    await waitFor(() => expect(onRefused).toHaveBeenCalledWith("used_account"));
    expect(confirmSetup).not.toHaveBeenCalled();
    expect(onStarted).not.toHaveBeenCalled();
  });

  it("hands a refusal at start (the card was used before) to the page", async () => {
    createTrialSetup.mockResolvedValue(setupOk("seti_2"));
    startTrialCheckout.mockResolvedValue(denied("used_card"));
    confirmSetup.mockResolvedValue({
      setupIntent: { id: "seti_2", status: "succeeded" },
    });
    const { onStarted, onRefused } = open();
    fireEvent.click(await startButton());
    await waitFor(() => expect(onRefused).toHaveBeenCalledWith("used_card"));
    expect(onStarted).not.toHaveBeenCalled();
  });

  it("shows Stripe's own message when it declines the card, and starts nothing", async () => {
    createTrialSetup.mockResolvedValue(setupOk("seti_3"));
    confirmSetup.mockResolvedValue({
      error: { message: "Your card was declined." },
    });
    const { onStarted } = open();
    fireEvent.click(await startButton());
    expect(await screen.findByText("Your card was declined.")).toBeTruthy();
    expect(startTrialCheckout).not.toHaveBeenCalled();
    expect(onStarted).not.toHaveBeenCalled();
  });

  it("does not start when the SetupIntent did not succeed", async () => {
    createTrialSetup.mockResolvedValue(setupOk("seti_4"));
    confirmSetup.mockResolvedValue({
      setupIntent: { id: "seti_4", status: "requires_action" },
    });
    const { onStarted } = open();
    fireEvent.click(await startButton());
    expect(await screen.findByText(/did not verify the card/)).toBeTruthy();
    expect(startTrialCheckout).not.toHaveBeenCalled();
    expect(onStarted).not.toHaveBeenCalled();
  });

  it("asks for the card again when the server did not accept the confirmed card", async () => {
    createTrialSetup.mockResolvedValue(setupOk("seti_6"));
    startTrialCheckout.mockResolvedValue(denied("card_not_confirmed"));
    confirmSetup.mockResolvedValue({
      setupIntent: { id: "seti_6", status: "succeeded" },
    });
    const { onStarted, onRefused } = open();
    fireEvent.click(await startButton());
    expect(await screen.findByText(/did not verify the card/)).toBeTruthy();
    expect(onRefused).not.toHaveBeenCalled();
    expect(onStarted).not.toHaveBeenCalled();
  });

  it("says nothing was charged when Stripe fails on the server", async () => {
    createTrialSetup.mockResolvedValue(setupOk("seti_5"));
    startTrialCheckout.mockResolvedValue(denied("stripe_failed"));
    confirmSetup.mockResolvedValue({
      setupIntent: { id: "seti_5", status: "succeeded" },
    });
    const { onStarted, onRefused } = open();
    fireEvent.click(await startButton());
    expect(
      await screen.findByText(
        /We could not start your trial\. Nothing has been charged/,
      ),
    ).toBeTruthy();
    expect(onRefused).not.toHaveBeenCalled();
    expect(onStarted).not.toHaveBeenCalled();
  });

  it("says nothing was charged when the server action throws", async () => {
    createTrialSetup.mockRejectedValue(new Error("Failed to fetch"));
    const { onStarted } = open();
    fireEvent.click(await startButton());
    expect(
      await screen.findByText(
        /We could not start your trial\. Nothing has been charged/,
      ),
    ).toBeTruthy();
    expect(onStarted).not.toHaveBeenCalled();
  });
});
