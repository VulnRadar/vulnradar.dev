import { describe, it, expect } from "vitest";
import { foreignRepos } from "../../../../scripts/ci/site-checks/check-site.mjs";
import { VOCABULARY } from "../../../../scripts/ci/site-checks/json-ld.mjs";
import {
  ORGANIZATION_ID,
  SAME_AS,
  SITE,
  good,
  has,
  organization,
  page,
  png,
  run,
  sitemapXml,
} from "./fixtures/site";

/**
 * Structured data valid against schema.org and Google's rules, sameAs kept to
 * an allowlist, and the other claims about who the site is: which repository
 * it names, and whether it lets a reader in another language translate it.
 */

const ctx = { "@context": "https://schema.org" };
const withBlocks = (...extra: unknown[]) => ({
  blocks: (d: unknown[]) => [...d, ...extra],
});
const only = (...blocks: unknown[]) => ({ blocks: () => blocks });

const findings = async (
  extra: Record<string, unknown>,
  pagePath = "/x",
  options: Parameters<typeof run>[1] = {},
) => {
  const { result } = await run(
    { ...good(), [pagePath]: page(pagePath, extra) },
    options,
  );
  return result.findings;
};

const ruleHit = async (
  extra: Record<string, unknown>,
  rule: string,
  pagePath = "/x",
) => has(await findings(extra, pagePath), pagePath, rule);

describe("a page with valid structured data", () => {
  it("is clean with an organization, a software application, breadcrumbs and an article that references the organization", async () => {
    const result = await findings(
      withBlocks(
        {
          ...ctx,
          "@type": "SoftwareApplication",
          name: "VulnRadar",
          offers: [
            {
              "@type": "Offer",
              name: "Free",
              price: "0.00",
              priceCurrency: "USD",
            },
          ],
        },
        {
          ...ctx,
          "@type": "BreadcrumbList",
          itemListElement: [
            {
              "@type": "ListItem",
              position: 1,
              name: "Home",
              item: `${SITE}/`,
            },
            {
              "@type": "ListItem",
              position: 2,
              name: "Good",
              item: `${SITE}/good`,
            },
            { "@type": "ListItem", position: 3, name: "X" },
          ],
        },
        {
          ...ctx,
          "@type": "TechArticle",
          headline: "X",
          dateModified: "2026-11-01",
          author: { "@type": "Organization", "@id": ORGANIZATION_ID },
          publisher: { "@id": ORGANIZATION_ID },
        },
      ),
    );
    expect(result.filter((f) => f.page === "/x")).toEqual([]);
  });

  it("is clean when the nodes are one @graph", async () => {
    const result = await findings(
      only({
        "@context": "https://schema.org",
        "@graph": [organization(), { "@type": "WebPage", url: `${SITE}/x` }],
      }),
    );
    expect(result.filter((f) => f.page === "/x")).toEqual([]);
  });
});

