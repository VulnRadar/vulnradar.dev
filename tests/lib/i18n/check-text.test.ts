/**
 * The names and descriptions of the checks in five languages
 * (lib/i18n/check-text). A reworded check falls back to its English, so
 * without this nobody would notice that it went back.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_LOCALE, LOCALES } from "@/lib/i18n/config";
import { checkText, loadCheckWords } from "@/lib/i18n/check-text/load";

const DIR = join(process.cwd(), "lib", "scanner", "checks-data");
const texts = new Set(
  readdirSync(DIR)
    .filter((file) => file.endsWith(".json"))
    .flatMap((file) =>
      Object.values(
        JSON.parse(readFileSync(join(DIR, file), "utf8")) as Record<
          string,
          { title?: string; description?: string }
        >,
      ),
    )
    .flat()
    .flatMap(({ title, description }) => [title, description])
    .filter((text): text is string => Boolean(text)),
);

describe.each(LOCALES.filter((locale) => locale !== DEFAULT_LOCALE))(
  "%s",
  (locale) => {
    it("has every check's title and description, and nothing else", async () => {
      const words = await loadCheckWords(locale);
      expect([...texts].filter((text) => !words[text]?.trim())).toEqual([]);
      expect(Object.keys(words).filter((text) => !texts.has(text))).toEqual([]);
    });

    it("has no em dash", async () => {
      const words = Object.values(await loadCheckWords(locale));
      expect(words.filter((text) => text.includes("—"))).toEqual([]);
    });
  },
);

it("shows the English of a check nobody has translated", async () => {
  const words = await loadCheckWords("de");
  expect(texts.size).toBeGreaterThan(1500);
  expect(checkText(words, "A check from tomorrow")).toBe(
    "A check from tomorrow",
  );
  expect(checkText(words, "toString")).toBe("toString");
  expect(await loadCheckWords("en")).toEqual({});
});
