import { afterEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import {
  deleteAuthCookie,
  impersonationReturnCookieName,
  loginNonceCookieName,
  sessionCookieName,
  unprefixedAuthCookieNames,
} from "@/lib/auth/cookie-names";
import { AUTH_SESSION_COOKIE_NAME } from "@/lib/config/constants";

afterEach(() => {
  vi.unstubAllEnvs();
});

function secureMode() {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("ALLOW_INSECURE_HTTP", "");
}

/** The Set-Cookie header Next writes for one cookies.set call. */
function setCookieHeader(
  name: string,
  options: Record<string, unknown>,
): string {
  const response = new NextResponse(null);
  response.cookies.set(name, "token", options);
  return response.headers.get("set-cookie") ?? "";
}

// A sibling subdomain can set a cookie for the parent domain under any plain
// name, which signed a victim into the attacker's session (cookie tossing).
// The browser refuses a __Host- cookie from anywhere but this host.
describe("auth cookie names over HTTPS", () => {
  it("prefixes the session cookie", () => {
    secureMode();
    expect(sessionCookieName()).toBe(`__Host-${AUTH_SESSION_COOKIE_NAME}`);
    expect(sessionCookieName()).toBe("__Host-vulnradar_session");
  });

  it("prefixes the parked admin session cookie", () => {
    secureMode();
    expect(impersonationReturnCookieName()).toBe("__Host-imp_return_session");
  });

  // A planted sign-in nonce lets the callback accept an attacker's code and
  // state in the victim's browser, signing the victim in as the attacker.
  it("prefixes the sign-in nonce cookies", () => {
    secureMode();
    expect(loginNonceCookieName("vr_oauth_nonce")).toBe(
      "__Host-vr_oauth_nonce",
    );
    expect(loginNonceCookieName("staff_oidc_nonce")).toBe(
      "__Host-staff_oidc_nonce",
    );
  });

  it("lists the plain names the prefixed ones replaced, for expiry", () => {
    secureMode();
    expect(unprefixedAuthCookieNames()).toEqual([
      "vulnradar_session",
      "imp_return_session",
    ]);
  });

  // The browser rejects a __Host- cookie that has a Domain, lacks Secure or
  // has a Path other than /, and does so silently: the sign-in would look
  // fine and the cookie would never arrive.
  it("is written with Secure and Path=/ and no Domain", () => {
    secureMode();
    const header = setCookieHeader(sessionCookieName(), {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
    });
    expect(header.startsWith("__Host-vulnradar_session=token")).toBe(true);
    expect(header).toContain("Path=/");
    expect(header).toContain("Secure");
    expect(header.toLowerCase()).not.toContain("domain=");
  });
});

describe("auth cookie names without HTTPS", () => {
  // A browser drops a Secure cookie over plain HTTP, and a __Host- cookie
  // cannot be anything but Secure, so the prefix goes with it.
  it("keeps the plain names when the operator allowed plain HTTP", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOW_INSECURE_HTTP", "1");
    expect(sessionCookieName()).toBe("vulnradar_session");
    expect(impersonationReturnCookieName()).toBe("imp_return_session");
    expect(loginNonceCookieName("vr_oauth_nonce")).toBe("vr_oauth_nonce");
    expect(unprefixedAuthCookieNames()).toEqual([]);
  });

  it("keeps the plain names outside production", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(sessionCookieName()).toBe("vulnradar_session");
    expect(impersonationReturnCookieName()).toBe("imp_return_session");
    expect(unprefixedAuthCookieNames()).toEqual([]);
  });

  it("reads the environment at call time, not at import", () => {
    vi.stubEnv("NODE_ENV", "test");
    expect(sessionCookieName()).toBe("vulnradar_session");
    secureMode();
    expect(sessionCookieName()).toBe("__Host-vulnradar_session");
  });
});

describe("deleteAuthCookie", () => {
  // Next's delete(name) writes no Secure attribute, and a browser ignores a
  // __Host- Set-Cookie without one, so a sign-out would leave the session
  // cookie in place.
  it("expires a prefixed cookie with the attributes the browser requires", () => {
    secureMode();
    const response = new NextResponse(null);
    deleteAuthCookie(response.cookies, sessionCookieName());
    const header = response.headers.get("set-cookie") ?? "";
    expect(header.startsWith("__Host-vulnradar_session=;")).toBe(true);
    expect(header).toContain("Path=/");
    expect(header).toContain("Secure");
    expect(header).toContain("Expires=Thu, 01 Jan 1970");
    expect(header.toLowerCase()).not.toContain("domain=");
  });

  it("deletes by name alone without HTTPS", () => {
    vi.stubEnv("NODE_ENV", "test");
    const store = { delete: vi.fn() };
    deleteAuthCookie(store, sessionCookieName());
    expect(store.delete).toHaveBeenCalledWith("vulnradar_session");
  });
});
