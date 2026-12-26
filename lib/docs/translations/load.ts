import { DEFAULT_LOCALE, type Locale } from "@/lib/i18n/config";
import { globalSingleton } from "@/lib/runtime/global-singleton";
import { TRANSLATIONS } from "./catalog";
import type { DocsWords } from "./lookup";

/**
 * The words around every page: the menus, the contents lists and the labels of
 * the docs components. A page falls back to them, so its heading and the
 * contents entry that links to it are one translation.
 */
export const FRAME = "_frame";

const NONE: Promise<DocsWords> = Promise.resolve({});
const loaded = globalSingleton(
  "vulnradar.docs.words",
  () => new Map<string, Promise<DocsWords>>(),
);

/**
 * The words of one docs page, or of the frame. The same promise every time,
 * which is what lets a component read it with `use`.
 */
export function loadDocsWords(
  locale: Locale,
  page: string,
): Promise<DocsWords> {
  if (locale === DEFAULT_LOCALE) return NONE;
  const file = `${locale}/${page}`;
  let words = loaded.get(file);
  if (!words) {
    words = readDocsWords(locale, page);
    loaded.set(file, words);
  }
  return words;
}

async function readDocsWords(locale: Locale, page: string): Promise<DocsWords> {
  const own = (await TRANSLATIONS[`${locale}/${page}`]?.())?.default ?? {};
  if (page === FRAME) return own;
  return { ...(await loadDocsWords(locale, FRAME)), ...own };
}
