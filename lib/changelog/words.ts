import { GENERATED_CHECKS_LABEL } from "@/lib/config/check-stats.generated";
import { groupNumbers } from "@/lib/i18n/format";
import { DEFAULT_LOCALE, type Locale } from "@/lib/i18n/config";
import { CHANGELOG, type Release } from "@/lib/changelog/data";
import { highlightsFor } from "@/lib/changelog/highlights";
import de from "@/lib/changelog/translations/de.json";
import es from "@/lib/changelog/translations/es.json";
import fr from "@/lib/changelog/translations/fr.json";
import ja from "@/lib/changelog/translations/ja.json";
import ptBR from "@/lib/changelog/translations/pt-BR.json";

/**
 * Release notes in the reader's language, keyed by the English text. Server
 * only, like the records in data.ts. Everything after 4.0.0 has to be there
 * (tests/lib/changelog/words.test.ts); the entries of 4.0.0 and older stay in
 * English and their page says so.
 */
const WORDS: Record<Exclude<Locale, "en">, Record<string, string>> = {
  de,
  es,
  fr,
  ja,
  "pt-BR": ptBR,
};

/** The number of checks moves without anybody editing a release note. */
const key = (english: string) =>
  english.replaceAll(GENERATED_CHECKS_LABEL, "{checks}");

export function releaseText(locale: string, english: string): string {
  const words = locale === DEFAULT_LOCALE ? null : WORDS[locale as "de"];
  const text = words?.[key(english)];
  return text
    ? groupNumbers(text.replaceAll("{checks}", GENERATED_CHECKS_LABEL), locale)
    : english;
}

const FIRST_IN_ENGLISH = CHANGELOG.findIndex((r) => r.version === "4.0.0");

/** Whether a release's own entries are written in English only. */
export function entriesInEnglishOnly(release: Release): boolean {
  return CHANGELOG.indexOf(release) >= FIRST_IN_ENGLISH;
}

/** Every key a translation file has to hold. */
export function releaseTexts(): string[] {
  const texts = CHANGELOG.slice(0, FIRST_IN_ENGLISH + 1).flatMap((release) => {
    const highlights = highlightsFor(release.version);
    return [
      release.title,
      release.summary ?? "",
      ...(entriesInEnglishOnly(release)
        ? []
        : release.changes.flatMap((change) => [change.label, change.desc])),
      ...(highlights
        ? [
            highlights.lead,
            ...[...highlights.items, ...highlights.breaking].flatMap((item) => [
              item.title,
              item.body,
            ]),
            highlights.apiMigration.intro,
            ...highlights.apiMigration.steps,
          ]
        : []),
    ];
  });
  return [...new Set(texts.filter(Boolean).map(key))];
}
