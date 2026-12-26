import { getLocale, getTranslations } from "next-intl/server";
import { getPaidPlans } from "@/lib/billing/catalog";
import { APP_NAME } from "@/lib/config/constants";
import { fromEnglish } from "@/lib/i18n/from-english";
import en from "@/lib/i18n/messages/en/alternatives.json";

/** The comparison data is English; a page shows it through these messages. */
export function alternativeValues(locale: string) {
  const prices = getPaidPlans().map((plan) => plan.priceInCents / 100);
  return {
    app: APP_NAME,
    prices: new Intl.ListFormat(locale, { type: "disjunction" }).format(
      prices.map((price) => `$${price}`),
    ),
    cheapest: String(Math.min(...prices)),
    dearest: String(Math.max(...prices)),
  };
}

export async function getAlternativeWords() {
  const [locale, t] = await Promise.all([
    getLocale(),
    getTranslations("alternatives.data"),
  ]);
  return fromEnglish(
    en.data,
    t,
    alternativeValues("en"),
    alternativeValues(locale),
  );
}
