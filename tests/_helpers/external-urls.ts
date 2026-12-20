import fs from "node:fs";
import path from "node:path";

/**
 * The hand-typed URLs other people hold, for a suite that proves its emitter
 * sends exactly one of them. Reading the expected string from here and not
 * from FROZEN is the point: a test that compared the code with its own
 * constant would pass when both were wrong.
 *
 * Two lists. CURRENT is what this server writes from 4.0.0 on: the addresses
 * with no API version in them. tests/fixtures/external-urls.json is what
 * outside systems were given before 4.0.0, which still has to answer until
 * API v3 retires.
 */
const CURRENT: Readonly<Record<string, string>> = {
  HEALTH: "/api/health/ready",
  STRIPE_WEBHOOK: "/api/webhooks/stripe",
  UNSUBSCRIBE: "/api/account/unsubscribe",
  DISCORD_CALLBACK: "/api/auth/discord/callback",
  OAUTH_CALLBACK: "/api/auth/oauth/google/callback",
  STAFF_OIDC_CALLBACK: "/api/auth/staff-oidc/callback",
  WHOAMI_IP: "/api/whoami-ip",
  AVATAR: "/api/avatar/42",
  BADGE:
    "/api/badge/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  VERSION: "/api/version",
  SECURITY_TXT: "/api/security-txt",
  API_HEALTH: "/api/health",
};

const v3Rows = (
  JSON.parse(
    fs.readFileSync(
      path.resolve(__dirname, "../fixtures/external-urls.json"),
      "utf8",
    ),
  ) as { permalinks: { key: string; sample: string }[] }
).permalinks;

/** The address this server writes today for `key`. */
export function externalUrl(key: string): string {
  const url = CURRENT[key];
  if (!url) throw new Error(`No current external URL for ${key}`);
  return url;
}

/** The address outside systems were given before 4.0.0 for `key`. */
export function v3ExternalUrl(key: string): string {
  const row = v3Rows.find((r) => r.key === key);
  if (!row) throw new Error(`tests/fixtures/external-urls.json has no ${key}`);
  return row.sample;
}

/** The OAuth callback the provider console holds for `provider`. */
export function oauthCallbackUrl(provider: string): string {
  return externalUrl("OAUTH_CALLBACK").replace("/google/", `/${provider}/`);
}

/** The path of the redirect_uri a request carried, wherever it was sent. */
export function redirectPath(uri: string | null): string | null {
  return uri === null ? null : new URL(uri).pathname;
}
