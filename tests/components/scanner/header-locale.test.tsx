/**
 * The app header rendered in Japanese (bug-i18n-7).
 *
 * Its two landmarks ("Main" for the top bar, "Mobile" for the phone tab bar),
 * the Admin link and the logo's alt were English literals beside translated
 * link labels. Both landmarks are always in the markup (the tab bar is hidden
 * by CSS from sm), so a plain render sees them.
 */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import type { Locale } from "@/lib/i18n/config";
import { englishLabelsIn, textOf } from "../../lib/i18n/_chrome";

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useRouter: () => ({ refresh: () => {} }),
}));
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ isStaff: true, me: { userId: 1 } }),
  clearAuthCache: () => {},
}));
vi.mock("@/components/shared/notification-center", () => ({
  NotificationBell: () => null,
}));
vi.mock("@/components/shared/themed-logo", () => ({
  ThemedLogo: ({ alt }: { alt: string }) => <span data-logo-alt={alt} />,
}));
const { Header } = await import("@/components/scanner/header");

function render(locale: Locale): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={CATALOG[locale]}
      timeZone="UTC"
    >
      <Header />
    </NextIntlClientProvider>,
  );
}

const nav = (locale: Locale) => CATALOG[locale].nav as Record<string, string>;

describe("the header in Japanese", () => {
  const html = render("ja");

  it("carries no English accessible name", () => {
    expect(englishLabelsIn(html)).toEqual([]);
  });

  it("names both navigation landmarks and the home link in Japanese", () => {
    expect(html).toContain(`<nav aria-label="${nav("ja").main}"`);
    expect(html).toContain(`<nav aria-label="${nav("ja").mobile}"`);
    expect(html).toContain(`aria-label="VulnRadar: ${nav("ja").goToScanner}"`);
    expect(html).toContain(`aria-label="${nav("ja").accountMenu}"`);
    expect(html).toContain(
      `data-logo-alt="${nav("ja").logoAlt.replace("{app}", "VulnRadar")}"`,
    );
  });

  it("names the tab bar items in Japanese", () => {
    const text = textOf(html);
    expect(text).toContain(nav("ja").more);
    expect(text).toContain(nav("ja").history);
    expect(text).toContain(nav("ja").teams);
  });

  it("translates the staff link", () => {
    expect(textOf(html)).toContain(nav("ja").admin);
  });

  it("still reads in English for an English reader", () => {
    const en = render("en");
    expect(en).toContain('<nav aria-label="Main"');
    expect(en).toContain('<nav aria-label="Mobile"');
  });
});
