// @vitest-environment jsdom
/**
 * What /login shows someone who used to sign in with Google, which 4.0
 * removed. An account that only had Google has no password, so the way back
 * in is the ordinary reset link: the notice posts to the same forgot-password
 * route, and says the same thing whether or not the address has an account.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { submitForm } from "../../_helpers/dom";

let providers: Record<string, boolean> = {};
vi.mock("@/lib/hooks/use-oauth-providers", () => ({
  useOAuthProviders: () => providers,
}));

import {
  GOOGLE_REMOVED_NOTICE,
  GoogleRemovedNotice,
} from "@/components/auth/google-removed-notice";
import { OAuthButtons } from "@/components/auth/oauth-buttons";
import { API } from "@/lib/config/client-constants";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  providers = {};
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function field() {
  return screen.getByLabelText(
    "Email you used with Google",
  ) as HTMLInputElement;
}

describe("GoogleRemovedNotice", () => {
  it("is what the old Google callback lands on", () => {
    expect(GOOGLE_REMOVED_NOTICE).toBe("google_removed");
  });

  it("says what happened and offers a link to set a password", () => {
    render(<GoogleRemovedNotice />);

    expect(
      screen.getByText(/Google sign-in was removed in VulnRadar 4\.0\./),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Email me a link to set a password" }),
    ).toBeTruthy();
    expect(field().value).toBe("");
  });

  it("fills in the address the notice email carried", () => {
    render(<GoogleRemovedNotice initialEmail="ada@example.com" />);
    expect(field().value).toBe("ada@example.com");
  });

  it("posts the address to the forgot-password route and shows the same answer either way", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ message: "If an account with that email exists…" }),
    });
    render(<GoogleRemovedNotice />);

    fireEvent.change(field(), { target: { value: " Ada@Example.com " } });
    submitForm(field().form!);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(API.AUTH.FORGOT_PASSWORD);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ email: "ada@example.com" });
    expect(
      await screen.findByText(/If an account uses that address/),
    ).toBeTruthy();
  });

  it("shows the route's refusal, such as the rate limit, and keeps the form", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 429,
      json: async () => ({ error: "Too many reset attempts." }),
    });
    render(<GoogleRemovedNotice initialEmail="ada@example.com" />);

    submitForm(field().form!);

    expect(await screen.findByText("Too many reset attempts.")).toBeTruthy();
    expect(field().value).toBe("ada@example.com");
  });
});

describe("the sign-in buttons", () => {
  it("never offer Google, even if an old answer says it is configured", () => {
    providers = { google: true, github: true, discord: true };
    const html = renderToStaticMarkup(
      <OAuthButtons actionLabel="Sign in" intent="login" />,
    );
    expect(html).not.toMatch(/google/i);
    expect(html).toContain("Sign in with GitHub");
    expect(html).toContain("Sign in with Discord");
  });
});
