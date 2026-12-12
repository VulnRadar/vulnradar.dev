import type { ReactNode } from "react";
import { NextIntlClientProvider, createTranslator } from "next-intl";
import { getMessages } from "@/lib/i18n/messages";
import type { DevTranslator } from "@/components/profile/tabs/developer/types";

const CATALOGS = {
  en: await getMessages("en"),
  de: await getMessages("de"),
};

export type DevLocale = keyof typeof CATALOGS;

/** Wraps a Developer-tab component in the catalog of one language (English by default). */
export function Intl({
  children,
  locale = "en",
}: {
  children: ReactNode;
  locale?: DevLocale;
}) {
  return (
    <NextIntlClientProvider
      locale={locale}
      messages={CATALOGS[locale]}
      timeZone="UTC"
    >
      {children}
    </NextIntlClientProvider>
  );
}

/** The `profileDeveloper` translator the pure helpers take, outside React. */
export function devT(locale: DevLocale = "en"): DevTranslator {
  return createTranslator({
    locale,
    messages: CATALOGS[locale],
    namespace: "profileDeveloper",
  }) as unknown as DevTranslator;
}
