import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { FROZEN, V3_ADDRESSES } from "@/lib/api/frozen-paths";
import { PERMALINKS, V3_PERMALINKS } from "@/lib/api/route-registry";

/** Each entry rendered with the placeholder that names its parameter in the registry. */
function rendered(map: typeof FROZEN | typeof V3_ADDRESSES): string[] {
  return Object.values(map).map((value) => {
    if (typeof value !== "function") {
      return value === map.BADGE ? `${value}/:token` : value;
    }
    return value === map.OAUTH_CALLBACK
      ? map.OAUTH_CALLBACK(":provider")
      : map.AVATAR(":userId");
  });
}

describe("FROZEN", () => {
  it("holds exactly the strings this server writes, none of them versioned", () => {
    expect(FROZEN.HEALTH).toBe("/api/health/ready");
    expect(FROZEN.STRIPE_WEBHOOK).toBe("/api/webhooks/stripe");
    expect(FROZEN.UNSUBSCRIBE).toBe("/api/account/unsubscribe");
    expect(FROZEN.DISCORD_CALLBACK).toBe("/api/auth/discord/callback");
    expect(FROZEN.OAUTH_CALLBACK("google")).toBe(
      "/api/auth/oauth/google/callback",
    );
    expect(FROZEN.OAUTH_CALLBACK("github")).toBe(
      "/api/auth/oauth/github/callback",
    );
    expect(FROZEN.STAFF_OIDC_CALLBACK).toBe("/api/auth/staff-oidc/callback");
    expect(FROZEN.WHOAMI_IP).toBe("/api/whoami-ip");
    expect(FROZEN.AVATAR(42)).toBe("/api/avatar/42");
    expect(FROZEN.AVATAR("abc")).toBe("/api/avatar/abc");
    expect(FROZEN.BADGE).toBe("/api/badge");
    expect(FROZEN.VERSION).toBe("/api/version");
    expect(FROZEN.SECURITY_TXT).toBe("/api/security-txt");
    expect(FROZEN.API_HEALTH).toBe("/api/health");
    for (const path of rendered(FROZEN)) {
      expect(path, path).not.toMatch(/^\/api\/v\d+\//);
    }
  });

  it("produces every PERMALINKS template, and every PERMALINKS template comes from it", () => {
    expect([...rendered(FROZEN)].sort()).toEqual(
      PERMALINKS.map((link) => link.template).sort(),
    );
    expect(Object.keys(FROZEN)).toHaveLength(PERMALINKS.length);
  });

  it("imports nothing", () => {
    const source = readFileSync(
      fileURLToPath(
        new URL("../../../lib/api/frozen-paths.ts", import.meta.url),
      ),
      "utf8",
    );
    expect(source).not.toMatch(/^\s*import\s/m);
  });
});

describe("V3_ADDRESSES", () => {
  it("is every V3_PERMALINKS template, and nothing else", () => {
    expect([...rendered(V3_ADDRESSES)].sort()).toEqual(
      V3_PERMALINKS.map((link) => link.template).sort(),
    );
  });

  it("is FROZEN's address with /v3 in it, except the v3 document and the health check", () => {
    const sample = (value: string | ((x: string) => string)) =>
      typeof value === "function" ? value("x") : value;
    for (const key of Object.keys(
      V3_ADDRESSES,
    ) as (keyof typeof V3_ADDRESSES)[]) {
      if (key === "OPENAPI" || key === "HEALTH") continue;
      expect(sample(V3_ADDRESSES[key]), key).toBe(
        sample(FROZEN[key]).replace("/api/", "/api/v3/"),
      );
    }
    expect(V3_ADDRESSES.HEALTH).toBe("/api/v3/health");
    expect(V3_ADDRESSES.OPENAPI).toBe("/api/v3/openapi.json");
  });
});
