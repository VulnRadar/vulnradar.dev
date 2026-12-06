/**
 * The theme switch's name in the reader's language (bug-i18n-7).
 *
 * It was `aria-label="Dark mode"` in every language, so a screen reader read a
 * Japanese header's switch in English.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import { LOCALES, type Locale } from "@/lib/i18n/config";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { englishLabelsIn } from "../../lib/i18n/_chrome";

function render(locale: Locale): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={CATALOG[locale]}
      timeZone="UTC"
    >
      <ThemeToggle />
    </NextIntlClientProvider>,
  );
}

describe("the theme switch", () => {
  it("is named in Japanese, with no English name left", () => {
    const html = render("ja");
    expect(englishLabelsIn(html)).toEqual([]);
    expect(html).toContain('aria-label="ダークモード"');
    expect(html).toContain('role="switch"');
  });

  it.each(LOCALES)("has a name of its own in %s", (locale) => {
    const html = render(locale);
    const name = (CATALOG[locale].theme as Record<string, string>).darkMode;
    expect(html).toContain(`aria-label="${name}"`);
  });

  it("keeps the English name for an English reader", () => {
    expect(render("en")).toContain('aria-label="Dark mode"');
  });
});
