import { describe, expect, it } from "vitest";
import {
  accountStateForCode,
  loginErrorCopy,
  signupErrorCopy,
} from "@/components/auth/auth-error-copy";
import { authT } from "./_intl";

/**
 * The URL only ever selects a sentence, and the sentence is the catalog's: a
 * German reader redirected back from GitHub gets German, and a made-up code
 * gets the catch-all rather than an empty alert.
 */
const en = authT();
const de = authT("de");

describe("loginErrorCopy", () => {
  it("says nothing when there is no error", () => {
    expect(loginErrorCopy(null, null, en)).toBe("");
  });

  it("names the provider the callback reported", () => {
    expect(loginErrorCopy("oauth_email_in_use", "github", en)).toBe(
      "An account with this email already exists. Sign in with GitHub instead.",
    );
    expect(loginErrorCopy("oauth_no_account", "discord", en)).toBe(
      "No VulnRadar account uses this Discord account yet. Sign up with Discord first.",
    );
  });

  it("does not trust a provider it does not know", () => {
    expect(loginErrorCopy("oauth_email_in_use", "evil<script>", en)).toContain(
      "this sign-in cannot open it",
    );
  });

  it("reads in German", () => {
    expect(loginErrorCopy("oauth_email_in_use", "github", de)).toBe(
      "Ein Konto mit dieser E-Mail-Adresse existiert bereits. Melde dich stattdessen mit GitHub an.",
    );
    expect(loginErrorCopy("session_expired", null, de)).toBe(
      "Deine Sitzung ist abgelaufen. Melde dich erneut an, um fortzufahren.",
    );
  });

  it("falls back for a code it has never heard of, including inherited ones", () => {
    expect(loginErrorCopy("something_new", null, en)).toBe(
      "Sign-in failed. Try again, or use another method.",
    );
    expect(loginErrorCopy("constructor", null, en)).toBe(
      "Sign-in failed. Try again, or use another method.",
    );
  });

  it("gives every sign-in code a message of its own, none of them a raw key", () => {
    const codes = [
      "discord_not_linked",
      "discord_denied",
      "discord_expired",
      "invalid_token",
      "discord_not_configured",
      "discord_invalid_state",
      "discord_invalid",
      "discord_token_failed",
      "discord_failed",
      "discord_user_failed",
      "oauth_denied",
      "oauth_expired",
      "oauth_invalid_state",
      "oauth_email_unverified",
      "oauth_account_disabled",
      "oauth_not_configured",
      "oauth_token_failed",
      "oauth_user_failed",
      "oauth_failed",
      "oauth_invalid",
      "logins_paused",
      "session_expired",
    ];
    for (const code of codes) {
      const text = loginErrorCopy(code, null, en);
      expect(text, code).not.toMatch(/^auth\./);
      expect(text, code).not.toBe(
        "Sign-in failed. Try again, or use another method.",
      );
    }
  });
});

describe("signupErrorCopy", () => {
  it("words the two codes sign-up can be sent to", () => {
    expect(signupErrorCopy("signups_paused", null, en)).toBe(
      "Sign-ups are paused on this instance right now. Try again later.",
    );
    expect(signupErrorCopy("oauth_already_exists", "github", en)).toBe(
      "A VulnRadar account already uses this GitHub account. Sign in with GitHub instead.",
    );
    expect(signupErrorCopy("oauth_already_exists", null, de)).toBe(
      "Mit dieser Anmeldung ist bereits ein Konto verbunden. Melde dich stattdessen an.",
    );
  });

  it("shows nothing for a code that is not its own", () => {
    expect(signupErrorCopy("discord_denied", null, en)).toBe("");
    expect(signupErrorCopy(null, null, en)).toBe("");
  });
});

describe("accountStateForCode", () => {
  it("still routes the account-level codes to the dialog", () => {
    expect(accountStateForCode("oauth_account_disabled")).toEqual({
      kind: "disabled",
    });
    expect(accountStateForCode("two_factor_required")).toEqual({
      kind: "two-factor-required",
    });
    expect(accountStateForCode("constructor")).toBeNull();
  });
});
