import { LOCALES, LOCALE_ENGLISH_NAMES } from "@/lib/i18n/config";

/**
 * The "Languages" section both /llms.txt and /llms-full.txt carry, so an answer
 * engine does not read the five other languages as translated pages. Only the
 * interface is translated (lib/i18n/messages), and every page keeps one URL.
 */
export function languagesSection(): string[] {
  const names = LOCALES.map((locale) => LOCALE_ENGLISH_NAMES[locale]);
  return [
    "## Languages",
    "",
    `The interface is available in ${names.length} languages: ${names.join(", ")}. What is translated is the interface itself: the home page, pricing, sign-in, the scan form and results, the dashboard, account settings, support, and the emails an account receives. The reader chooses in the account settings, or the language comes from a cookie or the browser's language setting.`,
    "",
    "Every page has one URL in every language, and the page a crawler fetches is always English. The documentation, the check guides and the legal text are in English only.",
    "",
  ];
}
