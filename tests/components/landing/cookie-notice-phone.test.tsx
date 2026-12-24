/**
 * The cookie notice's layout and copy. It was a full-width bar with two
 * controls that did the same thing, it covered the phone tab bar, and it said
 * "only essential cookies" while the privacy page lists preference cookies and
 * a referral cookie. It is a small card now: bottom left on desktop, one
 * compact row above the tab bar on a phone, with one acknowledgement.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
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

describe("the layout", () => {
  const src = readFileSync(
    path.resolve(__dirname, "../../../components/shared/cookie-notice.tsx"),
    "utf8",
  );

  it("is a card in the left corner from sm, not a bar across the page", () => {
    expect(html).toContain("sm:right-auto");
    expect(html).toContain("sm:w-[340px]");
    expect(html).not.toContain("border-t ");
  });

  it("lets clicks through everywhere but on the card itself", () => {
    expect(html).toMatch(/vr-cookie-notice pointer-events-none/);
    expect(html).toContain("pointer-events-auto");
  });

  it("sits above the phone tab bar instead of covering it", () => {
    expect(src).toContain("max-sm:bottom-[calc(var(--vr-tab-bar-h,0px)");
  });

  it("is one row on a phone, in 13px, with a 44px button", () => {
    expect(html).toMatch(
      /pointer-events-auto flex items-center gap-3 rounded-lg/,
    );
    expect(html).toMatch(/text-\[13px\] leading-snug/);
    expect(html).toMatch(/<button[^>]*\bh-11\b/);
  });

  it("has exactly one control", () => {
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain(">Got it<");
  });
});

describe("the copy", () => {
  it("claims no advertising or tracking cookies and links the privacy policy", () => {
    expect(html).toContain("No advertising or tracking cookies");
    expect(html).toContain('href="/legal/privacy"');
  });

  it("does not say essential only, which the privacy page contradicts", () => {
    expect(JSON.stringify(enCookie)).not.toMatch(/essential/i);
  });
});
