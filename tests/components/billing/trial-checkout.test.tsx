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
  useStripe: () => ({ confirmSetup }),
  useElements: () => ({ submit }),
}));

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Intl } from "@/tests/_helpers/intl";
import { API } from "@/lib/config/client-constants";

const {
  TrialCheckout,
  TrialSummary,
  toRefusalReason,
  formatUsdExact,
  trialChargeDate,
} = await import("@/components/billing/trial-checkout");

const fetchMock = vi.fn();
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

beforeEach(() => {
  submit.mockResolvedValue({});
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  fetchMock.mockReset();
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

const startButton = () =>
  screen.getByRole("button", { name: "Start 7-day trial" });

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
    const date = trialChargeDate(7).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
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
    fetchMock
      .mockResolvedValueOnce(json({ clientSecret: "seti_1_secret_x" }))
      .mockResolvedValueOnce(json({ ok: true }));
    confirmSetup.mockResolvedValue({
      setupIntent: { id: "seti_1", status: "succeeded" },
    });
    const { onStarted, onRefused } = open();

    fireEvent.click(startButton());
    await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(1));

    expect(onRefused).not.toHaveBeenCalled();
    expect(submit).toHaveBeenCalledTimes(1);
    const [setupUrl, setupInit] = fetchMock.mock.calls[0];
    expect(setupUrl).toBe(API.TRIAL_SETUP);
    expect(JSON.parse(setupInit.body)).toEqual({
      productId: "pro_supporter_monthly",
    });
    expect(confirmSetup).toHaveBeenCalledWith(
      expect.objectContaining({
        clientSecret: "seti_1_secret_x",
        redirect: "if_required",
      }),
    );
    const [startUrl, startInit] = fetchMock.mock.calls[1];
    expect(startUrl).toBe(API.TRIAL_START);
    // No price, no length, no fingerprint, no discount: the server owns those.
    expect(JSON.parse(startInit.body)).toEqual({
      productId: "pro_supporter_monthly",
      setupIntentId: "seti_1",
    });
  });

  it("does not call the server when the card form does not validate", async () => {
    submit.mockResolvedValue({
      error: { message: "Your card number is incomplete." },
    });
    const { onStarted } = open();
    fireEvent.click(startButton());
    expect(
      await screen.findByText("Your card number is incomplete."),
    ).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onStarted).not.toHaveBeenCalled();
  });

  it("hands a refusal at setup to the page with its reason", async () => {
    fetchMock.mockResolvedValueOnce(
      json({ error: "no", reason: "used_account" }, 403),
    );
    const { onStarted, onRefused } = open();
    fireEvent.click(startButton());
    await waitFor(() => expect(onRefused).toHaveBeenCalledWith("used_account"));
    expect(confirmSetup).not.toHaveBeenCalled();
    expect(onStarted).not.toHaveBeenCalled();
  });

  it("hands a refusal at start (the card was used before) to the page", async () => {
    fetchMock
      .mockResolvedValueOnce(json({ clientSecret: "seti_2_secret_x" }))
      .mockResolvedValueOnce(json({ error: "no", reason: "used_card" }, 409));
    confirmSetup.mockResolvedValue({
      setupIntent: { id: "seti_2", status: "succeeded" },
    });
    const { onStarted, onRefused } = open();
    fireEvent.click(startButton());
    await waitFor(() => expect(onRefused).toHaveBeenCalledWith("used_card"));
    expect(onStarted).not.toHaveBeenCalled();
  });

  it("shows Stripe's own message when it declines the card, and starts nothing", async () => {
    fetchMock.mockResolvedValueOnce(json({ clientSecret: "seti_3_secret_x" }));
    confirmSetup.mockResolvedValue({
      error: { message: "Your card was declined." },
    });
    const { onStarted } = open();
    fireEvent.click(startButton());
    expect(await screen.findByText("Your card was declined.")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onStarted).not.toHaveBeenCalled();
  });

  it("does not start when the SetupIntent did not succeed", async () => {
    fetchMock.mockResolvedValueOnce(json({ clientSecret: "seti_4_secret_x" }));
    confirmSetup.mockResolvedValue({
      setupIntent: { id: "seti_4", status: "requires_action" },
    });
    const { onStarted } = open();
    fireEvent.click(startButton());
    expect(await screen.findByText(/did not verify the card/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onStarted).not.toHaveBeenCalled();
  });

  it("says nothing was charged when the server fails without a reason", async () => {
    fetchMock
      .mockResolvedValueOnce(json({ clientSecret: "seti_5_secret_x" }))
      .mockResolvedValueOnce(json({ error: "boom" }, 500));
    confirmSetup.mockResolvedValue({
      setupIntent: { id: "seti_5", status: "succeeded" },
    });
    const { onStarted, onRefused } = open();
    fireEvent.click(startButton());
    expect(
      await screen.findByText(
        /We could not start your trial\. Nothing has been charged/,
      ),
    ).toBeTruthy();
    expect(onRefused).not.toHaveBeenCalled();
    expect(onStarted).not.toHaveBeenCalled();
  });

  it("says nothing was charged when the network fails", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { onStarted } = open();
    fireEvent.click(startButton());
    expect(
      await screen.findByText(
        /We could not start your trial\. Nothing has been charged/,
      ),
    ).toBeTruthy();
    expect(onStarted).not.toHaveBeenCalled();
  });
});
