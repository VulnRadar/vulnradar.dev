/**
 * The cookie notice used to mount after hydration, which made it the LCP
 * element on content-light pages. It is in the server HTML now, and a visitor
 * who already dismissed it is covered by a head-script attribute and a CSS
 * rule before first paint, so it does not flash.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToString } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { CookieNotice } from "@/components/shared/cookie-notice";
import {
  COOKIE_NOTICE_DISMISSED_ATTR,
  COOKIE_NOTICE_STORAGE_KEY,
} from "@/components/shared/cookie-notice-storage";
import enCookie from "@/lib/i18n/messages/en/cookie.json";

const ROOT = path.resolve(__dirname, "../../..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");

describe("the cookie notice in the server HTML", () => {
  const html = renderToString(
    <NextIntlClientProvider
      locale="en"
      timeZone="UTC"
      messages={{ cookie: enCookie }}
    >
      <CookieNotice />
    </NextIntlClientProvider>,
  );

  it("is rendered on the server, not after mount", () => {
    expect(html).toContain('role="region"');
    expect(html).toContain('aria-label="Cookie notice"');
    expect(html).toContain("vr-cookie-notice");
  });

  it("carries a short sentence for a phone and the full one from sm up", () => {
    expect(html).toContain(enCookie.bodyShort.split("<link>")[0]);
    expect(html).toContain("We use only essential cookies");
    expect(html).toMatch(/class="sm:hidden"[^>]*>Essential cookies only/);
    expect(enCookie.bodyShort.length).toBeLessThan(enCookie.body.length / 2);
  });
});

describe("a visitor who already dismissed it", () => {
  const layout = read("app/layout.tsx");
  const css = read("app/globals.css");

  it("gets the attribute stamped by the head script before first paint", () => {
    expect(layout).toContain("COOKIE_NOTICE_STORAGE_KEY");
    expect(layout).toContain("COOKIE_NOTICE_DISMISSED_ATTR");
    expect(layout).toMatch(
      /localStorage\.getItem\(\$\{JSON\.stringify\(COOKIE/,
    );
    expect(COOKIE_NOTICE_STORAGE_KEY).toBe("vr-cookie-notice-dismissed");
  });

  it("is hidden by a rule keyed on that attribute", () => {
    expect(css).toContain(
      `:root[${COOKIE_NOTICE_DISMISSED_ATTR}] .vr-cookie-notice {\n  display: none;`,
    );
  });

  it("needs no rule to keep the launcher off the notice on a phone", () => {
    // The launcher is hidden below sm by its own class, so the old
    // notice-open rule that stood it down there had nothing left to hide.
    expect(css).not.toContain("data-cookie-notice");
    expect(read("components/ai-chat/chat-launcher.tsx")).toContain(
      "hidden sm:flex",
    );
  });

  it("stays hidden without JavaScript, where it could not be dismissed", () => {
    expect(layout).toContain(
      '__html: `document.documentElement.setAttribute("data-vr-js","1");try{',
    );
    expect(css).toContain(
      ":root:not([data-vr-js]) .vr-cookie-notice {\n  display: none;",
    );
  });

  it("is removed after hydration once localStorage says so", () => {
    const src = read("components/shared/cookie-notice.tsx");
    expect(src).toContain("useState(true)");
    expect(src).toContain("if (dismissed) setVisible(false)");
  });
});

describe("every locale has the short phone sentence", () => {
  it.each(["en", "de", "es", "fr", "ja", "pt-BR"])("%s", (locale) => {
    const m = JSON.parse(read(`lib/i18n/messages/${locale}/cookie.json`));
    expect(m.bodyShort).toContain("<link>");
    expect(m.bodyShort).not.toMatch(/[—–·]/);
  });
});
