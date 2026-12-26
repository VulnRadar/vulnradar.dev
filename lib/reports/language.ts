import { createTranslator } from "next-intl";
import english from "@/lib/i18n/messages/en/reports.json";
import { isLocale, type Locale } from "@/lib/i18n/config";
import {
  checkText,
  loadCheckWords,
  type CheckWords,
} from "@/lib/i18n/check-text/load";

/**
 * The words of a downloaded report. The namespace is loaded when somebody
 * picks a format, so it is not among the messages a page carries.
 */
type Messages = typeof english;

const FILES: Record<
  Exclude<Locale, "en">,
  () => Promise<{ default: Messages }>
> = {
  de: () => import("@/lib/i18n/messages/de/reports.json"),
  es: () => import("@/lib/i18n/messages/es/reports.json"),
  fr: () => import("@/lib/i18n/messages/fr/reports.json"),
  ja: () => import("@/lib/i18n/messages/ja/reports.json"),
  "pt-BR": () => import("@/lib/i18n/messages/pt-BR/reports.json"),
};

function language(
  locale: string,
  messages: Messages,
  words: CheckWords = {},
  category: (id: string) => string = (id) => id,
) {
  return {
    locale,
    t: createTranslator({
      locale,
      messages: { reports: messages },
      namespace: "reports",
    }),
    /** A check's name or description. */
    check: (text: string) => checkText(words, text),
    category,
  };
}

export type ReportLanguage = ReturnType<typeof language>;

/** What the API answers in, and every report nobody chose a language for. */
export const ENGLISH_REPORT = language("en", english);

export async function loadReportLanguage(
  locale: string,
  category: (id: string) => string,
): Promise<ReportLanguage> {
  if (!isLocale(locale) || locale === "en") return ENGLISH_REPORT;
  const [messages, words] = await Promise.all([
    FILES[locale](),
    loadCheckWords(locale),
  ]);
  return language(locale, messages.default, words, category);
}
