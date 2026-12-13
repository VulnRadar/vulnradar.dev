import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import type { Locale } from "@/lib/i18n/config";

/**
 * A landing section rendered the way a request renders it: inside the
 * provider, with that language's catalog. The sections read every word from
 * the landing namespace, so a render without it prints dotted keys.
 */
export function renderLanding(node: ReactNode, locale: Locale = "en"): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={CATALOG[locale]}
      timeZone="UTC"
    >
      {node}
    </NextIntlClientProvider>,
  );
}

/** One language's landing namespace, flat enough to read by key. */
export function landingMessages(locale: Locale): Record<string, unknown> {
  return CATALOG[locale].landing as Record<string, unknown>;
}

/** A dotted key out of a language's landing namespace. */
export function landingText(locale: Locale, key: string): string {
  let node: unknown = landingMessages(locale);
  for (const part of key.split(".")) {
    node = (node as Record<string, unknown>)[part];
  }
  if (typeof node !== "string") throw new Error(`landing.${key} is not text`);
  return node;
}
