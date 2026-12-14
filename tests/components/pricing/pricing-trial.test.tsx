/**
 * The trial line and call to action on /pricing: shown to a signed-out visitor
 * and an eligible member, absent for an ineligible member and with no offer.
 * The offer comes from the server, so these cases are the prop the page passes.
 */
import { describe, expect, it } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import { PricingCards, type Plan } from "@/components/pricing/pricing-cards";
import { DEFAULT_PHONE_PLAN_ID } from "@/components/pricing/pricing-sections";
import { PLANS } from "@/lib/billing/catalog";
import { PricingFaq } from "@/components/pricing/pricing-faq";

type Locale = "en" | "de";

function html(ui: ReactElement, locale: Locale = "en"): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={CATALOG[locale]}
      timeZone="UTC"
    >
      {ui}
    </NextIntlClientProvider>,
  );
}

const plans: Plan[] = PLANS.map((p) => ({
  id: p.id,
  stripeId: p.id === "free" ? null : p.id,
  name: p.name.replace(" Supporter", ""),
  positioning: "",
  price: p.priceInCents / 100,
  interval: "month",
  scansPerDay: p.limits.dailyScans,
  popular: p.id === DEFAULT_PHONE_PLAN_ID,
  specs: [],
}));

function rail(
  over: Partial<Parameters<typeof PricingCards>[0]> = {},
  locale: Locale = "en",
) {
  return html(
    <PricingCards
      plans={plans}
      billing="monthly"
      currentPlan="free"
      isGifted={false}
      isLoggedIn={false}
      isStaff={false}
      universal="x"
      selectedPlanId={DEFAULT_PHONE_PLAN_ID}
      onSelectPlan={() => {}}
      {...over}
    />,
    locale,
  );
}

const TRIAL_LINE =
  "7-day free trial, card required, cancel any time before it ends and you are not charged";
const count = (haystack: string, needle: string) =>
  haystack.split(needle).length - 1;

describe("the trial on /pricing", () => {
  it("shows a signed-out visitor the line and the call to action on every paid plan", () => {
    const out = rail({ trial: { days: 7 } });
    expect(count(out, TRIAL_LINE)).toBe(3);
    expect(count(out, "Start 7-day trial")).toBe(3);
    // The free plan keeps its own button.
    expect(out).toContain("Start Free");
    // Signed out goes to sign-up and comes back to the plan's checkout.
    expect(out).toContain(
      "/signup?redirect=%2Fcheckout%2Fpro_supporter_monthly",
    );
    expect(out).not.toContain("Start free, upgrade later");
  });

  it("takes the number of days from the offer, not from the page", () => {
    const out = rail({ trial: { days: 14 } });
    expect(out).toContain("Start 14-day trial");
    expect(out).toContain("14-day free trial, card required");
    expect(out).not.toContain("7-day");
  });

  it("shows an eligible member the trial call to action on the checkout link", () => {
    const out = rail({ isLoggedIn: true, trial: { days: 7 } });
    expect(count(out, "Start 7-day trial")).toBe(3);
    expect(out).toContain('href="/checkout/pro_supporter_monthly"');
    expect(out).toContain('href="/checkout/core_supporter_monthly"');
    expect(out).not.toContain("Upgrade to");
  });

  it("follows the billing period in the link it sends the member to", () => {
    const out = rail({
      isLoggedIn: true,
      billing: "yearly",
      trial: { days: 7 },
    });
    expect(out).toContain('href="/checkout/pro_supporter_yearly"');
  });

  it("shows an ineligible member the normal Subscribe flow with no trial copy", () => {
    const out = rail({ isLoggedIn: true, trial: null });
    expect(out).not.toContain("free trial");
    expect(out).not.toContain("Start 7-day trial");
    expect(out).toContain("Upgrade to Pro");
  });

  it("shows nothing about trials when no offer is passed (billing or trials off)", () => {
    const out = rail();
    expect(out).not.toContain("free trial");
    expect(out).not.toContain("trial");
  });

  it("does not offer a trial on the plan the member is already on", () => {
    const out = rail({
      isLoggedIn: true,
      currentPlan: "core_supporter",
      trial: { days: 7 },
    });
    expect(count(out, "Start 7-day trial")).toBe(2);
    expect(out).toContain("Current Plan");
  });

  it("does not offer staff a trial on the plans their floor already includes", () => {
    const out = rail({
      isLoggedIn: true,
      isStaff: true,
      currentPlan: "pro_supporter",
      trial: { days: 7 },
    });
    expect(out).toContain("Included in staff access");
    // Only Elite is above the staff floor and still buyable.
    expect(count(out, "Start 7-day trial")).toBe(1);
  });

  it("says it in German from the catalog", () => {
    const de = CATALOG.de.pricing as unknown as Record<string, string>;
    const out = rail({ trial: { days: 7 } }, "de");
    const escaped = (s: string) => s.replace(/&/g, "&amp;");
    expect(out).toContain(escaped(de.trialLine.replace("{days}", "7")));
    expect(out).toContain(de.startTrial.replace("{days}", "7"));
    expect(out).not.toContain("free trial");
  });
});

describe("the trial question in the pricing FAQ", () => {
  it("answers yes with the trial length while a trial is offered", () => {
    const out = html(<PricingFaq trialDays={7} />);
    expect(out).toContain("Yes: a 7-day free trial on any paid plan");
    expect(out).not.toContain("the free tier is the trial");
  });

  it("keeps the no answer when there is no offer", () => {
    expect(html(<PricingFaq />)).toContain("the free tier is the trial");
  });
});
