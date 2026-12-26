/**
 * The pages, footers, receipts and structured data that name the operator,
 * rendered as a server with the settings set and as one with none of them. The
 * wording itself is pinned in tests/lib/config/operator.test.ts; this is that
 * it reaches the page, and that nothing is left dangling without it.
 */
import type { ComponentType, ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { LOCALES, type Locale } from "@/lib/i18n/config";
import { getMessages } from "@/lib/i18n/messages";

// /about is a server page: it asks next-intl/server for its words.
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const { getMessages } = await import("@/lib/i18n/messages");
  return {
    getTranslations: async (namespace: string) =>
      createTranslator({
        locale: "en",
        messages: await getMessages("en"),
        namespace: namespace as "about",
      }),
  };
});
vi.mock("@/lib/config/runtime-config", async () => {
  const { SETTINGS_REGISTRY } = await import("@/lib/config/registry");
  const read = (key: keyof typeof SETTINGS_REGISTRY) =>
    SETTINGS_REGISTRY[key].default;
  return {
    getStoredSetting: async () => null,
    getSetting: async (key: keyof typeof SETTINGS_REGISTRY) => read(key),
    getSettings: async (keys: (keyof typeof SETTINGS_REGISTRY)[]) =>
      Object.fromEntries(keys.map((key) => [key, read(key)])),
  };
});
vi.mock("@/lib/database/db", () => ({
  default: { query: async () => ({ rows: [] }) },
}));
vi.mock("@/components/shared/public-page-shell", () => ({
  PublicPageShell: ({ children }: { children: ReactElement }) => children,
}));

const SET = {
  OPERATOR_NAME: "Example & Sons LLC",
  OPERATOR_TRADE_NAME: "ExampleScan",
  OPERATOR_DESCRIPTION: "an Ohio limited liability company",
  OPERATOR_ADDRESS: "1 Example Street | Springfield, OH 00000",
  OPERATOR_GOVERNING_STATE: "Ohio",
  DMCA_AGENT_NAME: "Ada Example",
  DMCA_AGENT_ADDRESS: "2 Example Street | Springfield, OH 00000",
  DMCA_AGENT_PHONE: "212-555-0100",
  DMCA_AGENT_EMAIL: "dmca@example.com",
  DMCA_DIRECTORY_NAMES: "ExampleScan and scan.example",
  HOSTING_PROVIDER_NAME: "Example Host",
  HOSTING_PROVIDER_URL: "https://host.example",
};

function configure(set: boolean) {
  for (const [name, value] of Object.entries(SET))
    vi.stubEnv(name, set ? value : undefined);
  // Somebody else's server, except where a case below says vulnradar.dev.
  vi.stubEnv("APP_URL", "https://scanner.example.org");
  vi.resetModules();
}
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function markup(node: ReactElement, locale: Locale = "en") {
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={(await getMessages(locale)) as never}
      timeZone="UTC"
    >
      {node}
    </NextIntlClientProvider>,
  );
}

/** What a reader sees, on one line. */
const words = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .replace(/ ([.,])/g, "$1");

const PAGES = {
  legal: () => import("@/app/legal/page"),
  terms: () => import("@/app/legal/terms/page"),
  privacy: () => import("@/app/legal/privacy/page"),
  "acceptable-use": () => import("@/app/legal/acceptable-use/page"),
  accessibility: () => import("@/app/legal/accessibility/page"),
  disclaimer: () => import("@/app/legal/disclaimer/page"),
  dmca: () => import("@/app/legal/dmca/page"),
  refunds: () => import("@/app/legal/refunds/page"),
  about: () => import("@/app/about/page"),
};

async function pageHtml(name: keyof typeof PAGES) {
  const Page = (await PAGES[name]()).default as () =>
    ReactElement | Promise<ReactElement>;
  return markup(await Page());
}

const page = async (name: keyof typeof PAGES) => words(await pageHtml(name));

const DANGLING = /, ,|, \.|\.\.|Billed by|undefined|null|by \.|is \./;

describe("with the settings unset", () => {
  it.each(Object.keys(PAGES) as (keyof typeof PAGES)[])(
    "/%s names nobody and reads as whole sentences",
    async (name) => {
      configure(false);
      const html = await pageHtml(name);
      const text = words(html);
      for (const value of Object.values(SET)) expect(text).not.toContain(value);
      expect(text).not.toContain("doing business as");
      expect(text).not.toMatch(/governed by|postal address is/);
      expect(html).not.toContain("@vulnradar.dev");
      expect(text).not.toMatch(/ at (?:to|\.)/);
      expect(DANGLING.exec(text) ?? []).toEqual([]);
    },
    30_000,
  );

  it("the DMCA page claims no agent and no directory listing", async () => {
    configure(false);
    const text = await page("dmca");
    expect(text).toContain(
      "This instance has not named a designated agent. Send copyright infringement notices to the operator of this instance through the contact page.",
    );
    expect(text).not.toMatch(/our designated agent|Directory|alternate names/i);
  });
});

describe("with the settings set", () => {
  it("the terms name the operator, its address and its law", async () => {
    configure(true);
    const text = await page("terms");
    expect(text).toContain(
      "operated by Example &amp; Sons LLC, doing business as ExampleScan at",
    );
    expect(text).toContain("the laws of the State of Ohio, United States.");
    expect(text).toContain(
      "Our postal address is 1 Example Street, Springfield, OH 00000.",
    );
  });

  it("the DMCA page prints the agent and the listing", async () => {
    configure(true);
    const text = await page("dmca");
    expect(text).toContain(
      "Ada Example Example &amp; Sons LLC 2 Example Street Springfield, OH 00000 Phone: 212-555-0100 Email:",
    );
    expect(text).toContain(
      "under Example &amp; Sons LLC, with ExampleScan and scan.example as alternate names.",
    );
  });

  it("claims a listing only once the directory names are set", async () => {
    configure(true);
    vi.stubEnv("DMCA_DIRECTORY_NAMES", undefined);
    const text = await page("dmca");
    expect(text).toContain("Ada Example");
    expect(text).not.toContain("Directory");
  });
});

