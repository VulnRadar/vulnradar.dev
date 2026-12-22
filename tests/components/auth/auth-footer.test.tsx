/**
 * The sign-in pages (sign in, sign up, forgot and reset password, verify
 * email, two-factor) end in their own quiet centred footer: Terms, Privacy,
 * Status, Contact and the version, with the hosting credit under them and no
 * full-width rule.
 */
import { describe, expect, it, vi } from "vitest";
import { markupIn } from "./_intl";
import { AuthFooter } from "@/components/auth/auth-layout";
import { APP_VERSION } from "@/lib/config/client-constants";

// Read when the config module loads, so set before the imports above run.
vi.hoisted(() => {
  process.env.OPERATOR_NAME = "Example Scanning LLC";
  process.env.OPERATOR_TRADE_NAME = "VulnRadar";
  process.env.HOSTING_PROVIDER_NAME = "Example Host";
  process.env.HOSTING_PROVIDER_URL = "https://host.example";
});

const html = markupIn("en", <AuthFooter />);

function links(markup: string): [string, string][] {
  return [...markup.matchAll(/<a [^>]*?href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map(
    (m) => [m[2], m[1]],
  );
}

describe("AuthFooter", () => {
  it("links the five pages in order", () => {
    const [terms, privacy, status, contact, version] = links(html);
    expect(terms).toEqual(["Terms", "/legal/terms"]);
    expect(privacy).toEqual(["Privacy", "/legal/privacy"]);
    expect(status[0]).toBe("Status");
    expect(contact).toEqual(["Contact", "/contact"]);
    expect(version).toEqual([`v${APP_VERSION}`, "/changelog"]);
  });

  it("is a labelled nav, centred, with no rule across the page", () => {
    expect(html).toContain('<nav aria-label="Footer"');
    expect(html).toContain("text-center");
    expect(html).toContain("justify-center");
    expect(html).not.toMatch(/border-t|border-y|<hr/);
  });

  it("keeps each link a 24px target with a focus ring", () => {
    const anchors = html.match(/<a [^>]*>/g) ?? [];
    expect(anchors.length).toBeGreaterThanOrEqual(5);
    for (const a of anchors) expect(a).toMatch(/py-1\.5/);
    for (const a of anchors) expect(a).toMatch(/focus-visible:/);
  });

  it("names the company that operates the site", () => {
    expect(html).toContain("Example Scanning LLC, doing business as VulnRadar");
  });

  it("credits the host under the links", () => {
    expect(html).toMatch(/Hosted by\s*(<!-- -->)?\s*<a/);
  });

  it("no longer carries the lone locked-out link", () => {
    expect(html).not.toContain("Locked out");
  });
});