describe("json-ld-vocabulary", () => {
  it.each<[string, unknown[]]>([
    [
      "a @context that is http",
      [
        { ...organization(), "@context": "http://schema.org" },
        { ...ctx, "@type": "WebPage", url: `${SITE}/x` },
      ],
    ],
    [
      "a @type outside the table",
      [
        organization(),
        { ...ctx, "@type": "Person", name: "A", url: `${SITE}/x` },
      ],
    ],
    [
      "a misspelt property",
      [
        { ...organization(), sameas: ["https://x.test"] },
        { ...ctx, "@type": "WebPage", url: `${SITE}/x` },
      ],
    ],
    [
      "an invented property",
      [
        organization(),
        { ...ctx, "@type": "WebPage", url: `${SITE}/x`, trustScore: 9 },
      ],
    ],
    [
      "a property of another type",
      [
        { ...organization(), offers: [] },
        { ...ctx, "@type": "WebPage", url: `${SITE}/x` },
      ],
    ],
    [
      "an unknown type nested in a property",
      [
        {
          ...organization(),
          contactPoint: { "@type": "Telephone", telephone: "1" },
        },
        { ...ctx, "@type": "WebPage", url: `${SITE}/x` },
      ],
    ],
  ])("reports %s", async (_name, blocks) => {
    expect(await ruleHit(only(...blocks), "json-ld-vocabulary")).toBe(true);
  });

  it("allows what a supertype defines", async () => {
    // dateModified is CreativeWork's, width is MediaObject's, name is Thing's.
    expect(
      await ruleHit(
        withBlocks({
          ...ctx,
          "@type": "WebPage",
          url: `${SITE}/x`,
          dateModified: "2026-11-01",
          inLanguage: "en",
        }),
        "json-ld-vocabulary",
      ),
    ).toBe(false);
  });

  it("ships a table that names its version and exactly the types the site emits", () => {
    expect(VOCABULARY.schemaOrgVersion).toBeTruthy();
    expect([...VOCABULARY.emitted].sort()).toEqual(
      [
        "Organization",
        "ImageObject",
        "ContactPoint",
        "WebSite",
        "WebPage",
        "ContactPage",
        "CollectionPage",
        "SoftwareApplication",
        "Offer",
        "UnitPriceSpecification",
        "QuantitativeValue",
        "SoftwareSourceCode",
        "BreadcrumbList",
        "ListItem",
        "TechArticle",
      ].sort(),
    );
    for (const type of VOCABULARY.emitted) {
      expect(VOCABULARY.types[type], type).toBeDefined();
      for (const parent of VOCABULARY.types[type].extends)
        expect(VOCABULARY.types[parent], parent).toBeDefined();
    }
  });
});

