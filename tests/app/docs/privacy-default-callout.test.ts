import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { englishSource } from "@/tests/components/profile/_english-source";

/**
 * New scans being public is the one fact a reader most needs before a first
 * scan, and the docs named switches that had been renamed. The callout is one
 * component on three pages, and the names in it are read from the real controls.
 */
const flat = (file: string) => readFileSync(file, "utf8").replace(/\s+/g, " ");
const callout = flat("components/docs/docs-public-by-default.tsx");

describe("the public-by-default callout", () => {
  it.each(["app/docs/page.tsx", "app/docs/sharing/page.tsx"])(
    "is on %s",
    (page) => {
      expect(flat(page)).toContain("<DocsPublicByDefault />");
    },
  );

  it("sits under the home page's Use panel, before the Build block", () => {
    const home = flat("app/docs/page.tsx");
    const use = home.indexOf('aria-labelledby="use-heading"');
    const callout = home.indexOf("<DocsPublicByDefault />");
    const build = home.indexOf('aria-labelledby="build-heading"');
    expect(use).toBeGreaterThan(-1);
    expect(callout).toBeGreaterThan(use);
    expect(build).toBeGreaterThan(callout);
  });

  it("opens the Who can see your scan results section on sharing", () => {
    const sharing = flat("app/docs/sharing/page.tsx");
    expect(sharing).toMatch(
      /id="who-can-see" title="Who can see your scan results"> <DocsPublicByDefault \/>/,
    );
  });

  it("names the switches the account page really has", () => {
    // The names live in the catalog now; the tab prints them through t().
    const privacyTab = englishSource(
      readFileSync("components/profile/tabs/profile-privacy-tab.tsx", "utf8"),
    ).replace(/\s+/g, " ");
    const name = "Scans are public by default";
    expect(privacyTab).toContain(name);
    expect(callout).toContain(name);
    // The account-level share listing default was removed in 4.0.0.
    expect(callout).not.toContain("List new shares");
    expect(privacyTab).not.toContain("List new shares");
  });

  it("names the per-scan control the form really has", () => {
    const messages = JSON.parse(
      readFileSync("lib/i18n/messages/en/scan.json", "utf8"),
    ) as Record<string, string>;
    expect(callout).toContain(messages.keepPrivate);
  });
});
