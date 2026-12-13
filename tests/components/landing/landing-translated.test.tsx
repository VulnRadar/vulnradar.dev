/**
 * The home page in German, Japanese and English (i18n-landing).
 *
 * Every section reads its words from the landing namespace, so a render in de
 * has to show the German catalog's sentences and none of the English ones it
 * used to hard-code. The checks are against the catalog (not retyped German),
 * so a reworded string does not break the test, and against the English value
 * so a key that silently falls back to English does.
 */
import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import type { Locale } from "@/lib/i18n/config";
import { LandingReadout } from "@/components/landing/landing-readout";
import { LandingSampleFinding } from "@/components/landing/landing-sample-finding";
import { LandingHowItWorks } from "@/components/landing/landing-how-it-works";
import { LandingFeatures } from "@/components/landing/landing-features";
import { LandingCategories } from "@/components/landing/landing-categories";
import { LandingUseCases } from "@/components/landing/landing-use-cases";
import { LandingApiExample } from "@/components/landing/landing-api-example";
import { LandingOpenSource } from "@/components/landing/landing-open-source";
import { LandingFaq } from "@/components/landing/landing-faq";
import { LandingHeroCard } from "@/components/landing/landing-hero-card";
import { landingText, renderLanding } from "./_render";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined }),
  usePathname: () => "/",
}));
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: null, isLoading: false }),
}));
vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => ({ featureDemoMode: true }),
}));

const { LandingHero } = await import("@/components/landing/landing-hero");
const { LandingCta } = await import("@/components/landing/landing-cta");

/** Visible text: tags dropped, entities decoded, whitespace collapsed. */
function text(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
}

/** A message with its arguments and tags removed, so it can be found in a render. */
function fragment(locale: Locale, key: string): string {
  const longest = landingText(locale, key)
    .split(/\{[^{}]*\}|<\/?\w+>/)
    .map((piece) => piece.trim())
    .sort((a, b) => b.length - a.length)[0];
  return longest;
}

const SURFACES: [string, () => ReactElement, string[]][] = [
  [
    "the readout",
    () => <LandingReadout checkCount="855+" />,
    ["readout.p1", "readout.p2", "readout.missingSecure"],
  ],
  [
    "the sample finding",
    () => <LandingSampleFinding />,
    [
      "finding.heading",
      "finding.p1",
      "finding.seeReport",
      "finding.metaCheckId",
      "finding.evidence",
      "finding.fix",
      "sample.title",
    ],
  ],
  [
    "how it works",
    () => <LandingHowItWorks categoryCount={18} />,
    ["howItWorks.heading", "howItWorks.p1", "howItWorks.pullquote"],
  ],
  [
    "the features",
    () => <LandingFeatures />,
    ["features.headline", "features.p1", "features.audit.title"],
  ],
  [
    "the category table",
    () => <LandingCategories />,
    [
      "categories.heading",
      "categories.browse",
      "categories.colLooksAt",
      "categories.items.headers.blurb",
      "categories.items.supply-chain.label",
    ],
  ],
  [
    "the use cases",
    () => <LandingUseCases />,
    [
      "useCases.heading",
      "useCases.developers.situation",
      "useCases.platform.audience",
    ],
  ],
  [
    "the API example",
    () => <LandingApiExample checkCount="855+" />,
    [
      "apiExample.heading",
      "apiExample.authDef",
      "apiExample.tryPlayground",
      "apiExample.readDocs",
      "apiExample.copy",
    ],
  ],
  [
    "the open-source band",
    () => <LandingOpenSource />,
    [
      "openSource.heading",
      "openSource.p1",
      "openSource.selfHostGuide",
      "openSource.engineLabel",
      "openSource.neverLoginLead",
    ],
  ],
  [
    "the FAQ",
    () => <LandingFaq items={[{ question: "Q1", answer: "A1" }]} />,
    ["faq.heading"],
  ],
  [
    "the hero card",
    () => <LandingHeroCard />,
    ["heroCard.fixFor", "sample.title", "sample.summary"],
  ],
  [
    "the hero",
    () => <LandingHero checkCount="855+" categoryCount={18} />,
    ["hero.title", "hero.fieldLabel", "hero.submit", "hero.demoNoAccount"],
  ],
  [
    "the closing call to action",
    () => <LandingCta freeScansPerDay={25} />,
    ["cta.heading", "cta.createAccount", "cta.tryDemo"],
  ],
];

describe.each(["de", "ja"] as const)("the home page in %s", (locale) => {
  describe.each(SURFACES)("%s", (_name, build, keys) => {
    const html = renderLanding(build(), locale);
    const body = text(html);

    it.each(keys)("prints landing.%s from the catalog", (key) => {
      expect(body).toContain(fragment(locale, key));
    });

    it.each(keys)("does not print the English landing.%s", (key) => {
      const english = fragment("en", key);
      // Words that are the same in both languages (a name, "API") are not a leak.
      if (english === fragment(locale, key)) return;
      expect(body).not.toContain(english);
    });

    it("renders no dotted key in place of a sentence", () => {
      expect(body).not.toMatch(/\blanding\.[a-z]+\.[a-z]/i);
    });
  });
});

describe("the home page in English", () => {
  it("still reads as it did before the words moved to the catalog", () => {
    const body = text(renderLanding(<LandingFeatures />));
    expect(body).toContain("Run it twice, get the same answer twice");
    expect(body).toContain("The report an auditor asks for");
  });

  it("fills the counts into the sentences", () => {
    expect(
      text(renderLanding(<LandingHowItWorks categoryCount={18} />)),
    ).toContain("fans out to 18 independent modules");
    expect(text(renderLanding(<LandingReadout checkCount="855+" />))).toContain(
      "Six lines out of 855+ checks",
    );
    expect(
      text(
        renderLanding(<LandingFaq items={[{ question: "a", answer: "b" }]} />),
      ),
    ).toContain("1 of them");
  });
});

describe("every category has a label and a blurb in every language", () => {
  const keys = Object.keys(
    (CATALOG.en.landing as { categories: { items: object } }).categories.items,
  );

  it.each(["de", "fr", "es", "pt-BR", "ja"] as const)("%s", (locale) => {
    const items = (
      CATALOG[locale].landing as {
        categories: {
          items: Record<string, { label: string; blurb: string }>;
        };
      }
    ).categories.items;
    expect(Object.keys(items).sort()).toEqual([...keys].sort());
    for (const key of keys) {
      expect(items[key].label.trim(), key).not.toBe("");
      expect(items[key].blurb.trim(), key).not.toBe("");
    }
  });
});
