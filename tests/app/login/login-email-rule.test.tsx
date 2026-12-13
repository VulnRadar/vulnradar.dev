// @vitest-environment jsdom
/**
 * The email rule on the sign-in screens: echo back in full what the person just
 * typed, but show an address the server supplies after the password step only
 * in the masked form the server sent. A stolen password must not also reveal
 * which inbox guards the account, so the second-factor step never rebuilds an
 * address from what was typed or from anything but `maskedEmail`.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { fireEvent, screen } from "@testing-library/react";
import { render } from "../../components/auth/_intl";
import { submitForm } from "../../_helpers/dom";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/auth/auth-split-layout", () => ({
  AuthSplitLayout: ({ children }: { children: React.ReactNode }) => (
    <main>{children}</main>
  ),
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

import LoginPage from "@/app/login/page";

const TYPED = "alex@rivera.test";

async function toSecondFactor(reply: object) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => reply,
    }),
  );
  render(<LoginPage />);
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: TYPED },
  });
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: "hunter2hunter2" },
  });
  submitForm(document.querySelector("form") as HTMLFormElement);
  await screen.findByLabelText("6-digit code");
}

describe("email shown after the password step", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("the email-code step shows the server's masked address only", async () => {
    await toSecondFactor({
      requires2FA: true,
      userId: 7,
      twoFactorMethod: "email",
      maskedEmail: "a***@rivera.test",
    });
    const text = document.body.textContent ?? "";
    expect(text).toContain("a***@rivera.test");
    expect(text).not.toContain(TYPED);
  });

  it("never rebuilds an address when the server sent none", async () => {
    await toSecondFactor({
      requires2FA: true,
      userId: 7,
      twoFactorMethod: "email",
    });
    const text = document.body.textContent ?? "";
    expect(text).toContain("the email on your account");
    expect(text).not.toContain(TYPED);
    expect(text).not.toMatch(/[\w*]+@[\w.]+/);
  });

  it("the authenticator step shows no address at all", async () => {
    await toSecondFactor({
      requires2FA: true,
      userId: 7,
      twoFactorMethod: "app",
    });
    expect(document.body.textContent).not.toMatch(/[\w*]+@[\w.]+/);
  });
});
