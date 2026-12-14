import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LEGAL_NAV_PAGES } from "@/components/legal/legal-pages";
import { toc as billingToc } from "@/components/docs/toc/billing";
import { STATIC_PUBLIC_ROUTES } from "@/lib/seo/routes";
import {
  REFERRAL_TERMS_DATE,
  REFERRAL_TERMS_VERSION,
} from "@/lib/referrals/states";

/**
 * The referral program terms have their own version and date. The main
 * Terms date decides who must accept again and signs out installed browser
 * extensions, so publishing or revising this page must never read it.
 */
const ROOT = path.resolve(__dirname, "..", "..", "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

describe("referral program terms page", () => {
  const page = read("app/legal/referral-program/page.tsx");

  it("is dated and versioned from states.ts", () => {
    expect(REFERRAL_TERMS_DATE).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(page).toMatch(/lastUpdated=\{REFERRAL_TERMS_DATE\}/);
    expect(page).toContain("{REFERRAL_TERMS_VERSION}");
    expect(page).toContain('from "@/lib/referrals/states"');
    expect(REFERRAL_TERMS_VERSION).not.toBe("");
  });

  it("never reads the Terms date", () => {
    expect(page).not.toContain("TERMS_UPDATED_AT");
    expect(read("app/legal/referral-program/layout.tsx")).not.toContain(
      "TERMS_UPDATED_AT",
    );
  });

  it("takes every number from the referral defaults, not from literals", () => {
    for (const name of [
      "CONFIG_REFERRAL_DISCOUNT_PERCENT",
      "CONFIG_REFERRAL_REWARD_PERCENT",
      "CONFIG_REFERRAL_HOLD_DAYS",
      "CONFIG_REFERRAL_ATTRIBUTION_DAYS",
      "CONFIG_REFERRAL_DISCOUNT_WINDOW_DAYS",
      "CONFIG_REFERRAL_MAX_REWARDS_PER_YEAR",
      "CONFIG_REFERRAL_LIFETIME_CAP_CENTS",
      "CONFIG_REFERRAL_CREDIT_EXPIRY_DAYS",
    ]) {
      expect(page, name).toContain(name);
    }
    expect(page).not.toMatch(/[\u2014\u2013\u00b7]/);
  });
});

describe("what does not qualify states the window rule conversion applies", () => {
  // lib/referrals/conversion.ts rejects a referral as window_passed when the
  // subscription started after the window, or its first charge came after the
  // window and over a week after the trial ended (or the start, with no trial).
  // The terms listed neither, so a referrer had no way to know.
  const page = read("app/legal/referral-program/page.tsx");
  const section = page
    .slice(page.indexOf('id="not-eligible"'), page.indexOf('id="data"'))
    .replace(/\s+/g, " ");

  it("names a subscription started after the window", () => {
    expect(section).toContain(
      'started more than{" "} {discountWindowDays} days after their account was created',
    );
  });

  it("names a first charge more than a week after the trial or the start", () => {
    expect(section).toContain(
      "more than a week after the free trial ended, or after the subscription started when there was no trial",
    );
    // "a week" is the grace conversion applies; one cannot change alone.
    expect(read("lib/referrals/conversion.ts")).toContain(
      "const FIRST_CHARGE_GRACE_MS = 7 * DAY_MS;",
    );
  });
});

describe("referral program terms are listed with the legal pages", () => {
  it("is a tab, an index entry and a real page", () => {
    expect(LEGAL_NAV_PAGES.map((p) => p.href)).toContain(
      "/legal/referral-program",
    );
    expect(read("app/legal/page.tsx")).toContain(
      'href: "/legal/referral-program"',
    );
  });

  it("is in the sitemap with its own date, not the Terms date", () => {
    const route = STATIC_PUBLIC_ROUTES.find(
      (r) => r.path === "/legal/referral-program",
    );
    expect(route?.lastModified).toBe(REFERRAL_TERMS_DATE);
  });

  it("is compiled into the assistant's legal knowledge with its own date", () => {
    const script = read("scripts/knowledge/compile-legal-knowledge.mjs");
    expect(script).toContain('route: "/legal/referral-program"');
    expect(script).toContain("REFERRAL_TERMS_DATE");
  });
});

describe("billing docs referral section", () => {
  const docs = read("app/docs/billing/page.tsx");

  it("is in the page and its table of contents", () => {
    expect(docs).toContain('<DocsSection id="referrals"');
    expect(billingToc.map((t) => t.id)).toContain("referrals");
  });

  it("names the switch, the settings group and the terms", () => {
    expect(docs).toContain("REFERRALS_ENABLED");
    expect(docs).toContain("/docs/config#settings-referrals");
    expect(docs).toContain("/legal/referral-program");
  });
});
