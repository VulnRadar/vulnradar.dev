import type { ReactNode } from "react";
import { NextIntlClientProvider, createTranslator } from "next-intl";
import { getMessages } from "@/lib/i18n/messages";
import type { Locale } from "@/lib/i18n/config";
import type { ShareTranslate } from "@/components/support/ticket-dialog-logic";

const de = await getMessages("de");

/** The support surfaces rendered in German, to prove their words come from the catalog. */
export function IntlDe({ children }: { children: ReactNode }) {
  return (
    <NextIntlClientProvider locale="de" messages={de} timeZone="UTC">
      {children}
    </NextIntlClientProvider>
  );
}

/** The `support` namespace as a plain function, for the logic modules that take a translator. */
export async function supportTranslator(
  locale: Locale = "en",
): Promise<ShareTranslate> {
  return createTranslator({
    locale,
    messages: await getMessages(locale),
    namespace: "support",
  }) as unknown as ShareTranslate;
}
