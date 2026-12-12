/**
 * Rendering a shared component in a language, for the suites in this folder.
 *
 * The components read their words from the provider, so a test gives them one:
 * the real catalog, through next-intl's own provider, as the app does.
 */
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider, createTranslator } from "next-intl";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import type { Locale } from "@/lib/i18n/config";

/** `node` inside the provider for `locale`; English unless said. */
export function In({
  locale = "en",
  children,
}: {
  locale?: Locale;
  children: ReactNode;
}) {
  return (
    <NextIntlClientProvider
      locale={locale}
      messages={CATALOG[locale]}
      timeZone="UTC"
    >
      {children}
    </NextIntlClientProvider>
  );
}

/** A component's static markup in `locale`. */
export function markupIn(node: ReactNode, locale: Locale = "en"): string {
  return renderToStaticMarkup(<In locale={locale}>{node}</In>);
}

/** The translator for one namespace, outside a component. */
export function translatorFor<N extends "common" | "errors" | "tour">(
  namespace: N,
  locale: Locale = "en",
) {
  return createTranslator({
    locale,
    messages: CATALOG[locale],
    namespace,
  });
}

/** One catalog string, for asserting what a component should have printed. */
export function word(
  namespace: "common" | "errors" | "tour",
  key: string,
  locale: Locale,
): string {
  return (CATALOG[locale][namespace] as unknown as Record<string, string>)[key];
}

/**
 * `next-intl` with the hooks answering from the real English catalog, for a
 * suite that renders a component without a provider around it. Use it as the
 * factory of a `vi.mock("next-intl", ...)`:
 *
 *   vi.mock("next-intl", async (importOriginal) =>
 *     (await import("./_intl")).englishIntl(await importOriginal()),
 *   );
 *
 * `rich` and `has` come with the translator, so a component using them works.
 */
export function englishIntl<T extends object>(actual: T) {
  const real = actual as unknown as {
    createTranslator: typeof createTranslator;
  };
  const cache = new Map<string, unknown>();
  return {
    ...actual,
    useLocale: () => "en",
    useTranslations: (namespace: string) => {
      let translator = cache.get(namespace);
      if (!translator) {
        translator = real.createTranslator({
          locale: "en",
          messages: CATALOG.en,
          namespace: namespace as "common",
        });
        cache.set(namespace, translator);
      }
      return translator;
    },
  };
}
