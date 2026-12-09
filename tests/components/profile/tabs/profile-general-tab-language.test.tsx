/**
 * The Language section of the profile (bug-i18n-3).
 *
 * It is the surface that sets the language, and it was hardcoded English: the
 * heading, both paragraphs and, worse, the error a failed save printed, so a
 * reader who had just switched to Japanese and had the save fail was told so
 * in English. Rendered in German here through a real provider, so the strings
 * are the ones the catalog ships, not stand-ins.
 *
 * No DOM in this suite (vitest runs `node`): renderToStaticMarkup, with the
 * save hook stood in so a failed save can be shown without a network.
 */
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import type { Locale } from "@/lib/i18n/config";
import type { ProfileUser } from "@/components/profile/types";

const save = vi.hoisted(() => ({
  error: null as "saveFailed" | null,
}));

vi.mock("@/components/shared/use-set-language", () => ({
  useSetLanguage: () => ({
    setLanguage: async () => {},
    busy: false,
    error: save.error,
  }),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {} }),
}));

vi.mock("@/components/providers/auth-provider", () => ({
  refreshAuthCache: () => {},
  clearAuthCache: () => {},
  useAuth: () => ({ me: null, isStaff: false }),
}));

vi.mock("@/components/ui/dialog", () => {
  const Pass = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    Dialog: Pass,
    DialogBody: Pass,
    DialogClose: Pass,
    DialogContent: Pass,
    DialogDescription: Pass,
    DialogFooter: Pass,
    DialogHeader: Pass,
    DialogTitle: Pass,
  };
});

const { ProfileGeneralTab } =
  await import("@/components/profile/tabs/profile-general-tab");

function render(locale: Locale): string {
  const user = {
    userId: 7,
    name: "Ada Lovelace",
    email: "ada@example.com",
    hasPassword: true,
  } as ProfileUser;
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={CATALOG[locale]}
      timeZone="UTC"
    >
      <ProfileGeneralTab
        user={user}
        loading={false}
        error={null}
        success={null}
        setError={() => {}}
        setSuccess={() => {}}
        onTabChange={() => {}}
        pendingChanges={{}}
        setPendingChanges={() => {}}
      />
    </NextIntlClientProvider>,
  );
}

const language = (locale: Locale) =>
  CATALOG[locale].language as Record<string, string>;

describe("the Language section", () => {
  it("is headed in the reader's language, not English", () => {
    const html = render("de");
    expect(html).toMatch(new RegExp(`<h2[^>]*>${language("de").label}</h2>`));
    expect(html).toContain(language("de").description);
    expect(html).toContain(language("de").appliesEverywhere);
    expect(html).not.toContain(language("en").appliesEverywhere);
  });

  it("names the Language hint in German", () => {
    const html = render("de");
    const common = CATALOG.de.common as Record<string, string>;
    const name = common.aboutLabel.replace("{topic}", language("de").hintTopic);
    expect(name).toBe("Über die Kontosprache");
    expect(html).toContain(`aria-label="${name}"`);
    expect(html).not.toContain('aria-label="About the account language"');
  });

  it("names the Language hint in English for an English reader", () => {
    expect(render("en")).toContain('aria-label="About the account language"');
  });

  it("keeps the English heading for an English reader", () => {
    expect(render("en")).toMatch(/<h2[^>]*>Language<\/h2>/);
  });

  it("links the message files and the contact page from the help paragraph", () => {
    const html = render("ja");
    expect(html).toMatch(
      /<a[^>]*href="https:\/\/github\.com\/[^"]+\/tree\/main\/lib\/i18n\/messages"[^>]*>lib\/i18n\/messages<\/a>/,
    );
    expect(html).toMatch(/<code[^>]*>en<\/code>/);
    expect(html).toMatch(/<a[^>]*href="\/contact"[^>]*>お知らせ<\/a>/);
  });

  it("shows a failed save in German, not in the API's English", () => {
    save.error = "saveFailed";
    try {
      const html = render("de");
      expect(language("de").saveFailed).not.toBe(language("en").saveFailed);
      expect(html).toContain(language("de").saveFailed);
      expect(html).not.toContain(language("en").saveFailed);
    } finally {
      save.error = null;
    }
  });

  it("shows no error when the save did not fail", () => {
    const html = render("de");
    expect(html).not.toContain(language("de").saveFailed);
  });
});
