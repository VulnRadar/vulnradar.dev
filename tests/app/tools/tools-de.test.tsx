/**
 * The three free-tool pages read their words from the marketing catalog, so a
 * German reader gets German and the page head and structured data stay what
 * a crawler was served. The SEO shell is stubbed to print what it is given:
 * what is under test is the strings the pages hand it.
 */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "@/lib/i18n/messages";
import { loadLocale } from "../../lib/i18n/_messages";

const server = vi.hoisted(() => ({ locale: "en" }));
const structured = vi.hoisted(() => ({ breadcrumbs: [] as string[] }));

vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const { getMessages } = await import("@/lib/i18n/messages");
  return {
    getLocale: async () => server.locale,
    getTranslations: async (namespace: string) =>
      createTranslator({
        locale: server.locale,
        messages: await getMessages(server.locale as "en"),
        namespace: namespace as "result",
      }),
  };
});
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
}));
vi.mock("@/components/seo/structured-data", () => ({
  BreadcrumbStructuredData: ({ items }: { items: { name: string }[] }) => {
    structured.breadcrumbs.push(items.map((i) => i.name).join(">"));
    return null;
  },
  SoftwareStructuredData: () => null,
}));
vi.mock("@/lib/seo/seo-ui", () => ({
  SeoPageShell: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  SeverityPill: () => null,
  Breadcrumbs: ({ items }: { items: { name: string; path: string }[] }) => (
    <nav>
      {items.map((item) => (
        <span key={item.path}>{item.name}</span>
      ))}
    </nav>
  ),
  ScanCta: ({ heading, body }: { heading: string; body: string }) => (
    <section>
      <h2>{heading}</h2>
      <p>{body}</p>
    </section>
  ),
  SeoFaq: ({
    items,
    heading,
  }: {
    items: { question: string; answer: string }[];
    heading: string;
  }) => (
    <section>
      <h2>{heading}</h2>
      {items.map((item) => (
        <p key={item.question}>
          {item.question} {item.answer}
        </p>
      ))}
    </section>
  ),
}));

import ToolsIndexPage from "@/app/tools/page";
import ApiScannerPage from "@/app/tools/api-scanner/page";
import LinkCheckerPage from "@/app/tools/link-checker/page";

type Tools = {
  index: { title: string; apiName: string; linkTagline: string };
  api: { title: string; faqHeading: string };
  link: { title: string; whatHeading: string; chainTitle: string };
  crumbHome: string;
  crumbTools: string;
};
const catalog = (locale: string) =>
  (loadLocale(locale).marketing as unknown as { tools: Tools }).tools;

/** Text as a reader sees it: tags gone, the HTML escapes React writes undone. */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

async function render(
  page: () => Promise<React.ReactElement>,
  locale: string,
): Promise<string> {
  server.locale = locale;
  try {
    // The root layout's provider, for the one client part (the link box).
    return text(
      renderToStaticMarkup(
        <NextIntlClientProvider
          locale={locale}
          messages={await getMessages(locale as "en")}
        >
          {await page()}
        </NextIntlClientProvider>,
      ),
    );
  } finally {
    server.locale = "en";
  }
}

describe("the free tools in German", () => {
  const de = catalog("de");
  const en = catalog("en");

  it("/tools", async () => {
    structured.breadcrumbs.length = 0;
    const out = await render(ToolsIndexPage, "de");
    expect(out).toContain(de.index.title);
    expect(out).toContain(de.index.apiName);
    expect(out).toContain(de.index.linkTagline);
    expect(out).toContain(de.crumbHome);
    expect(out).not.toContain(en.index.title);
    // The breadcrumb trail a crawler reads is the English one.
    expect(structured.breadcrumbs).toEqual(["Home>Tools"]);
  });

  it("/tools/api-scanner", async () => {
    const out = await render(ApiScannerPage, "de");
    expect(out).toContain(de.api.title);
    expect(out).toContain(de.api.faqHeading);
    expect(out).not.toContain(en.api.title);
    // The listed checks by their German names too.
    expect(out).toContain("GraphQL Introspection in Produktion aktiviert");
    expect(out).not.toContain("GraphQL introspection enabled in production");
  });

  it("/tools/link-checker", async () => {
    const out = await render(LinkCheckerPage, "de");
    expect(out).toContain(de.link.title);
    expect(out).toContain((await getMessages("de")).scamCheck.form.heading);
    expect(out).toContain(de.link.whatHeading);
    expect(out).toContain(de.link.chainTitle);
    expect(out).not.toContain(en.link.whatHeading);
  });

  it("still reads in English for an English reader", async () => {
    const out = await render(ToolsIndexPage, "en");
    expect(out).toContain(en.index.title);
  });
});
