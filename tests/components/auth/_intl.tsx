import type { ComponentProps, ReactElement, ReactNode } from "react";
import {
  render as rtlRender,
  type RenderOptions,
} from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider, createTranslator } from "next-intl";
import type { Locale } from "@/lib/i18n/config";
import { getMessages } from "@/lib/i18n/messages";
import type { AuthTranslator } from "@/components/auth/auth-api-error";

/**
 * The sign-in screens and the modals read the `auth` and `modals` namespaces,
 * so their suites mount them in a provider: English by default, German where
 * a test proves the words come from the catalog and not from the component.
 */
const MESSAGES = {
  en: await getMessages("en"),
  de: await getMessages("de"),
};

type TestLocale = keyof typeof MESSAGES;

export function IntlIn({
  locale = "en",
  children,
}: {
  locale?: TestLocale;
  children: ReactNode;
}) {
  return (
    <NextIntlClientProvider
      {...({
        locale,
        messages: MESSAGES[locale],
        timeZone: "UTC",
      } as unknown as ComponentProps<typeof NextIntlClientProvider>)}
    >
      {children}
    </NextIntlClientProvider>
  );
}

/** For render(ui, { wrapper: Intl }). */
export function Intl({ children }: { children: ReactNode }) {
  return <IntlIn>{children}</IntlIn>;
}

/** For render(ui, { wrapper: IntlDe }). */
export function IntlDe({ children }: { children: ReactNode }) {
  return <IntlIn locale="de">{children}</IntlIn>;
}

export function render(ui: ReactElement, options?: RenderOptions) {
  return rtlRender(ui, { wrapper: Intl, ...options });
}

/** Server-render a tree in a language and return its markup. */
export function markupIn(locale: TestLocale, ui: ReactElement): string {
  return renderToStaticMarkup(<IntlIn locale={locale}>{ui}</IntlIn>);
}

/** The `auth` translator a plain function (not a component) is handed. */
export function authT(locale: TestLocale = "en"): AuthTranslator {
  return createTranslator({
    locale: locale as Locale,
    messages: { auth: MESSAGES[locale].auth as Record<string, string> },
    namespace: "auth",
  }) as unknown as AuthTranslator;
}

/** The `modals` translator a plain function (not a component) is handed. */
export function modalsT(locale: TestLocale = "en"): AuthTranslator {
  return createTranslator({
    locale: locale as Locale,
    messages: {
      modals: MESSAGES[locale].modals as unknown as Record<string, string>,
    },
    namespace: "modals",
  }) as unknown as AuthTranslator;
}
