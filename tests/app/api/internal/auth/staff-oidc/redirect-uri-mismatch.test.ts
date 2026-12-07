/**
 * A staff SSO redirect URI mismatch locks every SSO staff member out.
 *
 * The IdP compares the redirect_uri of the authorize request, the one the
 * operator registered in its console, and the one re-sent with the code at
 * the token exchange, and refuses the sign-in if any two differ. So the start
 * route and the callback have to send the same string, and it has to be the
 * one lib/config/registry.ts tells operators to register. Both routes run for
 * real here, one after the other, against the hand-typed fixture.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { externalUrl } from "@/tests/_helpers/external-urls";
import { makeCookieStore, makeHeaderStore } from "../_test-harness";

process.env.API_KEY_ENCRYPTION_KEY = "f".repeat(64);

vi.mock("@/lib/database/db", () => ({
  default: { query: vi.fn(async () => ({ rows: [] })) },
}));

const { store: cookieStore, state: cookieState } = makeCookieStore();
const { store: headerStore } = makeHeaderStore({ "user-agent": "test-agent" });
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => cookieStore),
  headers: vi.fn(async () => headerStore),
}));

vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: vi.fn(async () => "203.0.113.5"),
}));

const CONFIG = {
  issuerUrl: "https://idp.example.com",
  clientId: "id",
  clientSecret: "secret",
};
const DOC = {
  issuer: "https://idp.example.com",
  authorization_endpoint: "https://idp.example.com/authorize",
  token_endpoint: "https://idp.example.com/token",
  jwks_uri: "https://idp.example.com/jwks",
};
const mockExchange = vi.fn();
vi.mock("@/lib/auth/staff-oidc", () => ({
  getStaffOidcConfig: vi.fn(async () => CONFIG),
  getDiscoveryDocument: vi.fn(async () => DOC),
  exchangeStaffOidcCode: (...args: unknown[]) => mockExchange(...args),
  verifyStaffOidcIdToken: vi.fn(async () => {
    throw new Error("stop after the exchange");
  }),
}));

const start = (await import("@/app/api/internal/auth/staff-oidc/route")).GET;
const callback = (await import("@/app/api/v3/auth/staff-oidc/callback/route"))
  .GET;

beforeEach(() => {
  mockExchange.mockReset();
  mockExchange.mockResolvedValue({ idToken: "token" });
  cookieState.clear();
});

describe("staff SSO redirect URI", () => {
  it("is the same string at the authorize request and at the token exchange, and is the registered one", async () => {
    const registered = `https://vulnradar.dev${externalUrl("STAFF_OIDC_CALLBACK")}`;

    const started = await start(
      new NextRequest("https://vulnradar.dev/api/v3/auth/staff-oidc"),
    );
    const authorize = new URL(started.headers.get("location")!);
    const sentToIdp = authorize.searchParams.get("redirect_uri");
    expect(sentToIdp).toBe(registered);

    cookieState.set(
      "staff_oidc_nonce",
      authorize.searchParams.get("nonce") ?? "",
    );
    await callback(
      new Request(
        `https://vulnradar.dev${externalUrl("STAFF_OIDC_CALLBACK")}?code=abc&state=${authorize.searchParams.get("state")}`,
        { headers: { "user-agent": "test-agent" } },
      ),
    );

    expect(mockExchange).toHaveBeenCalledTimes(1);
    expect(mockExchange.mock.calls[0][3]).toBe(sentToIdp);
  });
});