describe("json-ld-required", () => {
  const software = (extra: Record<string, unknown> = {}) => ({
    ...ctx,
    "@type": "SoftwareApplication",
    name: "VulnRadar",
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    ...extra,
  });
  const crumbs = (items: unknown[]) => ({
    ...ctx,
    "@type": "BreadcrumbList",
    itemListElement: items,
  });

  it("reports a page with no Organization, and one with two", async () => {
    expect(
      await ruleHit(
        only({ ...ctx, "@type": "WebPage", url: `${SITE}/x` }),
        "json-ld-required",
      ),
    ).toBe(true);
    expect(
      await ruleHit(
        withBlocks({ ...organization(), "@id": `${SITE}/#another` }),
        "json-ld-required",
      ),
    ).toBe(true);
  });

  it("reports an Organization whose @id is not the origin plus /#organization", async () => {
    expect(
      await ruleHit(
        only(
          { ...organization(), "@id": `${SITE}/#org` },
          { ...ctx, "@type": "WebPage", url: `${SITE}/x` },
        ),
        "json-ld-required",
      ),
    ).toBe(true);
  });

  it("reports a logo that is missing, gone, not a PNG or smaller than 112 pixels", async () => {
    const noLogo = { ...organization() };
    delete noLogo.logo;
    const page_ = { ...ctx, "@type": "WebPage", url: `${SITE}/x` };
    expect(await ruleHit(only(noLogo, page_), "json-ld-required")).toBe(true);
    expect(
      await ruleHit(
        only({ ...organization(), logo: `${SITE}/missing.png` }, page_),
        "json-ld-required",
      ),
    ).toBe(true);
    const small = await findings(only(organization(), page_), "/x", {
      files: {
        "/logo.png": {
          headers: { "content-type": "image/png" },
          body: png(100, 100),
        },
      },
    });
    expect(has(small, "/x", "json-ld-required")).toBe(true);
    const wrongType = await findings(only(organization(), page_), "/x", {
      files: {
        "/logo.png": {
          headers: { "content-type": "image/svg+xml" },
          body: png(512, 512),
        },
      },
    });
    expect(has(wrongType, "/x", "json-ld-required")).toBe(true);
  });

  it("wants one WebSite on the home page and none anywhere else", async () => {
    expect(
      await ruleHit(
        withBlocks({
          ...ctx,
          "@type": "WebSite",
          name: "VulnRadar",
          url: `${SITE}/`,
        }),
        "json-ld-required",
      ),
    ).toBe(true);
    const noSite = await run({
      ...good(),
      "/": page("/", {
        links: ["/good"],
        blocks: (d) =>
          d.filter((b) => (b as { "@type": string })["@type"] !== "WebSite"),
      }),
    });
    expect(has(noSite.result.findings, "/", "json-ld-required")).toBe(true);
    const nameless = await run({
      ...good(),
      "/": page("/", {
        links: ["/good"],
        blocks: (d) =>
          d.map((b) =>
            (b as { "@type": string })["@type"] === "WebSite"
              ? { ...ctx, "@type": "WebSite", url: `${SITE}/` }
              : b,
          ),
      }),
    });
    expect(has(nameless.result.findings, "/", "json-ld-required")).toBe(true);
  });

  it("wants a SoftwareApplication to have a name and an offer with a price", async () => {
    expect(
      await ruleHit(
        withBlocks(software({ name: undefined })),
        "json-ld-required",
      ),
    ).toBe(true);
    expect(
      await ruleHit(
        withBlocks(software({ offers: undefined })),
        "json-ld-required",
      ),
    ).toBe(true);
    expect(
      await ruleHit(
        withBlocks(
          software({ offers: { "@type": "Offer", priceCurrency: "USD" } }),
        ),
        "json-ld-required",
      ),
    ).toBe(true);
    expect(await ruleHit(withBlocks(software()), "json-ld-required")).toBe(
      false,
    );
  });

  it("wants a BreadcrumbList with two or more numbered, named items that point at sitemap pages", async () => {
    const item = (
      position: number,
      name: string | undefined,
      target?: string,
    ) => ({
      "@type": "ListItem",
      position,
      name,
      ...(target ? { item: target } : {}),
    });
    expect(
      await ruleHit(withBlocks(crumbs([item(1, "Home")])), "json-ld-required"),
    ).toBe(true);
    expect(
      await ruleHit(
        withBlocks(crumbs([item(1, "Home", `${SITE}/`), item(3, "X")])),
        "json-ld-required",
      ),
    ).toBe(true);
    expect(
      await ruleHit(
        withBlocks(crumbs([item(1, undefined, `${SITE}/`), item(2, "X")])),
        "json-ld-required",
      ),
    ).toBe(true);
    expect(
      await ruleHit(
        withBlocks(crumbs([item(1, "Home", `${SITE}/nowhere`), item(2, "X")])),
        "json-ld-required",
      ),
    ).toBe(true);
    expect(
      await ruleHit(
        withBlocks(crumbs([item(1, "Home", `${SITE}/`), item(2, "X")])),
        "json-ld-required",
      ),
    ).toBe(false);
  });
});

describe("json-ld-ref", () => {
  it("reports a reference with no node to resolve to, and not one that resolves", async () => {
    const reference = (id: string) => ({
      ...ctx,
      "@type": "TechArticle",
      headline: "X",
      publisher: { "@id": id },
    });
    expect(
      await ruleHit(withBlocks(reference(`${SITE}/#nobody`)), "json-ld-ref"),
    ).toBe(true);
    expect(
      await ruleHit(withBlocks(reference(ORGANIZATION_ID)), "json-ld-ref"),
    ).toBe(false);
  });
});

