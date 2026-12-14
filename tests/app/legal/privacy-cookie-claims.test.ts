import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The privacy policy lists every cookie by name. It is prose, so the names are
 * written out by hand, and a list that names a cookie production no longer
 * sets is the policy describing a different product.
 */
const ROOT = path.resolve(__dirname, "..", "..", "..");
const policy = readFileSync(
  path.join(ROOT, "app/legal/privacy/page.tsx"),
  "utf8",
);
const text = policy.replace(/\s+/g, " ");

describe("privacy policy claims about cookies and keys", () => {
  // Over HTTPS both session cookies carry the __Host- prefix
  // (lib/auth/cookie-names.ts).
  it("names the session cookies as production sets them", () => {
    expect(policy).toContain("__Host-vulnradar_session");
    expect(policy).toContain("__Host-imp_return_session");
  });

  // The sign-in nonce cookies are prefixed too (loginNonceCookieName), since
  // a planted nonce signs a victim into the attacker's account.
  it("names the sign-in nonce cookies as production sets them", () => {
    expect(policy).toContain("__Host-vr_oauth_nonce");
    expect(policy).toContain("__Host-vr_discord_nonce");
    expect(policy).toContain("__Host-staff_oidc_nonce");
  });

  // The referral link's cookie (lib/referrals/attribution.ts), under both
  // names, and how long it lasts from the setting the route reads.
  it("names the referral cookie as production and plain HTTP set it", () => {
    expect(policy).toContain("__Host-vr_ref");
    expect(policy).toMatch(/>\s*vr_ref\s*</);
    expect(text).toMatch(/\{referralCookieDays\} days/);
    expect(policy).toContain('"REFERRAL_ATTRIBUTION_DAYS"');
  });

  it("says what the referral program stores and that link opens carry no visitor data", () => {
    expect(text).toMatch(/nothing about who opened the link is stored/);
    expect(text).toMatch(/keyed hashes of that account&apos;s email address/);
    expect(text).toMatch(/keyed hash of the card&apos;s fingerprint/);
  });

  it("says the prefix is dropped only without HTTPS", () => {
    expect(text).toMatch(/without HTTPS/);
  });

  // API keys are stored as a SHA-256 digest (lib/api/api-key-digest.ts), not
  // encrypted, so nothing can show one again. The sentence names the keys the
  // account generates: the AI provider key a user can connect is a different
  // key, and that one is stored encrypted so it can be sent to the provider.
  it("describes API keys as a one-way digest", () => {
    expect(text).toMatch(
      /API keys you generate are kept only as a one-way SHA-256 digest/,
    );
    expect(text).not.toMatch(/API keys are encrypted/);
    expect(text).not.toMatch(/bcrypt/);
  });
});
