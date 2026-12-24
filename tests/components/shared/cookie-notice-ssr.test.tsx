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

const css = read("app/globals.css");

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

  it("shows a phone the title and the policy link, and the sentence from sm up", () => {
    expect(html).toContain(enCookie.title);
    expect(html).toMatch(
      /class="sm:hidden[^"]*"[^>]*><a [^>]*>Privacy Policy</,
    );
    expect(html).toMatch(
      /hidden[^"]*sm:block"[^>]*>Cookies keep you signed in/,
    );
  });
});

describe("a visitor who already dismissed it", () => {
  const layout = read("app/layout.tsx");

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
    // The launcher adds the notice's height to its own bottom on a phone, so
    // no notice-open rule is needed to stand it down.
    expect(css).not.toContain("data-cookie-notice");
    expect(read("components/ai-chat/chat-launcher.tsx")).toContain(
      "--vr-cookie-h",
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

describe("every locale has the same notice", () => {
  it.each(["en", "de", "es", "fr", "ja", "pt-BR"])("%s", (locale) => {
    const m = JSON.parse(read(`lib/i18n/messages/${locale}/cookie.json`));
    expect(Object.keys(m)).toEqual(Object.keys(enCookie));
    expect(m.body).toMatch(/<link>.+<\/link>/);
    expect(m.title + m.body).not.toMatch(/[\u2014\u2013\u00b7]/);
  });
});

describe("the right corner on a desktop", () => {
  it("is not pushed up by a card in the left one", () => {
    expect(css).toContain("--vr-cookie-right-h: var(--vr-cookie-h, 0px);");
    expect(css).toMatch(
      /@media \(min-width: 1024px\) \{\s*:root \{\s*--vr-cookie-right-h: 0px;/,
    );
    for (const file of [
      "components/ai-chat/chat-launcher.tsx",
      "components/ui/toast.tsx",
      "components/shared/site-notifications.tsx",
      "components/landing/landing-social-prompt.tsx",
      "components/admin/shared/toast.tsx",
    ])
      expect(read(file), file).toContain("--vr-cookie-right-h");
  });
});
