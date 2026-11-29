import { randomBytes } from "node:crypto";
import {
  CONFIG_OAUTH_STATE_TTL_SECONDS,
  CONFIG_OAUTH_STATE_CLOCK_SKEW_SECONDS,
} from "@/lib/config/config-values";
import {
  openEnvelope,
  resolveStateSecret,
  sealEnvelope,
} from "@/lib/auth/signed-envelope";

/**
 * HMAC-signed OAuth state for the sign-up/sign-in providers (Google,
 * GitHub, Discord). Mirrors lib/auth/discord-state.ts (same HMAC
 * construction, secret resolution and timing-safe compare, both from
 * lib/auth/signed-envelope.ts) but is a separate module on purpose: its
 * payload, lifetime and checks differ, and this file can change without
 * touching, or risking, the existing Discord account-linking flow.
 *
 * `purpose` distinguishes a fresh sign-in/sign-up (the default -- omitted
 * entirely, so every previously-issued state and every existing test still
 * decodes the same way) from Google/GitHub account-linking: an
 * already-logged-in user attaching a provider identity to their existing
 * account (app/api/v3/auth/oauth/[provider]/route.ts's `?action=link`,
 * completed in .../callback/route.ts). `userId` is only ever set for a
 * "link" state and binds it to the session that requested it, the same
 * replay protection lib/auth/discord-state.ts already applies to its own
 * "connect" action.
 *
 * Format: `base64url(JSON({nonce,provider,ts,purpose?,userId?,intent?,redirect?})).base64url(HMAC-SHA256(payload, secret))`
 */

// Generous enough to complete a provider's consent screen (typing a
// password, picking an account, approving scopes), longer than
// discord-state.ts's window because that state assumes an already-signed-in
// user re-approving a link, not a full first-time OAuth handshake. NOT
// admin-configurable (see NEVER_CONFIGURABLE in lib/config/registry.ts):
// this is an anti-replay window, and widening it at runtime weakens
// CSRF/replay protection on a login flow.
const STATE_TTL_MS = CONFIG_OAUTH_STATE_TTL_SECONDS * 1000;

const getStateSecret = () => resolveStateSecret("oauth-state");

export interface OAuthStatePayload {
  nonce: string;
  provider: string;
  ts: number;
  /**
   * Present only for a flow other than plain sign-in/sign-up: `"link"`
   * attaches this provider's identity to the current session's account
   * (Google/GitHub), `"github-connect"` is GitHub's separate repo-read
   * connection (app/api/v3/account/github/connect/) -- both share this
   * state format because GitHub OAuth Apps only accept ONE registered
   * callback URL (see the comment on GITHUB_CONNECT_SCOPE in
   * lib/github/github-oauth.ts), so the repo-connect flow has to complete
   * through the same /api/v3/auth/oauth/github/callback endpoint as
   * sign-in/link rather than its own dedicated callback route.
   */
  purpose?: "link" | "github-connect";
  /** The signed-in user this "link"/"github-connect" state was issued for.
   *  Always absent for `purpose` undefined. */
  userId?: number;
  /**
   * Which button the user actually clicked -- the login page's or the
   * signup page's -- absent for a "link" state (irrelevant there).
   * "login" means the callback must only ever sign in to an EXISTING
   * account and must never create one; "signup" is the only path allowed
   * to create a new account when no match is found. Without this, both
   * pages shared one OAuth flow that always created an account on no
   * match, so clicking "Sign in with Discord" for an account whose
   * Discord identity used a different email created a second, disconnected
   * account instead of failing with "sign up first."
   */
  intent?: "login" | "signup";
  /**
   * Where a plain sign-in/sign-up lands afterwards, when the start route was
   * given a `?redirect=` that passed safeRedirect. Absent otherwise. The
   * callback runs safeRedirect over it again rather than trusting the
   * signature, since the signature only says this server issued the value.
   */
  redirect?: string;
}

export function signOAuthState(
  provider: string,
  options?: {
    purpose?: "link" | "github-connect";
    userId?: number;
    intent?: "login" | "signup";
    /**
     * Caller-supplied nonce. The plain sign-in/sign-up flow passes the same
     * value it also stores in a short-lived httpOnly cookie, so the callback
     * can require the two to match and reject a state replayed into a victim's
     * browser (login CSRF / session fixation). Omitted for the link /
     * github-connect flows, which are already bound to a session via userId.
     */
    nonce?: string;
    redirect?: string;
  },
): string {
  const payload: OAuthStatePayload = {
    nonce: options?.nonce ?? randomBytes(16).toString("base64url"),
    provider,
    ts: Date.now(),
    purpose: options?.purpose,
    userId: options?.userId,
    intent: options?.intent,
    redirect: options?.redirect,
  };
  return sealEnvelope(payload, getStateSecret);
}

export function verifyOAuthState(
  state: string,
  expectedProvider: string,
):
  | { ok: true; payload: OAuthStatePayload }
  | {
      ok: false;
      reason: "malformed" | "bad-signature" | "expired" | "provider-mismatch";
    } {
  const opened = openEnvelope(state, getStateSecret);
  if (!opened.ok) return opened;
  const payload = opened.payload as OAuthStatePayload;
  if (
    typeof payload !== "object" ||
    payload === null ||
    typeof payload.provider !== "string" ||
    typeof payload.ts !== "number" ||
    typeof payload.nonce !== "string" ||
    (payload.redirect !== undefined && typeof payload.redirect !== "string")
  ) {
    return { ok: false, reason: "malformed" };
  }
  if (Date.now() - payload.ts > STATE_TTL_MS) {
    return { ok: false, reason: "expired" };
  }
  // Reject timestamps more than CLOCK_SKEW_MS in the future, same guard as
  // discord-state.ts (and the same admin-locked setting): without it a
  // forged future `ts` would extend the state's effective lifetime
  // indefinitely.
  const CLOCK_SKEW_MS = CONFIG_OAUTH_STATE_CLOCK_SKEW_SECONDS * 1000;
  if (payload.ts - Date.now() > CLOCK_SKEW_MS) {
    return { ok: false, reason: "expired" };
  }
  if (payload.provider !== expectedProvider) {
    return { ok: false, reason: "provider-mismatch" };
  }
  return { ok: true, payload };
}

export const OAUTH_STATE_TTL_MS = STATE_TTL_MS;

/**
 * Name of the short-lived httpOnly cookie that binds a plain sign-in/sign-up
 * OAuth flow to the browser that started it. The start route stores the state's
 * nonce here; the callback requires the cookie to match the nonce inside the
 * (HMAC-signed) state before creating a session, so a state captured by an
 * attacker and replayed into a victim's browser is rejected (login CSRF /
 * session fixation). Not used by the link / github-connect flows -- those are
 * already bound to a session via the state's userId.
 */
export const OAUTH_NONCE_COOKIE = "vr_oauth_nonce";

/**
 * The staff SSO flow's nonce cookie. It holds the value the ID token's nonce
 * claim must match, so it binds the flow to this browser the same way.
 */
export const STAFF_OIDC_NONCE_COOKIE = "staff_oidc_nonce";
