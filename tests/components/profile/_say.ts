import { createTranslator } from "next-intl";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import type { Locale } from "@/lib/i18n/config";
import type { Say } from "@/components/profile/say";

/**
 * A translator on one profile namespace, for tests that call a save helper or
 * a validator directly instead of rendering it (what useTranslations hands the
 * component in the app).
 */
export function sayIn(namespace: string, locale: Locale = "en"): Say {
  return createTranslator({
    locale,
    messages: CATALOG[locale],
    namespace: namespace as never,
  }) as unknown as Say;
}

/**
 * The `next-intl` module for a suite that calls components as plain functions
 * (no provider, no renderer): `useTranslations` answers from the English
 * catalog straight away.
 */
export async function englishNextIntl() {
  const actual = await import("next-intl");
  return {
    ...actual,
    useLocale: () => "en",
    useTranslations: (namespace?: string) =>
      actual.createTranslator({
        locale: "en",
        messages: CATALOG.en,
        namespace: namespace as never,
      }),
  };
}
