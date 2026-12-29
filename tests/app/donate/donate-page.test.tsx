// @vitest-environment jsdom
/**
 * /donate takes the payment on the page. It used to send everyone on to a
 * Stripe link, which had stopped working, and it sent Google there too.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { readFileSync } from "node:fs";
import "../../_helpers/dom";
import { Intl } from "../../_helpers/intl";

const pay = vi.hoisted(() => ({
  submit: vi.fn(),
  confirmPayment: vi.fn(),
  start: vi.fn(),
}));
vi.mock("@stripe/stripe-js", () => ({ loadStripe: () => null }));
vi.mock("@stripe/react-stripe-js", () => ({
  Elements: ({ children }: { children: React.ReactNode }) => children,
  PaymentElement: ({ onLoadError }: { onLoadError: () => void }) => (
    <button type="button" onClick={onLoadError}>
      card fields
    </button>
  ),
  useStripe: () => ({ confirmPayment: pay.confirmPayment }),
  useElements: () => ({ submit: pay.submit, getElement: () => null }),
}));
vi.mock("next-themes", () => ({
  useTheme: () => ({ resolvedTheme: "dark" }),
}));
vi.mock("@/app/actions/donate", () => ({
  createDonationPaymentIntent: (...args: unknown[]) => pay.start(...args),
}));

// A donor needs no account, so nobody is signed in here.
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: null }),
  refreshAuthCache: vi.fn(),
}));

import { DonateForm } from "@/components/billing/donate-form";

const show = (returned: string | null = null) => {
  cleanup();
  render(
    <Intl>
      <DonateForm returned={returned} />
    </Intl>,
  );
};
const press = async (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });

beforeEach(() => {
  vi.clearAllMocks();
  pay.submit.mockResolvedValue({});
  pay.start.mockResolvedValue({ ok: true, clientSecret: "cs_1" });
  pay.confirmPayment.mockResolvedValue({
    paymentIntent: { status: "succeeded" },
  });
});

describe("/donate", () => {
  it("charges the picked amount and says thank you", async () => {
    show();
    fireEvent.click(screen.getByRole("radio", { name: "$25" }));
    await press("Donate $25");
    expect(pay.start).toHaveBeenCalledWith({
      amountCents: 2500,
      email: "",
      turnstileToken: null,
    });
    expect(
      pay.confirmPayment.mock.calls[0][0].confirmParams.return_url,
    ).toMatch(/\/donate$/);
    expect(screen.getByRole("heading", { name: "Thank you" })).toBeTruthy();
  });

  it("takes a typed amount and refuses one that is too small", async () => {
    show();
    const other = screen.getByLabelText("Or type another amount in US dollars");
    fireEvent.change(other, { target: { value: "12,50" } });
    expect(screen.getByRole("button", { name: "Donate $12.50" })).toBeTruthy();

    fireEvent.change(other, { target: { value: "2" } });
    expect(other.getAttribute("aria-invalid")).toBe("true");
    const button = screen.getByRole<HTMLButtonElement>("button", {
      name: "Donate",
    });
    expect(button.disabled).toBe(true);
  });

  it("tries a declined card again on the same payment", async () => {
    pay.confirmPayment.mockResolvedValueOnce({
      error: { message: "Your card was declined." },
    });
    show();
    await press("Donate $10");
    expect(screen.getByText("Your card was declined.")).toBeTruthy();
    await press("Donate $10");
    expect(pay.start).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("heading", { name: "Thank you" })).toBeTruthy();
  });

  it("charges nothing when the payment cannot be started", async () => {
    pay.start.mockResolvedValue({ ok: false, reason: "tooMany" });
    show();
    await press("Donate $10");
    expect(screen.getByText(/Too many attempts/)).toBeTruthy();
    expect(pay.confirmPayment).not.toHaveBeenCalled();
  });

  it("says so when the card fields could not load", async () => {
    show();
    await press("card fields");
    expect(screen.getByText(/The card form could not load/)).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Donate $10" })
        .disabled,
    ).toBe(true);
  });

  it("reads how a payment that left the page ended", () => {
    show("succeeded");
    expect(screen.getByRole("heading", { name: "Thank you" })).toBeTruthy();
    show("failed");
    expect(screen.getByText(/nothing has been charged/)).toBeTruthy();
    expect(screen.getByText("card fields")).toBeTruthy();
  });

  it("never sends the visitor off the page by itself", () => {
    for (const file of [
      "app/donate/page.tsx",
      "components/billing/donate-form.tsx",
    ]) {
      expect(readFileSync(file, "utf8")).not.toMatch(
        /location\.(replace|href|assign)|stripe\.com/,
      );
    }
  });
});
