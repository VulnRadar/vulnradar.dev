/**
 * /pricing in German: every sentence on the page comes from the pricing
 * catalog, the prices and quotas are formatted rather than translated, and
 * the highlight on an unlimited value does not depend on the word for it.
 */
import { describe, expect, it } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import { PricingCards, type Plan } from "@/components/pricing/pricing-cards";
import { PricingFeatures } from "@/components/pricing/pricing-features";
import { PricingFaq } from "@/components/pricing/pricing-faq";
import { PricingHero } from "@/components/pricing/pricing-hero";
import { PricingCta } from "@/components/pricing/pricing-cta";
import { DEFAULT_PHONE_PLAN_ID } from "@/components/pricing/pricing-sections";
import { PLANS } from "@/lib/billing/catalog";

type Words = Record<string, string> & {
  faq: Record<string, { q: string }>;
};
const words = (locale: "en" | "de") =>
  CATALOG[locale].pricing as unknown as Words;

const de = words("de");
const en = words("en");

function html(ui: ReactElement): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="de" messages={CATALOG.de} timeZone="UTC">
      {ui}
    </NextIntlClientProvider>,
  );
}

/** What React writes into markup for a catalog sentence. */
const escaped = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/'/g, "&#x27;");

const plans: Plan[] = PLANS.map((p) => ({
  id: p.id,
  stripeId: p.id === "free" ? null : p.id,
  name: p.name,
  positioning: "",
  price: p.priceInCents / 100,
  interval: "month",
  monitoredSites: p.limits.scheduledScans,
  popular: p.id === DEFAULT_PHONE_PLAN_ID,
  specs: [
    { label: de.specSites, value: de.unlimited, tone: "unlimited" },
    { label: de.specHistory, value: de.none, tone: "none" },
  ],
}));

describe("/pricing in German", () => {
  it("words the hero and its billing toggle from the catalog", () => {
    const out = html(
      <PricingHero billing="monthly" onBillingChange={() => {}} />,
    );
    expect(out).toContain(de.heroTitle);
    expect(out).toContain(`aria-label="${de.billingPeriod}"`);
    expect(out).toContain(`>${de.monthly}</button>`);
    expect(out).not.toContain(en.heroTitle);
  });

  it("words the plan rail, and tones the values by meaning not by text", () => {
    const out = html(
      <PricingCards
        plans={plans}
        billing="yearly"
        currentPlan="free"
        isGifted={false}
        isLoggedIn={false}
        isStaff={false}
        universal="x"
        selectedPlanId={DEFAULT_PHONE_PLAN_ID}
        onSelectPlan={() => {}}
        changesEffectiveDate="2027-03-02"
      />,
    );
    expect(out).toContain(de.recommended);
    expect(out).toContain(de.everyPlanTitle);
    expect(out).toContain(escaped(de.startFreeLater));
    expect(out).toContain(de.freeForever);
    expect(out).toContain(escaped(de.usdNote));
    // "Unbegrenzt" takes the accent, "Keine" recedes.
    expect(out).toMatch(/text-primary[^>]*>Unbegrenzt</);
    expect(out).toMatch(/text-muted-foreground[^>]*>Keine</);
    expect(out).not.toContain("Most picked");
  });

  it("words the comparison table, its sections and its rows", () => {
    const out = html(
      <PricingFeatures
        selectedPlanId={DEFAULT_PHONE_PLAN_ID}
        onSelectPlan={() => {}}
      />,
    );
    for (const key of [
      "lineByLine",
      "secScanning",
      "rowScansPerDay",
      "colLimit",
    ]) {
      expect(out, key).toContain(escaped(de[key]));
    }
    expect(out).toContain(`aria-label="${de.limitsCompared}"`);
    expect(out).not.toContain("Scans per day");
  });

  it("words every question from the catalog", () => {
    const out = html(<PricingFaq />);
    expect(out).toContain(escaped(de.faqTitle));
    for (const entry of Object.values(de.faq)) {
      expect(out).toContain(escaped(entry.q));
    }
    expect(out).not.toContain("Before you enter a card");
  });

  it("words the closing band", () => {
    const out = html(<PricingCta isLoggedIn={false} />);
    expect(out).toContain(escaped(de.ctaTitle));
    expect(out).toContain(escaped(de.ctaStart));
    expect(out).toContain(escaped(de.ctaDocs));
  });
});
