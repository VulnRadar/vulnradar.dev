/**
 * /security says one acknowledgement time, the same constant the contact form
 * and the confirmation email read, and its in-sentence links are underlined
 * InlineLinks with a 24px target.
 *
 * The page promised 48 hours as a literal while the contact form said 24 and
 * the email said "24 to 48": three commitments for one event. Its links were
 * bare text-primary at about 19px.
 */
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";

const server = vi.hoisted(() => ({
  locale: "en",
  email: "security@example.com",
}));

// The page reads its words through getTranslations, which needs a request.
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const { getMessages } = await import("@/lib/i18n/messages");
  return {
    getTranslations: async (namespace: string) =>
      createTranslator({
        locale: server.locale,
        messages: await getMessages(server.locale as "en"),
        namespace: namespace as "result",
      }),
  };
});

// The page reads the CSP nonce for its breadcrumb JSON-LD.
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-nonce": "test-nonce" }),
}));

vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: async () => server.email,
  getStoredSetting: async () => "https://scanner.example.org",
}));

// The shell mounts the nav and footer, which need the locale provider.
vi.mock("@/components/shared/public-page-shell", () => ({
  PublicPageShell: ({ children }: { children: React.ReactNode }) => children,
}));

import SecurityPage from "@/app/security/page";
import { SECURITY_ACK_HOURS } from "@/lib/security/response-times";
import { loadLocale } from "../../lib/i18n/_messages";

vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);

const ROOT = path.resolve(__dirname, "..", "..", "..");
const source = readFileSync(path.join(ROOT, "app/security/page.tsx"), "utf8");

describe("/security", () => {
  it("states the acknowledgement window from the shared constant", async () => {
    const html = renderToStaticMarkup(await SecurityPage());
    expect(html).toContain(`Within ${SECURITY_ACK_HOURS} hours`);
    expect(source).toContain("SECURITY_ACK_HOURS");
    expect(source).not.toMatch(/Within 48 hours/);
  });

  it("separates its kicker with a colon", async () => {
    const html = renderToStaticMarkup(await SecurityPage());
    expect(html).toContain("Security: responsible disclosure");
    expect(html).not.toMatch(/[\u00b7\u2014\u2013]/);
  });

  it("gives every in-sentence link an underline and a 24px target", async () => {
    const html = renderToStaticMarkup(await SecurityPage());
    // The standalone `text-primary` token, not hover:text-primary on the
    // section anchors, which are icon buttons with their own target.
    const links = [
      ...html.matchAll(
        /<a\b[^>]*class="([^"]*(?:^|\s)text-primary(?:\s[^"]*)?)"/g,
      ),
    ];
    expect(links.length).toBeGreaterThanOrEqual(5);
    for (const [, cls] of links) {
      expect(cls).toContain("underline");
      expect(cls).toContain("py-1.5");
    }
  });

  it("has no bare rounded and no bare text-primary link left", () => {
    expect(source).not.toMatch(/(?:^|[\s"'`])rounded(?=[\s"'`])/m);
    expect(source).not.toContain('className="text-primary hover:underline"');
  });
});

describe("/security with no address of its own", () => {
  it.each(["en", "de", "es", "fr", "ja", "pt-BR"])(
    "sends reports to the contact form in %s, and mentions no email",
    async (locale) => {
      server.locale = locale;
      server.email = "security@vulnradar.dev";
      try {
        const html = renderToStaticMarkup(await SecurityPage());
        expect(html).not.toContain("@vulnradar.dev");
        expect(html).not.toMatch(/\be-?mail|\bcorreo\b|メール/i);
        expect(html).not.toContain("noEmail");
        expect(html.split('href="/contact"').length).toBeGreaterThan(3);
      } finally {
        server.locale = "en";
        server.email = "security@example.com";
      }
    },
  );
});

describe("/security in German", () => {
  const de = loadLocale("de").marketing as unknown as {
    security: {
      kicker: string;
      title: string;
      toc: Record<string, string>;
      expect: { ackTime: string };
    };
  };
  const en = loadLocale("en").marketing as unknown as typeof de;

  async function render(): Promise<string> {
    server.locale = "de";
    try {
      return renderToStaticMarkup(await SecurityPage());
    } finally {
      server.locale = "en";
    }
  }

  it("reads the headline, the kicker and the section names from the catalog", async () => {
    const html = await render();
    expect(html).toContain(de.security.title);
    expect(html).toContain(de.security.kicker);
    for (const label of Object.values(de.security.toc)) {
      expect(html, label).toContain(label.replace(/&/g, "&amp;"));
    }
    expect(html).not.toContain(en.security.title);
    expect(html).not.toContain("What happens next");
  });

  it("pluralises the acknowledgement window for German", async () => {
    const html = await render();
    expect(html).toContain(`Innerhalb von ${SECURITY_ACK_HOURS} Stunden`);
    expect(html).not.toContain("Within");
  });
});
