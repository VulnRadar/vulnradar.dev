// @vitest-environment jsdom
/**
 * The verify-email page picks what to say from what happened, never from the
 * server's English sentence: the words come from the `auth` catalog, so a
 * German reader following a link in a German mail does not land on English.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import "../../_helpers/dom";
import { IntlDe, render } from "../../components/auth/_intl";

let search = new URLSearchParams("token=abc");
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => search,
}));

import VerifyEmailClient from "@/app/verify-email/VerifyEmailClient";

const fetchMock = vi.fn();

beforeEach(() => {
  search = new URLSearchParams("token=abc");
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

function answer(status: number, body: object) {
  fetchMock.mockResolvedValueOnce({
    ok: status < 400,
    status,
    json: async () => body,
  });
}

describe("VerifyEmailClient", () => {
  it("confirms a verified address with the catalog's words", async () => {
    answer(200, { message: "Email verified successfully" });
    render(<VerifyEmailClient />);
    expect(
      await screen.findByRole("heading", { name: "Email verified" }),
    ).toBeTruthy();
    expect(
      screen.getByText("Your email address is verified. You can sign in."),
    ).toBeTruthy();
    expect(document.body.textContent).not.toContain(
      "Email verified successfully",
    );
  });

  it("names the new address after a confirmed change", async () => {
    answer(200, {
      message: "Your email address is now new@example.com.",
      emailChanged: true,
      user: { email: "new@example.com" },
    });
    render(<VerifyEmailClient />);
    expect(
      await screen.findByText("Your email address is now new@example.com."),
    ).toBeTruthy();
  });

  it("says a link that was already used is already verified", async () => {
    answer(200, { alreadyVerified: true, message: "Email already verified." });
    render(<VerifyEmailClient />);
    expect(
      await screen.findByRole("heading", { name: "Already verified" }),
    ).toBeTruthy();
  });

  it("offers a new link for an expired one, matched on the route's text and never shown", async () => {
    answer(400, {
      error: "This verification link has expired. Please request a new one.",
      expired: true,
    });
    render(<VerifyEmailClient />);
    expect(
      await screen.findByRole("heading", { name: "That link expired" }),
    ).toBeTruthy();
    expect(screen.getByLabelText("Email you signed up with")).toBeTruthy();
    expect(document.body.textContent).not.toContain("Please request a new one");
  });

  it("explains an address that moved to another account", async () => {
    answer(409, { error: "That address now belongs to another account." });
    render(<VerifyEmailClient />);
    expect(
      await screen.findByText(
        "That address now belongs to another account, so your email address was not changed.",
      ),
    ).toBeTruthy();
  });

  it("treats any other refusal as a token it does not recognise", async () => {
    answer(400, { error: "Some English the route wrote." });
    render(<VerifyEmailClient />);
    expect(
      await screen.findByText(
        "The token on this link is not one we recognise. It may already have been used.",
      ),
    ).toBeTruthy();
    expect(document.body.textContent).not.toContain("Some English");
  });

  it("says so when the server cannot be reached", async () => {
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    render(<VerifyEmailClient />);
    expect(
      await screen.findByText(
        "We could not reach the server to check this link. Try again in a moment.",
      ),
    ).toBeTruthy();
  });

  it("does not call the server for a link with no token", async () => {
    search = new URLSearchParams("");
    render(<VerifyEmailClient />);
    expect(await screen.findByText(/has no token on it/)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reads in German", async () => {
    answer(400, {
      error: "Dieser Link ist abgelaufen. Fordere einen neuen an.",
      expired: true,
    });
    render(<VerifyEmailClient />, { wrapper: IntlDe });
    expect(
      await screen.findByRole("heading", {
        name: "Dieser Link ist abgelaufen",
      }),
    ).toBeTruthy();
  });
});
