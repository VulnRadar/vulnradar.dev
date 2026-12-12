import type { ReactNode } from "react";
import { createTranslator } from "next-intl";
import { getMessages } from "@/lib/i18n/messages";

/** A translator for pure helpers that take `t`, in English by default. */
export type TestT = (
  key: string,
  values?: Record<string, string | number>,
) => string;

export async function translatorFor(
  namespace: string,
  locale = "en",
): Promise<TestT> {
  const messages = await getMessages(locale as never);
  return createTranslator({
    locale,
    messages,
    namespace,
  } as never) as unknown as TestT;
}

/** The i18n provider for a render in `locale`, from the real catalog. */
export async function intlWrapperFor(locale: string) {
  const { createElement } = await import("react");
  const { NextIntlClientProvider } = await import("next-intl");
  const messages = await getMessages(locale as never);
  return function IntlIn({ children }: { children: ReactNode }) {
    return createElement(NextIntlClientProvider, {
      locale,
      messages,
      timeZone: "UTC",
      children,
    } as never);
  };
}
