// @vitest-environment jsdom
/**
 * /unsubscribe in German (wave 8f3). The page is opened from a link in a mail,
 * so it is the one translated surface a reader reaches with no session: its
 * preference rows, group headings and failure messages all come from the
 * catalog, and the API's English error never reaches the screen.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import "../../_helpers/dom";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import { LOCALES } from "@/lib/i18n/config";
import { PREF_GROUPS } from "@/components/auth/unsubscribe-prefs";
import { PREFERENCE_COPY } from "@/lib/notifications/columns";
import { flatten, loadLocale } from "../../lib/i18n/_messages";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams("token=t0k3n"),
}));
vi.mock("@/components/auth/auth-layout", () => ({
  AuthLayout: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

const { default: UnsubscribePage } = await import("@/app/unsubscribe/page");

const de = CATALOG.de.unsubscribe as unknown as Record<string, string>;

function inGerman() {
  return render(
    <NextIntlClientProvider locale="de" messages={CATALOG.de} timeZone="UTC">
      <UnsubscribePage />
    </NextIntlClientProvider>,
  );
}

const PREFS = { email_scan_complete: true, email_product_updates: false };

function stubServer(failBulk: boolean, referralsOn = true) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (!init?.method) {
        return new Response(
          JSON.stringify({
            email: "a***@example.com",
            prefs: PREFS,
            referralsOn,
          }),
        );
      }
      return failBulk
        ? new Response(JSON.stringify({ error: "Database unavailable" }), {
            status: 500,
          })
        : new Response(JSON.stringify({ prefs: PREFS }));
    }),
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("/unsubscribe in German", () => {
  it("translates the heading, the address line, the groups and every row", async () => {
    stubServer(false);
    inGerman();
    await waitFor(() =>
      expect(document.body.textContent).toContain("a***@example.com"),
    );
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      de.title,
    );
    const prefs = de.prefs as unknown as Record<
      string,
      { label: string; description: string }
    >;
    for (const group of PREF_GROUPS) {
      for (const row of group.rows) {
        expect(screen.getByText(prefs[row.key].label), row.key).toBeTruthy();
        expect(
          screen.getByText(
            prefs[row.key].description.replace("{app}", "VulnRadar"),
          ),
          row.key,
        ).toBeTruthy();
      }
    }
    for (const word of [
      de.groupScanning,
      de.groupIntegrations,
      de.groupAccount,
      de.groupProduct,
    ]) {
      expect(screen.getByText(word)).toBeTruthy();
    }
    expect(
      screen.getByRole("button", { name: de.unsubscribeAll }),
    ).toBeTruthy();
    expect(document.body.textContent).not.toContain("Scan finished");
  });

  it("leaves out the referral sign-ups row while the program is off", async () => {
    stubServer(false, false);
    inGerman();
    await waitFor(() =>
      expect(document.body.textContent).toContain("a***@example.com"),
    );
    const prefs = de.prefs as unknown as Record<string, { label: string }>;
    expect(screen.queryByText(prefs.email_referrals.label)).toBeNull();
    expect(screen.getByText(prefs.email_reminders.label)).toBeTruthy();
  });

  it("explains a failed unsubscribe in German, not with the API's sentence", async () => {
    stubServer(true);
    inGerman();
    const button = await screen.findByRole("button", {
      name: de.unsubscribeAll,
    });
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByText(de.allFailed)).toBeTruthy());
    expect(document.body.textContent).not.toContain("Database unavailable");
  });

  it("shows the invalid-link screen in German when the token is rejected", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 400 })),
    );
    inGerman();
    await waitFor(() => expect(screen.getByText(de.invalidTitle)).toBeTruthy());
    expect(screen.getByRole("link", { name: de.goToProfile })).toBeTruthy();
  });
});

describe("the preference table and the catalog", () => {
  it.each(LOCALES)(
    "%s has a label and a description for every row",
    (locale) => {
      const own = flatten(loadLocale(locale));
      const missing: string[] = [];
      for (const group of PREF_GROUPS) {
        for (const row of group.rows) {
          for (const field of ["label", "description"]) {
            const key = `unsubscribe.prefs.${row.key}.${field}`;
            if (!own.get(key)) missing.push(key);
          }
        }
      }
      expect(missing).toEqual([]);
    },
  );

  it.each(LOCALES)("%s names every group", (locale) => {
    const own = flatten(loadLocale(locale));
    const words = ["Scanning", "API & Integrations", "Account", "Product"];
    expect(PREF_GROUPS.map((group) => group.label)).toEqual(words);
    for (const key of [
      "groupScanning",
      "groupIntegrations",
      "groupAccount",
      "groupProduct",
    ]) {
      expect(own.get(`unsubscribe.${key}`), key).toBeTruthy();
    }
  });

  it("keeps the English rows word for word with PREFERENCE_COPY", () => {
    // The profile tab and the docs still read PREFERENCE_COPY; until one source
    // feeds both, this is what stops the two wordings parting ways.
    const en = CATALOG.en.unsubscribe.prefs as unknown as Record<
      string,
      { label: string; description: string }
    >;
    for (const group of PREF_GROUPS) {
      for (const { key } of group.rows) {
        expect(en[key].label, key).toBe(PREFERENCE_COPY[key].label);
        expect(en[key].description, key).toBe(
          PREFERENCE_COPY[key].description.replaceAll("VulnRadar", "{app}"),
        );
      }
    }
  });
});
