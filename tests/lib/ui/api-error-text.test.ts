/**
 * An API failure, said in the reader's language (lib/ui/api-error-text.ts).
 *
 * Run against the real catalogs through next-intl's own translator, so a
 * missing key or a broken message fails here and not on a Japanese page.
 */
import { describe, expect, it } from "vitest";
import { createTranslator } from "next-intl";
import { apiErrorText, type ErrorsTranslator } from "@/lib/ui/api-error-text";
import { ApiError } from "@/lib/api/client";
import { ERROR_CODE_NAMES } from "@/lib/api/error-codes";
import { LOCALES, type Locale } from "@/lib/i18n/config";
import { CATALOG } from "@/lib/i18n/messages/catalog";

function translator(locale: Locale): ErrorsTranslator {
  return createTranslator({
    locale,
    messages: CATALOG[locale],
    namespace: "errors",
  }) as unknown as ErrorsTranslator;
}

const en = translator("en");
const api = (locale: Locale) =>
  (CATALOG[locale].errors as { api: Record<string, string> }).api;

describe("every error code has a sentence in every language", () => {
  it.each(LOCALES)("%s", (locale) => {
    expect(Object.keys(api(locale)).sort()).toEqual(
      [...ERROR_CODE_NAMES].sort(),
    );
  });

  it("reads the code in the reader's language, not English", () => {
    for (const code of ERROR_CODE_NAMES) {
      const text = apiErrorText(translator("de"), { code, error: "x" });
      expect(text, code).toBe(api("de")[code]);
      expect(text, code).not.toBe(api("en")[code]);
    }
  });
});

describe("apiErrorText", () => {
  it("says nothing for no error", () => {
    expect(apiErrorText(en, null)).toBeNull();
    expect(apiErrorText(en, undefined)).toBeNull();
    expect(apiErrorText(en, "")).toBeNull();
  });

  it("maps the code of an ApiError to its sentence", () => {
    const error = new ApiError("Daily scan limit reached (5/5)", 429, {
      code: "DAILY_LIMIT",
    });
    expect(apiErrorText(en, error)).toBe(api("en").DAILY_LIMIT);
    expect(apiErrorText(translator("ja"), error)).toBe(api("ja").DAILY_LIMIT);
  });

  it("reads the envelope as the server sent it", () => {
    expect(
      apiErrorText(translator("fr"), {
        error: "No such scan",
        code: "SCAN_NOT_FOUND",
        requestId: "r1",
      }),
    ).toBe(api("fr").SCAN_NOT_FOUND);
  });

  it("keeps the server's message for a code with no sentence", () => {
    expect(
      apiErrorText(en, {
        error: "Webhook URL must be https",
        code: "WEBHOOK_X",
      }),
    ).toBe("Webhook URL must be https");
    // A real message with no code is the server being specific: kept.
    expect(
      apiErrorText(en, new ApiError("Webhook URL must be https", 400)),
    ).toBe("Webhook URL must be https");
  });

  it("keeps a message that came with no code at all and no status", () => {
    expect(apiErrorText(en, new Error("Something specific"))).toBe(
      "Something specific",
    );
  });

  it("falls back to the sentence for the status when the body had no message", () => {
    expect(apiErrorText(en, new ApiError("API error: 503", 503))).toBe(
      api("en").SERVICE_UNAVAILABLE,
    );
    expect(apiErrorText(en, new ApiError("API error: 502", 502))).toBe(
      api("en").INTERNAL_ERROR,
    );
    expect(apiErrorText(en, new ApiError("API error: 404", 404))).toBe(
      api("en").NOT_FOUND,
    );
  });

  it("says the session ended when apiClient says where to sign in", () => {
    const error = new ApiError("Your session expired. Sign in again.", 401, {
      signInHref: "/login?redirect=%2Fhistory",
    });
    expect(apiErrorText(translator("de"), error)).toBe(
      (CATALOG.de.errors as unknown as Record<string, string>).sessionExpired,
    );
  });

  it("uses the caller's fallback when there is nothing to say", () => {
    expect(apiErrorText(en, {}, "Could not load scans.")).toBe(
      "Could not load scans.",
    );
    expect(apiErrorText(en, {})).toBe(
      (CATALOG.en.errors as unknown as Record<string, string>).generic,
    );
  });

  it("passes a string through, which is already text", () => {
    expect(apiErrorText(en, "Already a sentence.")).toBe("Already a sentence.");
  });
});
