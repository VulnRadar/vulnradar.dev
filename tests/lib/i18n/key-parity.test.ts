/**
 * Which keys each language has, and which of them anything uses.
 *
 * Every language has exactly English's keys: a missing one is a sentence that
 * silently reads in English inside a Japanese page (lib/i18n/messages.ts falls
 * back on purpose, so nothing else notices), and an extra one is a typo or a
 * key English lost that nobody read. The translation files are split per
 * namespace, so a change adds its keys to all six languages in the same commit.
 *
 * The second half is a report and not a gate (the gate is
 * tests/repo/i18n-keys-used.test.ts, with a baseline for keys that are added
 * ahead of the component that reads them). English keys that no source file
 * refers to are listed, never deleted and never a failure: a key added a
 * commit before the component that reads it is normal work, and a failing test
 * for it would only teach people to add the reference first and the words
 * never. The list errs toward "used": it reads source text, not types, so a
 * file that opens a namespace and happens to contain the same word as a key
 * (a status of "clean") hides that key from it.
 */
import { describe, it, expect } from "vitest";
import { LOCALES, DEFAULT_LOCALE } from "@/lib/i18n/config";
import { flatten, loadLocale, namespacesOf } from "./_messages";
import { SOURCE_DIRS, loadIsReferenced } from "./_references";

const english = flatten(loadLocale(DEFAULT_LOCALE));
const translations = LOCALES.filter((locale) => locale !== DEFAULT_LOCALE);

describe("every language has exactly the English keys", () => {
  it.each(translations)(
    "%s has a file for each English namespace",
    (locale) => {
      expect(namespacesOf(locale)).toEqual(namespacesOf(DEFAULT_LOCALE));
    },
  );

  it.each(translations)("%s is missing no key", (locale) => {
    const own = flatten(loadLocale(locale));
    expect(
      [...english.keys()].filter((key) => !own.has(key)),
      `${locale} has no translation for these (add them to its namespace files)`,
    ).toEqual([]);
  });

  it.each(translations)("%s has no key English lacks", (locale) => {
    const own = flatten(loadLocale(locale));
    expect(
      [...own.keys()].filter((key) => !english.has(key)),
      `${locale} has these and English does not (a typo, or English dropped them)`,
    ).toEqual([]);
  });
});

describe("plurals follow the ICU convention", () => {
  const PLURAL = /\{\s*([A-Za-z0-9_]+)\s*,\s*(?:plural|selectordinal)\s*,/g;

  /** The arguments a message pluralises on. */
  function pluralArguments(value: string): string[] {
    return [...value.matchAll(PLURAL)].map((match) => match[1]).sort();
  }

  it("has an `other` branch wherever English pluralises", () => {
    const without = [...english]
      .filter(([, value]) => pluralArguments(value).length > 0)
      .filter(([, value]) => !/\bother\s*\{/.test(value))
      .map(([key]) => key);
    // `other` is the one branch ICU requires: without it the message throws
    // for any count the other branches do not name.
    expect(without).toEqual([]);
  });

  it.each(translations)("%s pluralises on the same argument", (locale) => {
    const own = flatten(loadLocale(locale));
    const wrong: string[] = [];
    for (const [key, value] of english) {
      const expected = pluralArguments(value);
      if (expected.length === 0) continue;
      const actual = pluralArguments(own.get(key) ?? "");
      if (actual.join() !== expected.join()) {
        wrong.push(
          `${key}: plural on {${actual.join(", ")}}, English on {${expected.join(", ")}}`,
        );
      }
      if (!/\bother\s*\{/.test(own.get(key) ?? "")) {
        wrong.push(`${key}: no \`other\` branch`);
      }
    }
    expect(wrong).toEqual([]);
  });
});

describe("English keys that nothing references", () => {
  const isReferenced = loadIsReferenced();

  it("finds the keys the app does use, and not one it does not", () => {
    // Guards the report below: a scanner that matched nothing (a moved folder,
    // a changed call shape) would list every key and look like a finding.
    expect(isReferenced("nav", "scanner")).toBe(true);
    expect(isReferenced("scan", "heading")).toBe(true);
    expect(isReferenced("footer", "tagline")).toBe(true);
    expect(isReferenced("dashboard", "announceComplete")).toBe(true);
    expect(isReferenced("result", "severityHigh")).toBe(true);
    expect(isReferenced("nav", "noSuchKeyAnywhere")).toBe(false);
    expect(isReferenced("noSuchNamespace", "scanner")).toBe(false);
  });

  it("lists them (informational: it never fails on one)", () => {
    const unreferenced = [...english.keys()].filter((key) => {
      const [namespace, ...rest] = key.split(".");
      return !isReferenced(namespace, rest.join("."));
    });

    if (unreferenced.length > 0) {
      const byNamespace = new Map<string, string[]>();
      for (const key of unreferenced) {
        const [namespace, ...rest] = key.split(".");
        byNamespace.set(namespace, [
          ...(byNamespace.get(namespace) ?? []),
          rest.join("."),
        ]);
      }
      const lines = [...byNamespace].map(
        ([namespace, keys]) => `  ${namespace}: ${keys.join(", ")}`,
      );
      console.info(
        `${unreferenced.length} of ${english.size} English keys are not referenced by any file in ${SOURCE_DIRS.join(", ")}:\n${lines.join("\n")}`,
      );
    }

    // The one thing worth failing on: a list that is every key means the
    // scanner matched nothing, which is a broken report and not a finding.
    expect(unreferenced.length).toBeLessThan(english.size);
  });
});