describe("json-ld-banned", () => {
  it.each<[string, Record<string, unknown>]>([
    [
      "an aggregateRating",
      {
        ...ctx,
        "@type": "SoftwareApplication",
        name: "V",
        offers: { "@type": "Offer", price: "0" },
        aggregateRating: { "@type": "AggregateRating", ratingValue: 5 },
      },
    ],
    [
      "a review",
      {
        ...ctx,
        "@type": "WebPage",
        url: `${SITE}/x`,
        review: { "@type": "Review" },
      },
    ],
    ["a FAQPage", { ...ctx, "@type": "FAQPage" }],
    ["a HowTo", { ...ctx, "@type": "HowTo" }],
    [
      "a SearchAction",
      {
        ...ctx,
        "@type": "WebPage",
        url: `${SITE}/x`,
        potentialAction: { "@type": "SearchAction", target: "x" },
      },
    ],
  ])("reports %s", async (_name, node) => {
    expect(await ruleHit(withBlocks(node), "json-ld-banned")).toBe(true);
  });
});

describe("json-ld-date", () => {
  const article = (dateModified: string) =>
    withBlocks({ ...ctx, "@type": "TechArticle", headline: "X", dateModified });

  it("reports a dateModified that is not the sitemap lastmod, and accepts one that is", async () => {
    expect(await ruleHit(article("2026-10-01"), "json-ld-date")).toBe(true);
    expect(await ruleHit(article("2026-11-01"), "json-ld-date")).toBe(false);
    expect(await ruleHit(article("2026-11-01T08:00:00Z"), "json-ld-date")).toBe(
      false,
    );
  });

  it("has nothing to compare when the sitemap gives no lastmod", async () => {
    const pages = { ...good(), "/x": page("/x", article("2026-10-01")) };
    const listed = ["/", "/good", "/other", "/x"];
    const { result } = await run(pages, {
      sitemapPaths: listed,
      sitemap: sitemapXml(listed, { lastmod: null }),
    });
    expect(has(result.findings, "/x", "json-ld-date")).toBe(false);
  });
});

describe("sameas-allowlist", () => {
  const sameAsOf = (list: string[]) => ({ ...organization(), sameAs: list });
  const base = SAME_AS.organization.map((e) => e.url);
  const named = { ...ctx, "@type": "WebPage", url: `${SITE}/x` };

  it("reports an Organization sameAs that leaves one out, adds one or is missing", async () => {
    expect(
      await ruleHit(only(sameAsOf(base.slice(1)), named), "sameas-allowlist"),
    ).toBe(true);
    expect(
      await ruleHit(
        only(sameAsOf([...base, "https://example.test/profile"]), named),
        "sameas-allowlist",
      ),
    ).toBe(true);
    const bare = organization();
    delete bare.sameAs;
    expect(await ruleHit(only(bare, named), "sameas-allowlist")).toBe(true);
  });

  it("reports a URL on the not-yet list wherever it appears", async () => {
    const instagram = SAME_AS.notYet[0].url;
    expect(
      await ruleHit(
        only(sameAsOf([...base, instagram]), named),
        "sameas-allowlist",
      ),
    ).toBe(true);
    expect(
      await ruleHit(
        withBlocks({
          ...ctx,
          "@type": "WebPage",
          url: `${SITE}/x`,
          sameAs: instagram,
        }),
        "sameas-allowlist",
      ),
    ).toBe(true);
  });

  describe("on /docs/extension", () => {
    const chrome = SAME_AS.extension[0].url;
    const node = (over: Record<string, unknown> = {}) => ({
      ...ctx,
      "@type": "SoftwareApplication",
      "@id": `${SITE}/docs/extension#extension`,
      name: "VulnRadar Website Scanner",
      installUrl: chrome,
      sameAs: [chrome],
      offers: { "@type": "Offer", price: "0" },
      ...over,
    });

    it("accepts the Chrome Web Store listing", async () => {
      expect(
        await ruleHit(
          withBlocks(node()),
          "sameas-allowlist",
          "/docs/extension",
        ),
      ).toBe(false);
    });

    it.each<[string, Record<string, unknown>]>([
      ["a different installUrl", { installUrl: "https://example.test/ext" }],
      [
        "a sameAs that adds the Firefox listing",
        { sameAs: [chrome, SAME_AS.notYet[2].url] },
      ],
      ["no sameAs", { sameAs: undefined }],
    ])("reports %s", async (_name, over) => {
      expect(
        await ruleHit(
          withBlocks(node(over)),
          "sameas-allowlist",
          "/docs/extension",
        ),
      ).toBe(true);
    });

    it("reports a page with no extension node", async () => {
      expect(await ruleHit({}, "sameas-allowlist", "/docs/extension")).toBe(
        true,
      );
    });
  });
});

