/**
 * The structured data states only what is true: which accounts are the
 * organisation's, that the extension is an app of its own, what a plan costs
 * and per what, and nothing the site cannot back (no rating, no review, no
 * feature the engine does not check).
 */
import { describe, it, expect, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";

const founding = vi.hoisted(() => ({ year: "2026" }));
vi.mock("@/lib/config/constants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config/constants")>()),
  get SEO_ORG_FOUNDING_YEAR() {
    return founding.year;
  },
}));

import {
  BreadcrumbStructuredData,
  ExtensionStructuredData,
  OrganizationStructuredData,
  SoftwareStructuredData,
  SourceCodeStructuredData,
  TechArticleStructuredData,
  WebPageStructuredData,
  WebSiteStructuredData,
} from "@/components/seo/structured-data";
import {
  APP_NAME,
  APP_URL,
  CHROME_WEB_STORE_URL,
  FIREFOX_ADDON_URL,
} from "@/lib/config/constants";
import { getPaidPlans } from "@/lib/billing/catalog";
import { EXTENSION_FACTS } from "../../fixtures/extension/facts";

function jsonLd(element: React.ReactElement): Record<string, unknown> {
  const html = renderToStaticMarkup(element);
  const match = html.match(
    /<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/,
  );
  expect(match, html).not.toBeNull();
  return JSON.parse(match![1]);
}

const paidOffers = getPaidPlans().map((p) => ({
  name: p.name,
  priceInCents: p.priceInCents,
}));

/** One of every builder, so a rule about "any builder" covers all of them. */
function everyBuilder(): Record<string, unknown>[] {
  return [
    jsonLd(<OrganizationStructuredData />),
    jsonLd(<WebSiteStructuredData />),
    jsonLd(<SoftwareStructuredData offers={paidOffers} />),
    jsonLd(<ExtensionStructuredData />),
    jsonLd(<SourceCodeStructuredData />),
    jsonLd(<BreadcrumbStructuredData items={[{ name: "Home", path: "/" }]} />),
    jsonLd(
      <TechArticleStructuredData title="t" description="d" path="/docs/x" />,
    ),
    jsonLd(<WebPageStructuredData path="/p" name="n" description="d" />),
  ];
}

/** Every string anywhere in a JSON value. */
function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => strings(v, out));
  else if (value && typeof value === "object")
    Object.values(value).forEach((v) => strings(v, out));
  return out;
}

function keys(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => keys(v, out));
  else if (value && typeof value === "object")
    for (const [k, v] of Object.entries(value)) {
      out.add(k);
      keys(v, out);
    }
  return out;
}

describe("Organization sameAs", () => {
  it("is the verified accounts, in order, and no store listing", () => {
    const org = jsonLd(<OrganizationStructuredData />);
    expect(org.sameAs).toEqual([
      "https://github.com/VulnRadar",
      "https://github.com/VulnRadar/vulnradar.dev",
      "https://www.youtube.com/@VulnRadar",
      "https://x.com/vulnradardev",
      "https://discord.gg/Y7R6hdGbNe",
    ]);
    for (const url of [CHROME_WEB_STORE_URL, FIREFOX_ADDON_URL]) {
      expect(org.sameAs).not.toContain(url);
    }
  });

  it("names the same alternate name as WebSite", () => {
    const org = jsonLd(<OrganizationStructuredData />);
    const site = jsonLd(<WebSiteStructuredData />);
    expect(org.alternateName).toEqual(site.alternateName);
    expect(org.alternateName).toEqual([new URL(APP_URL).host]);
  });

  it("states a founding year only when one is configured", () => {
    expect(jsonLd(<OrganizationStructuredData />).foundingDate).toBe("2026");
    founding.year = "";
    try {
      expect("foundingDate" in jsonLd(<OrganizationStructuredData />)).toBe(
        false,
      );
    } finally {
      founding.year = "2026";
    }
  });
});

describe("GitHub links", () => {
  it("every github.com URL any builder outputs is the VulnRadar organisation's", () => {
    const urls = everyBuilder()
      .flatMap((node) => strings(node))
      .filter((s) => /github\.com/i.test(s));
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(
        url === "https://github.com/VulnRadar" ||
          url.toLowerCase().startsWith("https://github.com/vulnradar/"),
        url,
      ).toBe(true);
    }
  });
});

describe("TechArticle", () => {
  it("carries its author and publisher inline as well as by @id", () => {
    const article = jsonLd(
      <TechArticleStructuredData title="t" description="d" path="/docs/x" />,
    );
    for (const who of [article.author, article.publisher]) {
      expect(who).toEqual({
        "@type": "Organization",
        "@id": `${APP_URL}/#organization`,
        name: APP_NAME,
        url: `${APP_URL}/`,
      });
    }
  });
});

