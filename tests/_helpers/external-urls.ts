import fs from "node:fs";
import path from "node:path";

/**
 * The hand-typed URLs other people hold (tests/fixtures/external-urls.json),
 * for a suite that proves its emitter sends exactly one of them. Reading the
 * expected string from here and not from FROZEN is the point: a test that
 * compared the code with its own constant would pass when both were wrong.
 */
const rows = (
  JSON.parse(
    fs.readFileSync(
      path.resolve(__dirname, "../fixtures/external-urls.json"),
      "utf8",
    ),
  ) as { permalinks: { key: string; sample: string }[] }
).permalinks;

export function externalUrl(key: string): string {
  const row = rows.find((r) => r.key === key);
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
