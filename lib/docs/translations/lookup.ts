import { APP_NAME } from "@/lib/config/client-constants";
import { globalSingleton } from "@/lib/runtime/global-singleton";

/** One language's words for a page: the English text, and what it reads as. */
export type DocsWords = Readonly<Record<string, string>>;

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The parts of a sentence that change without the sentence changing: a number,
 * the name of this instance, an operation (`GET /scan`, `scan.create`), a host
 * or a file. "750 checks" keeps its translation when the count moves. The
 * digits of a tag (<1/>) and of a word (v4, 2FA) are not numbers.
 */
const VALUE = new RegExp(
  [
    "(?:GET|POST|PUT|PATCH|DELETE) /\\S+",
    `(?<!\\w)(?:VulnRadar|${escapeRegExp(APP_NAME)})(?!\\w)`,
    "(?<![\\w./<])[a-z]\\w*(?:\\.[a-z]\\w*)+",
    "(?<![\\w./<])\\d+(?:[.,:-]\\d+)*(?!\\w)",
  ].join("|"),
  "g",
);

const withoutValues = (text: string) => text.replace(VALUE, "\0");

const shapes = globalSingleton(
  "vulnradar.docs.word-shapes",
  () => new WeakMap<DocsWords, Map<string, string>>(),
);

function keyOfShape(words: DocsWords, text: string): string | undefined {
  let byShape = shapes.get(words);
  if (!byShape) {
    byShape = new Map(
      Object.keys(words).map((key) => [withoutValues(key), key]),
    );
    shapes.set(words, byShape);
  }
  return byShape.get(withoutValues(text));
}

/**
 * The translation of an English text, or undefined. When only a value differs
 * from the text that was translated, the new value goes into the translation,
 * and wherever that is not certain the answer is undefined: English with the
 * right number beats a translation with an old one.
 */
export function lookupDocsText(
  words: DocsWords,
  english: string,
): string | undefined {
  if (Object.hasOwn(words, english)) return words[english];
  const key = keyOfShape(words, english);
  if (key === undefined) return undefined;

  const before = key.match(VALUE) ?? [];
  const after = english.match(VALUE) ?? [];
  const values: string[] = words[key].match(VALUE) ?? [];
  const now = new Map<string, string>();
  for (const [i, value] of before.entries()) {
    if (now.has(value) && now.get(value) !== after[i]) return undefined;
    if (value !== after[i] && !values.includes(value)) return undefined;
    now.set(value, after[i]);
  }
  if (values.some((value) => !now.has(value))) return undefined;
  return words[key].replace(VALUE, (value) => now.get(value) ?? value);
}

/** Whether a text is anything but values, tags and code. */
export function isDocsProse(text: string): boolean {
  const words = text
    .replace(/<\/?\d+\/?>/g, " ")
    .replace(VALUE, " ")
    .trim();
  if (!/\p{L}{2}/u.test(words)) return false;
  if (/\s/.test(words)) return true;
  // One word on its own: a path, a field, a setting or a constant is code.
  return !/[._/:]\w|[\\@#$*={}[\]_]|\(\)|\d|[a-z][A-Z]|^[A-Z]+$|^-/.test(words);
}

/**
 * What a page shows for one English text, or undefined to leave it. "1,115" is
 * one and a bit to a German reader, so numbers are grouped the way the
 * language does, in a translation and where a number stands alone.
 */
export function translateDocsText(
  words: DocsWords,
  locale: string,
  english: string,
): string | undefined {
  return (
    isDocsProse(english) ? lookupDocsText(words, english) : english
  )?.replace(/(?<![\d,])\d{1,3}(?:,\d{3})+(?![\d,])/g, (number) =>
    new Intl.NumberFormat(locale).format(Number(number.replaceAll(",", ""))),
  );
}
