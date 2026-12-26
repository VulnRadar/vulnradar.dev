"use client";

import { useMemo } from "react";
import {
  NextIntlClientProvider,
  useLocale,
  useMessages,
  type AbstractIntlMessages,
} from "next-intl";

/**
 * Adds words to the ones the page above already has. next-intl's own provider
 * replaces them, so a section would have to send the shared words a second
 * time. Use SectionWords, which picks the words.
 */
export function AddWords({
  words,
  children,
}: {
  words: AbstractIntlMessages;
  children: React.ReactNode;
}) {
  const above = useMessages();
  const messages = useMemo(() => ({ ...above, ...words }), [above, words]);
  return (
    <NextIntlClientProvider locale={useLocale()} messages={messages}>
      {children}
    </NextIntlClientProvider>
  );
}
