import { describe, it, expect, vi } from "vitest";
import { getTranslator } from "@/lib/i18n/translate";
import { LOCALES } from "@/lib/i18n/config";
import { loadLocale, type Tree } from "./_messages";

vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));

/**
 * A worker has no request, so nothing here sets one up: no next/headers, no
 * next-intl request config. If the translator needed either, these would
 * throw.
 */
const verify = (locale: string) =>
  (loadLocale(locale).email as Tree).verify as Tree;

describe("getTranslator", () => {
  it.each(LOCALES)("renders %s from its own catalog", async (locale) => {
    const t = await getTranslator(locale);
    expect(t("email.verify.heading")).toBe(verify(locale).heading);
  });

  it("renders German with ICU plurals and values", async () => {
    const t = await getTranslator("de");
    expect(t("email.verify.expiry", { hours: 1 })).toContain(
      "die nächste Stunde",
    );
    expect(t("email.verify.expiry", { hours: 24 })).toContain(
      "die nächsten 24 Stunden",
    );
  });

  it("reads any namespace by its full key", async () => {
    const t = await getTranslator("fr");
    expect(t("severity.severityHigh")).toBe(
      (loadLocale("fr").severity as Tree).severityHigh,
    );
  });
});
