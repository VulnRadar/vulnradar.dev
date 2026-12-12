import { createTranslator } from "next-intl";
import type { Locale } from "./config";
import { getMessages, type Messages } from "./messages";

/**
 * A translator for one language and namespace with no request behind it.
 *
 * A worker, a webhook or a cron sweep has no cookie to read and no
 * next-intl request config, so getTranslations() is not available to it. This
 * builds the same translator by hand, on the same catalog and with the same
 * English-behind fallback (messages.ts) a page gets. The locale is the
 * recipient's (recipient-locale.ts), never the process's.
 */
export async function getServerTranslator<
  Namespace extends keyof Messages & string,
>(locale: Locale, namespace: Namespace) {
  return createTranslator({
    locale,
    messages: await getMessages(locale),
    namespace,
  });
}
