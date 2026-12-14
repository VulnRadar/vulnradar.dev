/**
 * /signup printed `?message=` in its error alert the same way /login did, and
 * decoded it a second time, so `message=100%25` threw. It also dropped
 * `?redirect=`, which left an invitee with no way back to the invitation once
 * the account existed. The form is a stub that prints what the page hands it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { markupIn } from "../../components/auth/_intl";

let search = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useSearchParams: () => search,
}));

vi.mock("@/components/auth/signup-form", () => ({
  SignupForm: ({
    initialError,
    redirectTo,
    referral,
  }: {
    initialError?: string;
    redirectTo?: string;
    referral?: { code: string } | null;
  }) =>
    React.createElement("output", {
      "data-error": initialError,
      "data-redirect": redirectTo,
      "data-referral": referral?.code ?? "",
    }),
}));

vi.mock("@/components/auth/signup-success", () => ({
  SignupSuccess: () => null,
}));

vi.mock("@/components/auth/auth-split-layout", () => ({
  AuthSplitLayout: ({ children }: { children: React.ReactNode }) =>
    React.createElement("main", null, children),
}));

vi.mock("@/components/auth/auth-shell", () => ({
  AuthHeading: () => null,
  AuthSteps: () => null,
}));

// The page itself is a server shell that decides the referral line
// (signupReferral, tests/lib/referrals/attribution.test.ts) and renders this.
const { SignupPageContent } = await import("@/app/signup/signup-page-content");

function attr(
  name: string,
  query: string,
  referral: { code: string; discountPercent: number } | null = null,
): string {
  search = new URLSearchParams(query);
  const html = markupIn(
    "en",
    React.createElement(SignupPageContent, { referral }),
  );
  const match = html.match(new RegExp(`data-${name}="([^"]*)"`));
  return match ? match[1].replace(/&amp;/g, "&") : "";
}

const FIXED =
  "You already have an account connected to that sign-in. Sign in instead.";

describe("/signup ?error= copy", () => {
  beforeEach(() => {
    search = new URLSearchParams();
  });

  it("shows the fixed sentence, never the link's own text", () => {
    const shown = attr(
      "error",
      "error=oauth_already_exists&message=Call%20555",
    );
    expect(shown).toBe(FIXED);
    expect(shown).not.toContain("555");
  });

  it("survives a message that is not valid percent-encoding", () => {
    expect(attr("error", "error=oauth_already_exists&message=100%25")).toBe(
      FIXED,
    );
  });

  it("names the provider only from the fixed list", () => {
    expect(attr("error", "error=oauth_already_exists&provider=github")).toBe(
      "A VulnRadar account already uses this GitHub account. Sign in with GitHub instead.",
    );
    // Google sign-in was removed in 4.0, so it is no longer a name to print.
    expect(attr("error", "error=oauth_already_exists&provider=google")).toBe(
      FIXED,
    );
    expect(attr("error", "error=oauth_already_exists&provider=evil")).toBe(
      FIXED,
    );
  });

  it("explains a signup pause without repeating the link's text", () => {
    expect(attr("error", "error=signups_paused&message=Call%20555")).toBe(
      "Sign-ups are paused on this instance right now. Try again later.",
    );
  });

  it.each(["constructor", "__proto__", "made_up"])(
    "shows nothing for the unknown code %s",
    (code) => {
      expect(attr("error", `error=${code}&message=Call%20555`)).toBe("");
    },
  );
});

describe("/signup ?redirect=", () => {
  it("hands a path on this site to the form", () => {
    expect(attr("redirect", "redirect=%2Fhistory%3Fscan%3Dabc")).toBe(
      "/history?scan=abc",
    );
  });

  it.each([
    ["a tab", "%2F%09%2Fevil.example"],
    ["a protocol-relative URL", "%2F%2Fevil.example"],
    ["an absolute URL", "https%3A%2F%2Fevil.example"],
  ])("drops %s", (_label, raw) => {
    expect(attr("redirect", `redirect=${raw}`)).toBe("");
  });
});

describe("/signup referral line", () => {
  it("hands the server's referral to the form", () => {
    expect(
      attr("referral", "", { code: "ABCD2345", discountPercent: 50 }),
    ).toBe("ABCD2345");
    expect(attr("referral", "ref=ABCD2345")).toBe("");
  });
});