describe("repo-identity", () => {
  it("names the repositories that are not VulnRadar's", () => {
    expect(foreignRepos("https://github.com/wtfadi/VulnRadar")).toEqual([
      "github.com/wtfadi/VulnRadar",
    ]);
    expect(
      foreignRepos("git@github.com:adixnet/vulnradar.dev.git"),
    ).toHaveLength(1);
    expect(foreignRepos("https://github.com/VulnRadar/vulnradar.dev")).toEqual(
      [],
    );
    expect(
      foreignRepos("https://github.com/vulnradar/VULNRADAR.DEV/issues"),
    ).toEqual([]);
    expect(foreignRepos("https://github.com/someone/other-project")).toEqual(
      [],
    );
    expect(foreignRepos("https://github.com/someone/vulnradar-extras")).toEqual(
      [],
    );
  });

  it("reports an href, a JSON-LD string, robots.txt and llms.txt", async () => {
    const wtfadi = "https://github.com/wtfadi/VulnRadar";
    expect(await ruleHit({ links: [wtfadi] }, "repo-identity")).toBe(true);
    expect(
      await ruleHit(
        withBlocks({
          ...ctx,
          "@type": "WebPage",
          url: `${SITE}/x`,
          sameAs: wtfadi,
        }),
        "repo-identity",
      ),
    ).toBe(true);
    const robots = await run(good(), {
      robots: `User-agent: *\nAllow: /\n# see ${wtfadi}\nSitemap: ${SITE}/sitemap.xml\n`,
    });
    expect(has(robots.result.findings, "/robots.txt", "repo-identity")).toBe(
      true,
    );
    const llms = await run(good(), {
      files: {
        "/llms.txt": {
          headers: { "content-type": "text/plain" },
          body: `${wtfadi}\n`,
        },
      },
    });
    expect(has(llms.result.findings, "/llms.txt", "repo-identity")).toBe(true);
    const full = await run(good(), {
      files: {
        "/llms-full.txt": {
          headers: { "content-type": "text/plain" },
          body: `${wtfadi}\n`,
        },
      },
    });
    expect(has(full.result.findings, "/llms-full.txt", "repo-identity")).toBe(
      true,
    );
  });

  it("is clean for the project's own repository", async () => {
    expect(
      await ruleHit(
        { links: ["https://github.com/VulnRadar/vulnradar.dev"] },
        "repo-identity",
      ),
    ).toBe(false);
  });
});

describe("notranslate", () => {
  it("reports a robots meta, a googlebot meta and an X-Robots-Tag that turn translation off", async () => {
    expect(await ruleHit({ robots: "index, notranslate" }, "notranslate")).toBe(
      true,
    );
    expect(
      await ruleHit(
        { extraHead: '<meta name="googlebot" content="index, notranslate">' },
        "notranslate",
      ),
    ).toBe(true);
    const pages = {
      ...good(),
      "/x": () => ({
        headers: { "x-robots-tag": "notranslate" },
        body: page("/x"),
      }),
    };
    const { result } = await run(pages);
    expect(has(result.findings, "/x", "notranslate")).toBe(true);
  });

  it("is clean for a page that allows translation", async () => {
    expect(
      await ruleHit(
        { extraHead: '<meta name="googlebot" content="index, follow">' },
        "notranslate",
      ),
    ).toBe(false);
  });
});
