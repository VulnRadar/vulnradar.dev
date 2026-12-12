import { describe, it, expect } from "vitest";
import { getServerTranslator } from "@/lib/i18n/server-translator";
import { LOCALES } from "@/lib/i18n/config";
import { loadLocale, type Tree } from "./_messages";

/**
 * A worker has no request, so nothing here sets one up: no next/headers, no
 * next-intl request config. If the translator needed either, these would
 * throw.
 */
const verify = (locale: string) =>
  (loadLocale(locale).email as Tree).verify as Tree;

describe("getServerTranslator", () => {
  it.each(LOCALES)("renders %s from its own catalog", async (locale) => {
    const t = await getServerTranslator(locale, "email");
    expect(t("verify.heading")).toBe(verify(locale).heading);
  });

  it("renders German with ICU plurals and values", async () => {
    const t = await getServerTranslator("de", "email");
    expect(t("verify.expiry", { hours: 1 })).toContain("die nächste Stunde");
    expect(t("verify.expiry", { hours: 24 })).toContain(
      "die nächsten 24 Stunden",
    );
  });

  it("is scoped to the namespace it was asked for", async () => {
    const t = await getServerTranslator("fr", "result");
    expect(t("severityHigh")).toBe(
      (loadLocale("fr").result as Tree).severityHigh,
    );
  });
});
