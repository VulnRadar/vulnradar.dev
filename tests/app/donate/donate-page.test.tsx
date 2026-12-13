// @vitest-environment jsdom
/**
 * /donate reads its words from the marketing catalog, and still sends the
 * visitor to Stripe by the button when the automatic redirect is blocked.
 */
import { describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "@/lib/i18n/messages";
import { loadLocale } from "../../lib/i18n/_messages";
import "../../_helpers/dom";

vi.mock("@/components/shared/public-page-shell", () => ({
  PublicPageShell: ({ children }: { children: React.ReactNode }) => children,
}));

import DonatePage from "@/app/donate/page";

type Donate = { title: string; continue: string; redirecting: string };
const donate = (locale: string) =>
  (loadLocale(locale).marketing as unknown as { donate: Donate }).donate;

async function show(locale: "en" | "de") {
  cleanup();
  render(
    <NextIntlClientProvider
      locale={locale}
      messages={await getMessages(locale)}
      timeZone="UTC"
    >
      <DonatePage />
    </NextIntlClientProvider>,
  );
}

describe("/donate", () => {
  it("is in German for a German reader, with the Stripe button", async () => {
    await show("de");
    const de = donate("de");
    expect(
      screen.getByRole("heading", {
        name: de.title.replace("{app}", "VulnRadar"),
      }),
    ).toBeTruthy();
    const link = screen.getByRole("link", { name: de.continue });
    expect(link.getAttribute("href")).toContain("buy.stripe.com");
    expect(screen.getByText(de.redirecting)).toBeTruthy();
    expect(screen.queryByText("Continue to Stripe")).toBeNull();
  });

  it("is in English otherwise", async () => {
    await show("en");
    expect(
      screen.getByRole("link", { name: donate("en").continue }),
    ).toBeTruthy();
  });
});
