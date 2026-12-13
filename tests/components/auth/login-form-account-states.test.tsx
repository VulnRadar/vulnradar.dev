// @vitest-environment jsdom
/**
 * Which failures of a sign-in attempt open the account-state dialog and which
 * stay at the field. A wrong password or a malformed address is the field's
 * problem and is tied to it with aria-describedby; a refusal about the account
 * (unverified, disabled, locked) blocks the sign-in and asks for a decision,
 * so it is a dialog. "Check your email" style confirmations stay on the page.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { render } from "./_intl";
import { submitForm } from "../../_helpers/dom";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/components/providers/auth-provider", () => ({
  refreshAuthCache: vi.fn(),
}));
vi.mock("@/lib/hooks/use-oauth-providers", () => ({
  useOAuthProviders: () => ({}),
}));
vi.mock("@/lib/hooks/use-staff-oidc", () => ({
  useStaffOidcConfigured: () => false,
}));

import { LoginForm } from "@/components/auth/login-form";

const EMAIL = "alex@rivera.test";
const fetchMock = vi.fn();

function reply(
  status: number,
  body: object,
  headers: Record<string, string> = {},
) {
  fetchMock.mockResolvedValueOnce({
    ok: status < 400,
    status,
    headers: new Headers(headers),
    json: async () => body,
  });
}

async function submitWith(email = EMAIL, password = "hunter2hunter2") {
  render(<LoginForm redirectTo="/dashboard" onRequires2FA={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: email },
  });
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: password },
  });
  submitForm(document.querySelector("form") as HTMLFormElement);
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("field errors stay inline", () => {
  it("a wrong password sits at the password field, no dialog", async () => {
    reply(401, { error: "That email and password did not match." });
    await submitWith();
    const message = await screen.findByText(
      "That email and password did not match.",
    );
    const field = screen.getByLabelText("Password");
    expect(message.id).toBe("password-error");
    expect(field.getAttribute("aria-describedby")).toBe("password-error");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("a malformed address sits at the email field, no dialog", async () => {
    reply(400, { error: "Please enter a valid email address" });
    await submitWith("not-an-email");
    // The words are the catalog's, never the server's English.
    await screen.findByText("Enter a valid email address.");
    const field = screen.getByLabelText("Email");
    expect(field.getAttribute("aria-describedby")).toBe("email-error");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("clears the field error on the next attempt", async () => {
    reply(401, { error: "That email and password did not match." });
    await submitWith();
    await screen.findByText("That email and password did not match.");
    reply(400, { error: "Again." });
    submitForm(document.querySelector("form") as HTMLFormElement);
    await screen.findByText("Enter a valid email address.");
    expect(
      screen.queryByText("That email and password did not match."),
    ).toBeNull();
  });
});

describe("account states open the dialog", () => {
  it("not verified: offers the link again and confirms inline, not in a modal", async () => {
    reply(403, {
      error: "Please verify your email before logging in.",
      unverified: true,
    });
    await submitWith();
    const dialog = await screen.findByRole("alertdialog", {
      name: "Verify your email first",
    });
    expect(dialog.textContent).toContain(EMAIL);
    // The form's own alert no longer repeats it.
    expect(document.querySelector("form > [role=alert]")).toBeNull();

    reply(200, { success: true });
    fireEvent.click(
      screen.getByRole("button", { name: "Send the link again" }),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    const [, init] = fetchMock.mock.calls[1];
    expect(JSON.parse(init.body)).toEqual({ email: EMAIL });
    expect(screen.getByRole("alert").textContent).toContain(
      `Verification email sent to ${EMAIL}`,
    );
  });

  it("not verified: a failed resend stays in the dialog", async () => {
    reply(403, { error: "x", unverified: true });
    await submitWith();
    await screen.findByRole("alertdialog");
    reply(429, { error: "Wait a minute." });
    fireEvent.click(
      screen.getByRole("button", { name: "Send the link again" }),
    );
    await screen.findByText(
      "Too many attempts. Wait a few minutes and try again.",
    );
    expect(screen.getByRole("alertdialog")).toBeTruthy();
  });

  it("disabled", async () => {
    reply(403, {
      error: "This account has been suspended. Please contact support.",
      disabled: true,
    });
    await submitWith();
    await screen.findByRole("alertdialog", {
      name: "This account is disabled",
    });
    expect(screen.getByRole("link", { name: "Contact support" })).toBeTruthy();
  });

  it("a 403 that is not about the account stays a form alert", async () => {
    reply(403, { error: "HTTPS required. Send this request to https." });
    await submitWith();
    await screen.findByText(
      "That request was refused. Reload the page and try again.",
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("locked out: says how long is left from Retry-After", async () => {
    reply(
      429,
      {
        error: "Too many failed sign-in attempts. Try again in 15 minutes.",
        accountLocked: true,
      },
      { "Retry-After": "900" },
    );
    await submitWith();
    const dialog = await screen.findByRole("alertdialog", {
      name: "Too many attempts",
    });
    expect(dialog.textContent).toContain("try again in 15 minutes");
  });

  it("the per-IP limit is not an account lock and stays a form alert", async () => {
    // The dialog promises a reset lifts the pause, which is only true of the
    // address's own bucket.
    reply(
      429,
      { error: "Too many login attempts. Try again in 1 minute." },
      { "Retry-After": "60" },
    );
    await submitWith();
    await screen.findByText(
      "Too many attempts. Wait a few minutes and try again.",
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("a paused instance is not an account state", async () => {
    reply(503, { error: "Sign-in is paused.", paused: true });
    await submitWith();
    await screen.findByText(
      "Sign-in is paused on this instance right now. Try again later.",
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("opens on arrival for a provider's account-level code", () => {
    render(
      <LoginForm
        redirectTo="/dashboard"
        initialAccountState={{ kind: "disabled" }}
        onRequires2FA={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("alertdialog", { name: "This account is disabled" }),
    ).toBeTruthy();
  });

  it("'Use a different account' empties the form and closes", async () => {
    reply(403, { error: "x", unverified: true });
    await submitWith();
    await screen.findByRole("alertdialog");
    fireEvent.click(
      screen.getByRole("button", { name: "Use a different account" }),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Password") as HTMLInputElement).value).toBe(
      "",
    );
  });
});
