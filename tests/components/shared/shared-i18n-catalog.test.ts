/**
 * The three namespaces this cluster owns (common, errors, tour), held to the
 * rules the words must follow in every language.
 *
 * key-parity.test.ts already proves each language has the same keys. These add
 * what it cannot know about these files: that every step of every tour has
 * words, that no language wrote a dash or a middle dot (CLAUDE.md "Copy
 * voice"), and that a translation uses the same placeholders as English, since
 * a dropped {wait} is a sentence with a hole in it.
 */
import { describe, expect, it } from "vitest";
import { LOCALES } from "@/lib/i18n/config";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import { TOURS } from "@/lib/tour/steps";
import { flatten, type Tree } from "../../lib/i18n/_messages";

const NAMESPACES = ["common", "errors", "tour"] as const;

function own(locale: (typeof LOCALES)[number], namespace: string) {
  return flatten(
    (CATALOG[locale] as unknown as Record<string, Tree>)[namespace] as Tree,
  );
}

/** The argument names a message takes, tags included. */
function placeholders(message: string): string[] {
  // The words inside a plural branch ({minute}) are text, not arguments.
  message = message.replace(
    /(?:=\d+|zero|one|two|few|many|other)\s*\{[^{}]*\}/g,
    "",
  );
  return [
    ...new Set(
      [...message.matchAll(/\{\s*([A-Za-z0-9_]+)|<([a-z]+)>/g)].map(
        (m) => m[1] ?? `<${m[2]}>`,
      ),
    ),
  ].sort();
}

describe.each(NAMESPACES)("%s", (namespace) => {
  const english = own("en", namespace);

  it.each(LOCALES)("%s writes no dash or middle dot", (locale) => {
    const bad = [...own(locale, namespace)]
      .filter(([, value]) => /[—–·]/.test(value))
      .map(([key]) => key);
    expect(bad).toEqual([]);
  });

  it.each(LOCALES)("%s has no empty string", (locale) => {
    const empty = [...own(locale, namespace)]
      .filter(([, value]) => value.trim() === "")
      .map(([key]) => key);
    expect(empty).toEqual([]);
  });

  it.each(LOCALES.filter((locale) => locale !== "en"))(
    "%s keeps English's placeholders in every message",
    (locale) => {
      const translated = own(locale, namespace);
      const wrong = [...english]
        .filter(
          ([key, value]) =>
            placeholders(value).join() !==
            placeholders(translated.get(key) ?? "").join(),
        )
        .map(([key]) => key);
      expect(wrong).toEqual([]);
    },
  );
});

describe("the page tours", () => {
  it.each(LOCALES)("%s has a name and words for every step", (locale) => {
    const tree = CATALOG[locale].tour as unknown as {
      title: Record<string, string>;
      step: Record<string, Record<string, { title: string; body: string }>>;
    };
    const missing: string[] = [];
    for (const tour of TOURS) {
      if (!tree.title[tour.id]) missing.push(`title.${tour.id}`);
      for (const step of tour.steps) {
        const words = tree.step[tour.id]?.[step.anchor];
        if (!words?.title) missing.push(`${tour.id}.${step.anchor}.title`);
        if (!words?.body) missing.push(`${tour.id}.${step.anchor}.body`);
      }
    }
    expect(missing).toEqual([]);
  });

  it.each(LOCALES)(
    "%s has no words for a step that does not exist",
    (locale) => {
      const tree = CATALOG[locale].tour as unknown as {
        step: Record<string, Record<string, unknown>>;
      };
      const known = new Set(
        TOURS.flatMap((tour) =>
          tour.steps.map((s) => `${tour.id}.${s.anchor}`),
        ),
      );
      const extra = Object.entries(tree.step).flatMap(([tour, steps]) =>
        Object.keys(steps)
          .map((anchor) => `${tour}.${anchor}`)
          .filter((id) => !known.has(id)),
      );
      expect(extra).toEqual([]);
    },
  );
});