describe("the contact addresses that ship", () => {
  it("become the contact page on any other host", async () => {
    configure(false);
    expect(await page("terms")).toContain(
      "Before initiating arbitration, contact us through the contact page to attempt informal resolution.",
    );
    expect(await page("terms")).toContain(
      "For questions about these Terms, please contact us through the contact page.",
    );
    expect(await page("privacy")).toContain(
      "or contact us through the contact page.",
    );
    expect(await page("acceptable-use")).toContain(
      "please report it through the contact page. For general legal inquiries, contact us through the contact page.",
    );
    expect(await page("accessibility")).toContain(
      "Email: this instance lists no address, so please use the contact form.",
    );
  });

  it("stay on vulnradar.dev, word for word", async () => {
    configure(false);
    vi.stubEnv("APP_URL", "https://vulnradar.dev");
    expect(await page("terms")).toContain(
      "contact us at legal@vulnradar.dev to attempt informal resolution.",
    );
    expect(await page("terms")).toContain(
      "please contact us at our legal team.",
    );
    expect(await page("privacy")).toContain("or email us at our legal team.");
    expect(await page("acceptable-use")).toContain(
      "please report it to our security team. For general legal inquiries, contact our legal team.",
    );
    expect(await page("accessibility")).toContain("Email: our support team");
    expect(await page("dmca")).toContain(
      "to the operator of this instance at legal@vulnradar.dev.",
    );
  });
});

describe("what every page carries", () => {
  async function footers(locale: Locale) {
    const { Footer, AppFooter } = await import("@/components/scanner/footer");
    const { AuthFooter } = await import("@/components/auth/auth-layout");
    const all = [Footer, AppFooter, AuthFooter] as ComponentType[];
    return Promise.all(
      all.map(async (F) => words(await markup(<F />, locale))),
    );
  }

  it.each(LOCALES)("the footers in %s", async (locale) => {
    const year = new Date().getFullYear();
    configure(false);
    for (const text of await footers(locale)) {
      expect(text).toMatch(new RegExp(`© ${year} \\p{L}[^{}]{6,}\\.`, "u"));
      expect(text).not.toMatch(/none|\{|doing business as/);
    }
    configure(true);
    for (const text of await footers(locale)) {
      expect(text).toContain(
        `© ${year} Example &amp; Sons LLC, doing business as ExampleScan.`,
      );
      expect(text).toContain("Example Host");
    }
  });

  it("legalName in the structured data, only when there is one", async () => {
    const org = async () => {
      const { OrganizationStructuredData } =
        await import("@/components/seo/structured-data");
      const html = await markup(<OrganizationStructuredData />);
      return JSON.parse(
        html.slice(html.indexOf(">") + 1, html.lastIndexOf("<")),
      ) as { legalName?: string };
    };
    configure(false);
    expect(await org()).not.toHaveProperty("legalName");
    configure(true);
    vi.stubEnv("OPERATOR_NAME", "Example </script> LLC");
    expect((await org()).legalName).toBe("Example </script> LLC");
  });

  it("the billed-by line on a receipt, or no line at all", async () => {
    const receipt = async () => {
      const { paymentReceiptEmail } = await import("@/lib/email/email");
      return paymentReceiptEmail("en", {
        planName: "Pro",
        amountCents: 900,
        currency: "usd",
        date: "2026-12-22",
      });
    };
    configure(false);
    const bare = await receipt();
    expect(bare.text + bare.html).not.toContain("Billed by");
    expect(bare.text).toBe(bare.text.trimEnd());
    expect(bare.html).not.toMatch(/<p[^>]*>\s*<\/p>/);
    configure(true);
    const billed = await receipt();
    expect(billed.text).toContain("Billed by Example & Sons LLC (ExampleScan)");
    expect(billed.html).toContain("Billed by Example &amp; Sons LLC");
  });
});

describe("the two notices about the terms", () => {
  const said = async (key: string, values: Record<string, string>) => {
    const { createTranslator } = await import("next-intl");
    return Promise.all(
      LOCALES.map(async (locale) =>
        createTranslator({
          locale,
          messages: (await getMessages(locale)) as never,
          namespace: "modals" as never,
        }).rich(
          key as never,
          { app: "VulnRadar", strong: (c: unknown) => c, ...values } as never,
        ),
      ),
    ).then((all) => all.map((text) => [text].flat(9).join("")));
  };
  const NONE = { operator: "none", tradeName: "none", state: "none" };
  const EXAMPLE = { operator: "Example LLC", tradeName: "none", state: "Ohio" };

  it("say who operates the instance only when that is known", async () => {
    for (const text of await said("termsRevisionBody", NONE))
      expect(text).not.toMatch(/none|\{|VulnRadar/);
    for (const text of await said("termsRevisionBody", EXAMPLE))
      expect(text.split("Example LLC")).toHaveLength(3);
  });

  it("name a governing law only when one is set", async () => {
    for (const text of await said("tosLiabilityLabel", NONE))
      expect(text).not.toMatch(/none|\{|Mi(?:ssouri|suri)|ミズーリ|Ohio/);
    for (const text of await said("tosLiabilityLabel", EXAMPLE))
      expect(text).toContain("Ohio");
  });
});
