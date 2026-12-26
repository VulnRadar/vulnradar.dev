import { useLocale } from "next-intl";
import {
  createFormatters,
  type FormatterOptions,
  type Formatters,
} from "./format";

/**
 * Formatting for a component that renders in the reader's language. The words
 * for a severity are in severity-hooks.ts, with
 * the words they read.
 *
 * This file does not say "use client" on purpose: next-intl's own hooks work
 * in a client component and in a synchronous server component, and so does
 * this. An async server component uses the equivalent in server.ts.
 */

/**
 * Dates, relative times and numbers in the reader's language.
 *
 *   const fmt = useFormatters();
 *   <time dateTime={iso}>{fmt.date(iso) ?? t("unknownDate")}</time>
 *
 * The language is the provider's, so it follows the account's setting like
 * every translated string does. The same object comes back every render.
 */
export function useFormatters(options?: FormatterOptions): Formatters {
  return createFormatters(useLocale(), options);
}
