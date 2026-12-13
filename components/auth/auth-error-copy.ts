import { APP_NAME } from "@/lib/config/client-constants";
import type { AuthTranslator } from "@/components/auth/auth-api-error";

/**
 * The sentence behind every `?error=` code /login and /signup can be sent to.
 *
 * The URL only ever selects a sentence here, it never supplies one. These
 * pages used to print `?message=` in their error alert, so a link to the real
 * login page could carry "call this number to restore your account" in the
 * product's own voice, and the second decodeURIComponent on an already decoded
 * value threw on a lone `%`.
 *
 * Maps rather than object literals because the keys are attacker-chosen:
 * `?error=constructor` on a plain object finds a function.
 *
 * Each value is a key in the `auth` messages, or a function that picks one
 * from the provider the callback named.
 */
type Copy = string | ((provider: string | null) => string);

const PROVIDER_LABELS = new Map([
  ["github", "GitHub"],
  ["discord", "Discord"],
]);

const LOGIN_ERRORS = new Map<string, Copy>([
  ["discord_not_linked", "codeDiscordNotLinked"],
  ["discord_denied", "codeDiscordDenied"],
  ["discord_expired", "codeDiscordExpired"],
  ["invalid_token", "codeInvalidToken"],
  ["discord_not_configured", "codeDiscordNotConfigured"],
  ["discord_invalid_state", "codeDiscordRetry"],
  ["discord_invalid", "codeDiscordRetry"],
  ["discord_token_failed", "codeDiscordRejected"],
  ["discord_failed", "codeDiscordRejected"],
  ["discord_user_failed", "codeDiscordRejected"],
  // GitHub/Discord sign-up-or-sign-in (app/api/v3/auth/oauth/), separate
  // from the discord_* codes above, which belong to the account-linking flow.
  [
    "oauth_email_in_use",
    // Without a provider this has to hold for every way the callback reaches
    // this code: a password account, an account on another provider, an
    // unverified claim on the address, and a different identity of the same
    // provider.
    (provider) => (provider ? "codeEmailInUseProvider" : "codeEmailInUse"),
  ],
  [
    "oauth_no_account",
    (provider) => (provider ? "codeNoAccountProvider" : "codeNoAccount"),
  ],
  ["oauth_denied", "codeOauthDenied"],
  ["oauth_expired", "codeOauthExpired"],
  ["oauth_invalid_state", "codeOauthExpired"],
  ["oauth_email_unverified", "codeOauthEmailUnverified"],
  ["oauth_account_disabled", "codeOauthDisabled"],
  ["oauth_not_configured", "codeOauthNotConfigured"],
  ["oauth_token_failed", "codeOauthFailed"],
  ["oauth_user_failed", "codeOauthFailed"],
  ["oauth_failed", "codeOauthFailed"],
  ["oauth_invalid", "codeOauthFailed"],
  ["logins_paused", "codeLoginsPaused"],
  ["session_expired", "codeSessionExpired"],
]);

const SIGNUP_ERRORS = new Map<string, Copy>([
  [
    "oauth_already_exists",
    (provider) =>
      provider ? "codeAlreadyExistsProvider" : "codeAlreadyExists",
  ],
  ["signups_paused", "codeSignupsPaused"],
]);

function resolve(
  errors: Map<string, Copy>,
  code: string,
  provider: string | null,
  t: AuthTranslator,
): string | undefined {
  const copy = errors.get(code);
  if (copy === undefined) return undefined;
  const label = (provider && PROVIDER_LABELS.get(provider)) || null;
  const key = typeof copy === "function" ? copy(label) : copy;
  return t(key, { app: APP_NAME, provider: label ?? "" });
}

export function loginErrorCopy(
  code: string | null,
  provider: string | null,
  t: AuthTranslator,
): string {
  if (!code) return "";
  // The callbacks can emit a code this list does not know yet. Without a
  // catch-all that renders an empty string, and a failed sign-in looks like a
  // normal login form with nothing wrong.
  return resolve(LOGIN_ERRORS, code, provider, t) ?? t("codeSignInFailed");
}

/**
 * What a sign-in can be blocked by that is about the account itself. The
 * dialog (components/auth/account-state-dialog.tsx) owns the sentences; this
 * only says which `?error=` codes open it instead of the inline alert.
 *
 * A Map for the same reason as above: the keys are attacker-chosen.
 */
export type AccountState =
  | { kind: "unverified"; email: string }
  | { kind: "disabled"; email?: string }
  | { kind: "locked"; email: string; retryAfterSeconds?: number }
  | { kind: "two-factor-required" };

const ACCOUNT_STATE_CODES = new Map<string, AccountState>([
  ["oauth_account_disabled", { kind: "disabled" }],
  ["two_factor_required", { kind: "two-factor-required" }],
]);

export function accountStateForCode(code: string | null): AccountState | null {
  return (code && ACCOUNT_STATE_CODES.get(code)) || null;
}

export function signupErrorCopy(
  code: string | null,
  provider: string | null,
  t: AuthTranslator,
): string {
  if (!code) return "";
  return resolve(SIGNUP_ERRORS, code, provider, t) ?? "";
}
