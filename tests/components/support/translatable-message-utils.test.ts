import { describe, it, expect } from "vitest";
import {
  offersTranslateControl,
  originalTextLang,
} from "@/components/support/translatable-message-utils";

/**
 * A support message in someone else's language must be read out in it
 * (WCAG 3.1.2). The failure message is a catalog string now, rendered by the
 * component (tests/components/support/translated-surfaces.test.tsx).
 */
describe("originalTextLang", () => {
  it("tags the author's own words with the language they wrote in", () => {
    expect(originalTextLang("ja", false)).toBe("ja");
    expect(originalTextLang("de", false)).toBe("de");
  });

  it("leaves a translation to inherit the page's language", () => {
    // The translation is in the reader's language, which is the page's.
    expect(originalTextLang("ja", true)).toBeUndefined();
  });

  it("sets nothing when the language is not known yet", () => {
    expect(originalTextLang(null, false)).toBeUndefined();
    expect(originalTextLang(undefined, false)).toBeUndefined();
    expect(originalTextLang("", false)).toBeUndefined();
  });

  it("will not put a value the app does not speak into a lang attribute", () => {
    expect(originalTextLang("klingon", false)).toBeUndefined();
    expect(originalTextLang('en" onload="x', false)).toBeUndefined();
  });
});

describe("offersTranslateControl", () => {
  it("offers Translate on a foreign message when the server can do it", () => {
    expect(
      offersTranslateControl({
        bodyLocale: "es",
        translated: false,
        translationAvailable: true,
      }),
    ).toBe(true);
  });

  it("offers nothing when the server cannot, because every try would fail", () => {
    expect(
      offersTranslateControl({
        bodyLocale: "es",
        translated: false,
        translationAvailable: false,
      }),
    ).toBe(false);
  });

  it("keeps the show-original toggle for a translation already on hand", () => {
    expect(
      offersTranslateControl({
        bodyLocale: "es",
        translated: true,
        translationAvailable: false,
      }),
    ).toBe(true);
  });

  it("offers nothing for a message in the reader's own language", () => {
    expect(
      offersTranslateControl({
        bodyLocale: null,
        translated: false,
        translationAvailable: true,
      }),
    ).toBe(false);
  });
});