describe("the extension node", () => {
  it("is its own app, named as both store listings name it", () => {
    const ext = jsonLd(<ExtensionStructuredData />);
    expect(ext["@type"]).toBe("SoftwareApplication");
    expect(ext["@id"]).toBe(`${APP_URL}/#extension`);
    expect(ext.name).toBe(EXTENSION_FACTS.storeListingName);
    expect(ext.applicationCategory).toBe("BrowserApplication");
    expect(ext.operatingSystem).toBe("Chrome, Firefox");
    expect(ext.isAccessibleForFree).toBe(true);
    expect(ext.offers).toEqual({
      "@type": "Offer",
      price: "0.00",
      priceCurrency: "USD",
    });
    expect(ext.url).toBe(`${APP_URL}/docs/extension`);
    expect(ext.publisher).toEqual({ "@id": `${APP_URL}/#organization` });
    expect(ext.installUrl).toBe(CHROME_WEB_STORE_URL);
    expect(ext.sameAs).toBe(CHROME_WEB_STORE_URL);
  });

  it("does not name the Firefox listing", () => {
    expect(renderToStaticMarkup(<ExtensionStructuredData />)).not.toContain(
      "addons.mozilla.org",
    );
    expect(strings(jsonLd(<ExtensionStructuredData />))).not.toContain(
      FIREFOX_ADDON_URL,
    );
  });
});

describe("SoftwareApplication", () => {
  const software = jsonLd(<SoftwareStructuredData offers={paidOffers} />);

  it("uses the home URL Organization and WebSite use", () => {
    expect(software.url).toBe(`${APP_URL}/`);
  });

  it("prices every paid plan per month, and leaves free a plain offer", () => {
    const [free, ...paid] = software.offers as Record<string, unknown>[];
    expect(free.price).toBe("0.00");
    expect("priceSpecification" in free).toBe(false);
    expect(paid).toHaveLength(paidOffers.length);
    expect(paid.length).toBeGreaterThan(0);
    for (const offer of paid) {
      expect(offer.priceSpecification).toEqual({
        "@type": "UnitPriceSpecification",
        price: offer.price,
        priceCurrency: "USD",
        referenceQuantity: {
          "@type": "QuantitativeValue",
          value: 1,
          unitCode: "MON",
        },
      });
    }
  });

  it("names only features the engine checks", () => {
    const checks = readdirSync(join(process.cwd(), "lib/scanner/checks-data"))
      .filter((f) => f.endsWith(".json"))
      .flatMap(
        (f) =>
          JSON.parse(
            readFileSync(
              join(process.cwd(), "lib/scanner/checks-data", f),
              "utf8",
            ),
          ) as { title: string; description: string }[],
      )
      .map((c) => `${c.title}\n${c.description}`);

    // Each term as the list writes it, with the spellings a check may use.
    const terms: [string, RegExp][] = [
      ["SQL injection", /sql injection/i],
      ["reflected XSS", /reflected cross-site scripting|reflected xss/i],
      ["SSTI", /server-side template injection|\bssti\b/i],
      ["OS command injection", /os command injection/i],
      ["open redirect", /open redirect/i],
      ["SPF", /\bspf\b/i],
      ["DMARC", /\bdmarc\b/i],
      ["DKIM", /\bdkim\b/i],
      ["DNSSEC", /\bdnssec\b/i],
      ["AWS", /\baws\b.*(key|credential|secret)/is],
      ["Stripe", /\bstripe\b.*(key|secret)/is],
      ["GitHub", /\bgithub\b.*(token|key|secret)/is],
      ["OpenAI", /\bopenai\b.*(key|secret)/is],
    ];
    const featureList = (software.featureList as string[]).join("\n");
    for (const [term, covered] of terms) {
      expect(featureList, `${term} is no longer in featureList`).toContain(
        term,
      );
      expect(
        checks.some((c) => covered.test(c)),
        `no check covers "${term}"`,
      ).toBe(true);
    }
  });
});

describe("what the site cannot back", () => {
  it("no builder outputs a rating, a review, an FAQ, a HowTo or an action", () => {
    for (const node of everyBuilder()) {
      const used = keys(node);
      for (const forbidden of [
        "aggregateRating",
        "review",
        "potentialAction",
      ]) {
        expect(used.has(forbidden), `${node["@type"]} has ${forbidden}`).toBe(
          false,
        );
      }
      expect(["FAQPage", "HowTo"]).not.toContain(node["@type"]);
    }
  });
});
