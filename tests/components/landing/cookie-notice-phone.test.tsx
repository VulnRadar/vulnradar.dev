/**
 * The cookie notice on a phone (UI audit #14). At 375px it was a three-line
 * sentence over a row of buttons, 125px or more of every page. It is one row
 * now: a short sentence beside the buttons, about 60px. The meaning is the
 * same: essential cookies only, nothing for ads or tracking, a link to the
 * privacy policy, and one acknowledgement.
 */
import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { CookieNotice } from "@/components/shared/cookie-notice";
import enCookie from "@/lib/i18n/messages/en/cookie.json";

const html = renderToString(
  <NextIntlClientProvider
    locale="en"
    timeZone="UTC"
    messages={{ cookie: enCookie }}
  >
    <CookieNotice />
  </NextIntlClientProvider>,
);

describe("the phone layout", () => {
  it("keeps the sentence and the buttons on one row, with no stacking at the base size", () => {
    const inner = /<div class="(mx-auto flex[^"]*)"/.exec(html)![1];
    expect(inner).toContain("items-center");
    expect(inner).not.toContain("flex-col");
    // Tight vertical padding on a phone, the roomier one from sm.
    expect(inner).toContain("py-2");
    expect(inner).toContain("sm:py-3");
  });

  it("sets the phone sentence in 13px with a snug line height", () => {
    expect(html).toMatch(/<p class="[^"]*text-\[13px\][^"]*leading-snug/);
  });

  it("keeps both controls at 44px on a phone", () => {
    expect(html.match(/\bh-11\b/g)?.length).toBeGreaterThanOrEqual(2);
    expect(html).toContain("w-11");
  });
});

describe("the meaning is unchanged", () => {
  it("says essential cookies only, with no ads or tracking, and links the privacy policy", () => {
    expect(enCookie.body).toMatch(/only essential cookies/);
    expect(enCookie.body).toMatch(/no advertising or third-party tracking/);
    expect(enCookie.bodyShort).toMatch(/Essential cookies only/);
    expect(enCookie.bodyShort).toMatch(/no ads or tracking/);
    expect(html).toContain('href="/legal/privacy"');
  });

  it("still has one acknowledgement and one dismiss, both just closing the notice", () => {
    expect(html).toContain(">Got it<");
    expect(html).toContain('aria-label="Dismiss cookie notice"');
  });

  it("renders the short sentence for a phone and the full one from sm up", () => {
    expect(html).toMatch(/class="sm:hidden"[^>]*>Essential cookies only/);
    expect(html).toMatch(
      /class="hidden sm:inline"[^>]*>We use only essential cookies/,
    );
  });
});
