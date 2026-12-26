/**
 * The names and descriptions of the checks in five languages
 * (lib/i18n/check-text). A reworded check falls back to its English, so
 * without this nobody would notice that it went back.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_LOCALE, LOCALES } from "@/lib/i18n/config";
import { CATEGORY_SEO, getAllChecks } from "@/lib/seo/checks-content";
import { API_QUALITY_ITEMS } from "@/lib/scanner/api-quality/items";
import { checkText, loadCheckWords } from "@/lib/i18n/check-text/load";

const DIR = join(process.cwd(), "lib", "scanner", "checks-data");
// The checks written in code (lib/scanner/packs) are only in getAllChecks, and
// a few retired ones only in the files.
const texts = new Set(
  [
    ...readdirSync(DIR)
      .filter((file) => file.endsWith(".json"))
      .flatMap((file) =>
        Object.values(
          JSON.parse(readFileSync(join(DIR, file), "utf8")) as Record<
            string,
            { title?: string; description?: string }
          >,
        ),
      )
      .flat(),
    ...getAllChecks(),
  ]
    .flatMap(({ title, description }) => [title, description])
    .concat(
      Object.values(CATEGORY_SEO).flatMap((seo) => [seo.heading, seo.intro]),
    )
    .concat(
      API_QUALITY_ITEMS.flatMap((item) => [
        item.title,
        item.explanation,
        ...item.fixSteps,
      ]),
      // What a row answers when it is one fixed sentence.
      Array.from(
        readFileSync(
          join(process.cwd(), "lib", "scanner", "api-quality", "items.ts"),
          "utf8",
        ).matchAll(
          /\b(?:notChecked|notApplicable|pass|warn|fail)\(\s*"([^"]+)"/g,
        ),
        ([, text]) => text,
      ),
    )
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
  expect(texts.size).toBeGreaterThan(2000);
  expect(checkText(words, "A check from tomorrow")).toBe(
    "A check from tomorrow",
  );
  expect(checkText(words, "toString")).toBe("toString");
  expect(await loadCheckWords("en")).toEqual({});
});
