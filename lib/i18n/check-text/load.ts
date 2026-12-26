import { isLocale, type Locale } from "@/lib/i18n/config";

/**
 * The name and one-line description of every check, by their English text.
 *
 * Keyed by the English and not by the check, so a check that is reworded shows
 * its new English until somebody translates it, never an old translation. The
 * longer texts (the explanation, the fix) are translated on demand
 * (lib/i18n/finding-translation.ts).
 */
export type CheckWords = Readonly<Record<string, string>>;

const FILES: Record<
  Exclude<Locale, "en">,
  () => Promise<{ default: CheckWords }>
> = {
  de: () => import("./de.json"),
  es: () => import("./es.json"),
  fr: () => import("./fr.json"),
  ja: () => import("./ja.json"),
  "pt-BR": () => import("./pt-BR.json"),
};

/** One language's words, or nothing for English. */
export async function loadCheckWords(locale: string): Promise<CheckWords> {
  if (!isLocale(locale) || locale === "en") return {};
  return (await FILES[locale]()).default;
}

export const checkText = (words: CheckWords, english: string): string =>
  Object.hasOwn(words, english) ? words[english] : english;
