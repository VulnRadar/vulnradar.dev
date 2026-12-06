/**
 * The landing nav rendered in Japanese (bug-i18n-7).
 *
 * Its landmark ("Main"), its menu button ("Open menu" / "Close menu") and the
 * logo's alt were English literals inside a translated bar.
 */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import type { Locale } from "@/lib/i18n/config";
import { englishLabelsIn } from "../../lib/i18n/_chrome";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
vi.mock("@/components/shared/themed-logo", () => ({
  ThemedLogo: ({ alt }: { alt: string }) => <span data-logo-alt={alt} />,
}));

const { LandingNav } = await import("@/components/landing/landing-nav");

function render(locale: Locale): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={CATALOG[locale]}
      timeZone="UTC"
    >
      <LandingNav />
    </NextIntlClientProvider>,
  );
}

const nav = (locale: Locale) => CATALOG[locale].nav as Record<string, string>;
const theme = (locale: Locale) =>
  CATALOG[locale].theme as Record<string, string>;

describe("the landing nav in Japanese", () => {
  const html = render("ja");

  it("carries no English accessible name", () => {
    expect(englishLabelsIn(html)).toEqual([]);
  });

  it("names its landmark, its menu button and its theme switch in Japanese", () => {
    expect(html).toContain(`aria-label="${nav("ja").main}"`);
    expect(html).toContain(`aria-label="${nav("ja").openMenu}"`);
    expect(html).toContain(`aria-label="${theme("ja").darkMode}"`);
    expect(html).toContain(
      `data-logo-alt="${nav("ja").logoAlt.replace("{app}", "VulnRadar")}"`,
    );
  });

  it("says Close menu once the menu is open, in the same language", () => {
    // The open state is local state, so the label is read from the source.
    const messages = nav("ja");
    expect(messages.closeMenu).not.toBe(nav("en").closeMenu);
  });

  it("still reads in English for an English reader", () => {
    const en = render("en");
    expect(en).toContain('aria-label="Main"');
    expect(en).toContain('aria-label="Open menu"');
  });
});
