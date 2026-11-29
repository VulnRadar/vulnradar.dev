/**
 * The names of the two cookies that carry a session's bearer token.
 *
 * Over HTTPS both carry the `__Host-` prefix. A browser accepts a cookie of
 * that name only from this exact host, only with Secure and Path=/, and never
 * with a Domain. Without it, a taken-over or hostile sibling subdomain could
 * set `vulnradar_session` for the parent domain and sign a visitor into the
 * attacker's own session (cookie tossing), or plant an `imp_return_session`
 * for the impersonation stop to restore.
 *
 * The prefix is dropped whenever cookiesRequireHttps() is false: a `__Host-`
 * cookie must be Secure, and a browser drops a Secure cookie delivered over
 * plain HTTP, so an ALLOW_INSECURE_HTTP=1 install or `next dev` could never
 * keep anyone signed in under it.
 *
 * The device-trust and 2FA-pending cookies keep their plain names on purpose.
 * A planted one gains nothing: findTrustedDevice only honours a device token
 * bound to the user who is signing in, and the pending-login token is signed,
 * so a value set from a subdomain is either someone else's binding or
 * garbage.
 *
 * Read at call time, not module load, so tests and a restarted process see
 * the current environment. Imports only cookie-secure and the base name, which
 * middleware already imports, because middleware runs on the Edge runtime.
 */
import { cookiesRequireHttps } from "./cookie-secure";
import { AUTH_SESSION_COOKIE_NAME } from "../config/constants";

export const HOST_COOKIE_PREFIX = "__Host-";

/** Base name of the cookie the admin's own session is parked in. */
const IMPERSONATION_RETURN_COOKIE_BASE = "imp_return_session";

function hostOnly(base: string): string {
  return cookiesRequireHttps() ? HOST_COOKIE_PREFIX + base : base;
}

/** The session cookie, `__Host-vulnradar_session` over HTTPS. */
export function sessionCookieName(): string {
  return hostOnly(AUTH_SESSION_COOKIE_NAME);
}

/**
 * The cookie lib/auth/impersonation.ts parks the admin's own session token in
 * while they act as someone else. It holds a raw bearer token.
 */
export function impersonationReturnCookieName(): string {
  return hostOnly(IMPERSONATION_RETURN_COOKIE_BASE);
}

/**
 * The cookie that binds a sign-in started here (OAuth, Discord, staff OIDC)
 * to the browser that started it, `__Host-<base>` over HTTPS. Under a plain
 * name a sibling subdomain could plant the nonce of a flow the attacker began
 * for their own account, and the callback, handed the attacker's code and
 * state, would accept it and sign the victim in as the attacker: the same
 * login CSRF the session prefix closes, one step earlier.
 */
export function loginNonceCookieName(base: string): string {
  return hostOnly(base);
}

/**
 * The plain names the prefixed ones replaced, which a browser signed in
 * before 4.0.0 still sends. Over HTTPS they are never read: falling back to
 * one for a release would keep the planting hole open for that release, so
 * 4.0.0 signs everyone out once instead and middleware expires them. Empty
 * without HTTPS, where the plain names are the live ones.
 */
export function unprefixedAuthCookieNames(): string[] {
  if (!cookiesRequireHttps()) return [];
  return [AUTH_SESSION_COOKIE_NAME, IMPERSONATION_RETURN_COOKIE_BASE];
}

type CookieDeleter = {
  delete(name: string): unknown;
  delete(options: {
    name: string;
    path: string;
    secure: boolean;
    httpOnly: boolean;
    sameSite: "lax";
    maxAge: number;
  }): unknown;
};

/**
 * Expire an auth cookie. Next's delete(name) writes `Path=/` and an epoch
 * Expires but no Secure, and a browser ignores a `__Host-` Set-Cookie that is
 * not Secure, so over HTTPS a sign-out written that way would leave the
 * session cookie in place. Without HTTPS the plain delete is the right one.
 */
export function deleteAuthCookie(store: CookieDeleter, name: string): void {
  if (!cookiesRequireHttps()) {
    store.delete(name);
    return;
  }
  store.delete({
    name,
    path: "/",
    secure: true,
    httpOnly: true,
    sameSite: "lax",
    maxAge: 0,
  });
}
