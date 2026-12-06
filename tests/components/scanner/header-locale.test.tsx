/**
 * The app header rendered in Japanese (bug-i18n-7).
 *
 * Its two landmarks ("Main", "Mobile"), the Admin link and the logo's alt were
 * English literals beside translated link labels. Rendered with the mobile
 * sheet open (a pass-through stands in for Radix) so both landmarks exist.
 */
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import type { Locale } from "@/lib/i18n/config";
import { englishLabelsIn, textOf } from "../../lib/i18n/_chrome";

vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard" }));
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
vi.mock("@/components/ui/sheet", () => {
  const Pass = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    Sheet: Pass,
    SheetBody: Pass,
    SheetContent: Pass,
    SheetFooter: Pass,
    SheetHeader: Pass,
    SheetTitle: Pass,
  };
});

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
    expect(html).toContain(`aria-label="${nav("ja").goToScanner}"`);
    expect(html).toContain(`aria-label="${nav("ja").openMenu}"`);
    expect(html).toContain(
      `data-logo-alt="${nav("ja").logoAlt.replace("{app}", "VulnRadar")}"`,
    );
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
