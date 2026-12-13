import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  OAUTH_PROVIDER_IDS,
  isOAuthProviderId,
  isOAuthProviderConfigured,
  getOAuthClientId,
  getOAuthClientSecret,
} from "@/lib/auth/oauth-providers";

const ENV_KEYS = [
  "GITHUB_CLIENT_ID",
  "GITHUB_CLIENT_SECRET",
  "DISCORD_CLIENT_ID",
  "DISCORD_CLIENT_SECRET",
] as const;

let saved: Record<string, string | undefined> = {};

beforeEach(() => {
  saved = {};
  for (const key of ENV_KEYS) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe("isOAuthProviderId", () => {
  it("accepts the two known providers", () => {
    expect(isOAuthProviderId("github")).toBe(true);
    expect(isOAuthProviderId("discord")).toBe(true);
  });

  it("no longer knows Google, which 4.0 removed", () => {
    expect(OAUTH_PROVIDER_IDS).toEqual(["github", "discord"]);
    expect(isOAuthProviderId("google")).toBe(false);
  });

  it("rejects anything else", () => {
    expect(isOAuthProviderId("facebook")).toBe(false);
    expect(isOAuthProviderId("")).toBe(false);
    expect(isOAuthProviderId("Google")).toBe(false);
  });
});

describe("isOAuthProviderConfigured", () => {
  it("is false when neither env var is set", () => {
    expect(isOAuthProviderConfigured("github")).toBe(false);
  });

  it("is false when only the client id is set", () => {
    process.env.GITHUB_CLIENT_ID = "abc";
    expect(isOAuthProviderConfigured("github")).toBe(false);
  });

  it("is false when only the client secret is set", () => {
    process.env.GITHUB_CLIENT_SECRET = "abc";
    expect(isOAuthProviderConfigured("github")).toBe(false);
  });

  it("is true once both the client id and secret are set", () => {
    process.env.GITHUB_CLIENT_ID = "abc";
    process.env.GITHUB_CLIENT_SECRET = "def";
    expect(isOAuthProviderConfigured("github")).toBe(true);
  });

  it("checks each provider independently", () => {
    process.env.GITHUB_CLIENT_ID = "abc";
    process.env.GITHUB_CLIENT_SECRET = "def";
    expect(isOAuthProviderConfigured("github")).toBe(true);
    expect(isOAuthProviderConfigured("discord")).toBe(false);
  });
});

describe("getOAuthClientId / getOAuthClientSecret", () => {
  it("reads from the provider's own env vars", () => {
    process.env.DISCORD_CLIENT_ID = "discord-id";
    process.env.DISCORD_CLIENT_SECRET = "discord-secret";
    expect(getOAuthClientId("discord")).toBe("discord-id");
    expect(getOAuthClientSecret("discord")).toBe("discord-secret");
  });

  it("returns undefined when unset", () => {
    expect(getOAuthClientId("github")).toBeUndefined();
    expect(getOAuthClientSecret("github")).toBeUndefined();
  });
});
