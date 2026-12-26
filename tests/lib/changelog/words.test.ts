/**
 * The release notes in the other languages: nothing missing, nothing left over,
 * and no number, version, path or code name lost on the way.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CHANGELOG } from "@/lib/changelog/data";
import {
  entriesInEnglishOnly,
  releaseText,
  releaseTexts,
} from "@/lib/changelog/words";
import { LOCALES } from "@/lib/i18n/config";

const english = releaseTexts();
if (process.env.RELEASE_TEXTS_OUT) {
  writeFileSync(
    process.env.RELEASE_TEXTS_OUT,
    JSON.stringify(Object.fromEntries(english.map((t) => [t, ""])), null, 2),
  );
}
// Japanese writes the month, and the day in "daily", as a number.
const fixed = (text: string) =>
  (
    text
      .replace(/\d+月|1日の/g, "")
      .match(/\/[a-z][\w/[\]-]+|\d+(?:\.\d+)*|\{checks\}/g) ?? []
  ).sort();

describe.each(LOCALES.filter((locale) => locale !== "en"))(
  "release notes in %s",
  (locale) => {
    const words: Record<string, string> = JSON.parse(
      readFileSync(`lib/changelog/translations/${locale}.json`, "utf8"),
    );

    it("has every text and no other", () => {
      expect(Object.keys(words).sort()).toEqual([...english].sort());
      expect(Object.values(words).filter((text) => !text.trim())).toEqual([]);
    });

    it("keeps the numbers, versions and paths", () => {
      const wrong = Object.entries(words).filter(
        ([from, to]) => fixed(from).join(" ") !== fixed(to).join(" "),
      );
      expect(wrong).toEqual([]);
    });
  },
);

it("falls back to the English for a text nobody translated", () => {
  expect(releaseText("de", "Not a release note")).toBe("Not a release note");
  expect(entriesInEnglishOnly(CHANGELOG[0])).toBe(false);
  expect(entriesInEnglishOnly(CHANGELOG.at(-1)!)).toBe(true);
});
