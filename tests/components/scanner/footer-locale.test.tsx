/**
 * The footer rendered in Japanese (bug-i18n-7).
 *
 * "Footer navigation", "GDPR / Data Request" and "Contact us" were English
 * literals in a footer whose neighbours were translated. No DOM in this suite:
 * renderToStaticMarkup through a real provider.
 */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import type { Locale } from "@/lib/i18n/config";
import { englishLabelsIn, textOf } from "../../lib/i18n/_chrome";

vi.mock("@/components/shared/themed-logo", () => ({
  ThemedLogo: ({ alt }: { alt: string }) => <span data-logo-alt={alt} />,
}));
vi.mock("@/components/shared/social-links", () => ({
  SocialLinks: () => null,
}));

const { Footer, AppFooter } = await import("@/components/scanner/footer");

function render(locale: Locale): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={CATALOG[locale]}
      timeZone="UTC"
    >
      <Footer />
    </NextIntlClientProvider>,
  );
}

const footer = (locale: Locale) =>
  CATALOG[locale].footer as Record<string, string>;

describe("the footer in Japanese", () => {
  const html = render("ja");

  it("carries no English accessible name", () => {
    expect(englishLabelsIn(html)).toEqual([]);
  });

  it("names its landmark, the contact link and the logo in Japanese", () => {
    expect(html).toContain(`aria-label="${footer("ja").navLabel}"`);
    expect(html).toContain(`aria-label="${footer("ja").contactUs}"`);
    expect(html).toContain(
      `data-logo-alt="${footer("ja").logoAlt.replace("{app}", "VulnRadar")}"`,
    );
  });

  it("translates the data request link", () => {
    expect(textOf(html)).toContain(footer("ja").gdpr);
    expect(textOf(html)).not.toContain("GDPR / Data Request");
  });

  it("still reads in English for an English reader", () => {
    const en = render("en");
    expect(en).toContain('aria-label="Footer navigation"');
    expect(textOf(en)).toContain("GDPR / Data Request");
  });
});

describe("the app footer in Japanese", () => {
  const html = renderToStaticMarkup(
    <NextIntlClientProvider locale="ja" messages={CATALOG.ja} timeZone="UTC">
      <AppFooter />
    </NextIntlClientProvider>,
  );

  it("names its landmark in Japanese and carries the launcher marker", () => {
    expect(html).toContain(`aria-label="${footer("ja").appNavLabel}"`);
    expect(html).toContain("data-page-footer");
    expect(englishLabelsIn(html)).toEqual([]);
  });

  it("keeps the credit line", () => {
    expect(textOf(html)).toContain("RejectModders");
    expect(textOf(html)).toContain(footer("ja").terms);
  });
});
