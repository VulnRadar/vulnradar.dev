/**
 * The severity words (lib/i18n/severity.ts) and the label function built from
 * them, in every language, for a request, a hook and a mail with no request.
 */
import { describe, it, expect, vi } from "vitest";
import { LOCALES, type Locale } from "@/lib/i18n/config";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import {
  SEVERITY_LABEL_KEYS,
  severityCounter,
  severityLabeller,
  type SeverityTranslator,
} from "@/lib/i18n/severity";
import { SEVERITY_LABELS, SEVERITY_ORDER } from "@/lib/config/client-constants";

vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));

const severityWords = (locale: Locale) =>
  CATALOG[locale].severity as Record<string, string>;

describe("SEVERITY_LABEL_KEYS", () => {
  it("has one key for each severity the product knows, no more", () => {
    expect(Object.keys(SEVERITY_LABEL_KEYS).sort()).toEqual(
      [...SEVERITY_ORDER].sort(),
    );
  });

  it.each(LOCALES)(
    "names a real message in %s for every severity",
    (locale) => {
      for (const severity of SEVERITY_ORDER) {
        expect(
          severityWords(locale)[SEVERITY_LABEL_KEYS[severity]],
          `${locale}.severity.${SEVERITY_LABEL_KEYS[severity]}`,
        ).toEqual(expect.any(String));
      }
    },
  );

  it("agrees with the English label the untranslated surfaces print", () => {
    // SEVERITY_LABELS is what a surface that has not moved to t() shows; the
    // two must not call the same rung different things (it was once "Info" on
    // the scan pages and "Informational" on the public ones).
    for (const severity of SEVERITY_ORDER) {
      expect(severityWords("en")[SEVERITY_LABEL_KEYS[severity]]).toBe(
        SEVERITY_LABELS[severity],
      );
    }
  });

  it.each(LOCALES.filter((l) => l !== "en"))(
    "is translated in %s, not copied from English",
    (locale) => {
      const same = SEVERITY_ORDER.filter(
        (s) =>
          severityWords(locale)[SEVERITY_LABEL_KEYS[s]] ===
          severityWords("en")[SEVERITY_LABEL_KEYS[s]],
      );
      // "Info" is the same word in several languages; the other four are not
      // the same word in any of the five translations.
      expect(same.filter((s) => s !== "info")).toEqual([]);
    },
  );
});

describe("severityLabeller", () => {
  const t: SeverityTranslator = (key) => `<${key}>`;

  it("asks the translator for the key of the severity", () => {
    const label = severityLabeller(t);
    expect(label("critical")).toBe("<severityCritical>");
    expect(label("info")).toBe("<severityInfo>");
  });

  it("prints a value it has no word for as it is", () => {
    // A row written by an older engine; a dotted key on screen is worse.
    const label = severityLabeller(t);
    expect(label("informational" as never)).toBe("informational");
  });

  it("does not take a property every object has for a severity", () => {
    const label = severityLabeller(t);
    for (const value of ["constructor", "toString", "__proto__"]) {
      expect(label(value as never)).toBe(value);
    }
  });
});

describe("getSeverityLabeller (a mail away from a request)", () => {
  it.each(LOCALES)("speaks %s", async (locale) => {
    const { getSeverityLabeller } = await import("@/lib/i18n/translate");
    const label = await getSeverityLabeller(locale);
    for (const severity of SEVERITY_ORDER) {
      expect(label(severity)).toBe(
        severityWords(locale)[SEVERITY_LABEL_KEYS[severity]],
      );
    }
  });
});

describe("severityCounter", () => {
  const word = async (locale: Locale) => {
    const { createTranslator } = await import("next-intl");
    const t = createTranslator({
      locale,
      namespace: "severity",
      messages: { severity: CATALOG[locale].severity },
    } as never);
    return severityCounter(t as never);
  };

  it("agrees with the number in Spanish", async () => {
    const es = await word("es");
    expect([es("medium", 1), es("medium", 3)]).toEqual(["media", "medias"]);
    expect([es("low", 1), es("low", 2)]).toEqual(["baja", "bajas"]);
  });

  it.each(LOCALES)("has a word for every severity in %s", async (locale) => {
    const w = await word(locale);
    for (const severity of SEVERITY_ORDER)
      for (const count of [0, 1, 2])
        expect(w(severity, count)).toMatch(/\p{L}/u);
  });
});
