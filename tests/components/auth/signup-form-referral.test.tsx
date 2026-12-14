// @vitest-environment jsdom
/**
 * The referral line on the sign-up form: it names the code the account will
 * use and its discount, Remove sends "" so the server spends the cookie and
 * attributes nothing, and without a line the body carries no ref at all.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { render, markupIn } from "./_intl";
import { submitForm } from "../../_helpers/dom";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/hooks/use-oauth-providers", () => ({
  useOAuthProviders: () => ({}),
}));
vi.mock("@/components/shared/turnstile-widget", () => ({
  TurnstileWidget: () => null,
}));

import { SignupForm } from "@/components/auth/signup-form";

const STRONG = "correct-Horse-battery-9-staple";
const referral = { code: "ABCD2345", discountPercent: 50 };
let fetchMock: ReturnType<typeof vi.fn>;

function fill(label: RegExp, value: string): void {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

async function submittedBody(container: HTMLElement) {
  fill(/your name/i, "Ada");
  fill(/^email/i, "ada@example.com");
  fill(/^password/i, STRONG);
  fill(/retype password/i, STRONG);
  submitForm(container.querySelector("form") as HTMLFormElement);
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  return JSON.parse(String(fetchMock.mock.calls[0][1].body));
}

beforeEach(() => {
  fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({}) }));
  vi.stubGlobal("fetch", fetchMock);
});

describe("SignupForm referral line", () => {
  it("names the code and the discount, and sends the code", async () => {
    const { container } = render(
      <SignupForm onSuccess={vi.fn()} referral={referral} />,
    );
    expect(
      screen.getByText(/Referral code ABCD2345: 50% off your first payment\./),
    ).toBeTruthy();
    expect((await submittedBody(container)).ref).toBe("ABCD2345");
  });

  it("Remove sends an empty code and moves focus to the sentence that replaced it", async () => {
    const { container } = render(
      <SignupForm onSuccess={vi.fn()} referral={referral} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    const status = screen.getByRole("status");
    expect(status.textContent).toMatch(/Referral code removed/);
    await waitFor(() => expect(document.activeElement).toBe(status));
    expect(screen.queryByText(/ABCD2345/)).toBeNull();
    expect((await submittedBody(container)).ref).toBe("");
  });

  it("shows nothing and sends no ref without a referral", async () => {
    const { container } = render(<SignupForm onSuccess={vi.fn()} />);
    expect(screen.queryByText(/Referral code/)).toBeNull();
    expect("ref" in (await submittedBody(container))).toBe(false);
  });

  it("comes from the catalog, not the component", () => {
    const html = markupIn(
      "de",
      <SignupForm onSuccess={vi.fn()} referral={referral} />,
    );
    expect(html).toContain("Empfehlungscode ABCD2345");
    expect(html).toContain("Entfernen");
  });
});
