/**
 * The /alternatives data, and the comparison pages rendered from it. The three
 * free tools a developer weighs first (OWASP ZAP, Nikto, the MDN HTTP
 * Observatory) were missing: the hero contrasts against free header checkers
 * and no page answered that search.
 */
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  getAllAlternatives,
  getAlternative,
  type Alternative,
} from "@/lib/seo/alternatives";

vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const { getMessages } = await import("@/lib/i18n/messages");
  return {
    getLocale: async () => "en",
    getTranslations: async (namespace: string) =>
      createTranslator({
        locale: "en",
        messages: await getMessages("en"),
        namespace: namespace as "alternatives",
      }),
  };
});
vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Map([["x-nonce", "test-nonce"]])),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound");
  },
}));
vi.mock("@/components/landing/landing-nav", () => ({
  LandingNav: () => null,
}));
vi.mock("@/components/scanner/footer", () => ({ Footer: () => null }));
vi.mock("@/components/seo/scan-cta-form", () => ({
  ScanCtaForm: () => null,
}));

const FREE_TOOLS: Record<string, string[]> = {
  "owasp-zap": ["www.zaproxy.org", "github.com/zaproxy/"],
  nikto: ["github.com/sullo/", "cirt.net"],
  "mdn-observatory": ["developer.mozilla.org", "github.com/mdn/"],
};

function strings(alt: Alternative): string[] {
  return [
    alt.name,
    alt.category,
    alt.summary,
    alt.positioning,
    ...alt.rows.flatMap((r) => [r.feature, r.vulnradar, r.them]),
    ...alt.differentiators,
    ...alt.faq.flatMap((f) => [f.question, f.answer]),
    ...(alt.docs ?? []).map((d) => d.label),
  ];
}

describe("free-tool comparisons", () => {
  it("includes ZAP, Nikto and a header grader next to the commercial entries", () => {
    const slugs = getAllAlternatives().map((a) => a.slug);
    for (const slug of Object.keys(FREE_TOOLS)) expect(slugs).toContain(slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it.each(Object.keys(FREE_TOOLS))(
    "%s links only to the tool's own documentation",
    (slug) => {
      const docs = getAlternative(slug)!.docs ?? [];
      expect(docs.length).toBeGreaterThan(0);
      for (const { url } of docs) {
        const parsed = new URL(url);
        expect(parsed.protocol).toBe("https:");
        const where = `${parsed.host}${parsed.pathname}`;
        expect(
          FREE_TOOLS[slug]!.some((own) => where.startsWith(own)),
          `${url} is not on the tool's own domain`,
        ).toBe(true);
      }
    },
  );

  it.each(Object.keys(FREE_TOOLS))(
    "%s says plainly where the other tool is the better pick",
    (slug) => {
      expect(getAlternative(slug)!.positioning).toMatch(/better|right tool/);
    },
  );

  it.each(Object.keys(FREE_TOOLS))(
    "%s is stated as free, with no price",
    (slug) => {
      const row = getAlternative(slug)!.rows.find(
        (r) => r.feature === "Pricing model",
      );
      expect(row?.them).toMatch(/^Free/);
    },
  );
});

describe("every comparison entry", () => {
  const all = getAllAlternatives();

  it.each(all.map((a) => a.slug))(
    "%s keeps the rows the index reads",
    (slug) => {
      const alt = getAlternative(slug)!;
      expect(alt.rows.find((r) => r.feature === "Pricing model")).toBeDefined();
      expect(alt.differentiators.length).toBeGreaterThan(0);
      expect(alt.faq.length).toBeGreaterThan(1);
    },
  );

  it("uses no em dash, en dash or middle dot", () => {
    for (const alt of all) {
      for (const text of strings(alt)) {
        expect(text, `${alt.slug}: ${text}`).not.toMatch(/[—–·]/);
      }
    }
  });

  it("puts no dollar figure in what it says about the free tools", () => {
    // The free tools have no price to state, and our own come from the catalog.
    for (const slug of Object.keys(FREE_TOOLS)) {
      const alt = getAlternative(slug)!;
      const theirs = [
        alt.summary,
        alt.positioning,
        ...alt.rows.map((r) => r.them),
        ...alt.differentiators,
        ...alt.faq.map((f) => f.answer),
      ];
      for (const text of theirs) {
        expect(text, `${slug}: ${text}`).not.toMatch(/\$\d/);
      }
    }
  });

  it.each(all.map((a) => a.slug))("%s renders its page", async (slug) => {
    const { default: Page } =
      await import("@/app/alternatives/[competitor]/page");
    const alt = getAlternative(slug)!;
    const html = renderToStaticMarkup(
      await Page({ params: Promise.resolve({ competitor: slug }) }),
    );
    expect(html).toContain(`${alt.name} alternative`);
    for (const row of alt.rows)
      expect(html).toContain(row.feature.replaceAll("&", "&amp;"));
    expect(html).toContain("Questions");
    for (const d of alt.docs ?? []) expect(html).toContain(`href="${d.url}"`);
  });
});
