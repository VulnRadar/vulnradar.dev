import { describe, it, expect } from "vitest";
import {
  hreflangKey,
  validHreflangCode,
} from "../../../../scripts/ci/site-checks/check-site.mjs";
import {
  SITE,
  good,
  has,
  page,
  privateOk,
  run,
  sitemapXml,
} from "./fixtures/site";

/**
 * One hreflang set, in the head and in the sitemap, reciprocal across
 * languages. Every set on the real site is the page itself as en and
 * x-default today, so reciprocity holds by construction: the two-language
 * site below proves each rule fails when a return link is missing or the sets
 * differ, so the check is ready the day a page gets a second language.
 */

type Set = { code: string; href: string }[];
const en = `${SITE}/`;
const es = `${SITE}/es`;
const BOTH: Set = [
  { code: "en", href: en },
  { code: "es", href: es },
  { code: "x-default", href: en },
];

/** A site with an English home page and a Spanish one at its own URL. */
function twoLanguages({
  home = BOTH,
  spanish = BOTH,
  sitemapHome = home,
  sitemapSpanish = spanish,
  spanishLang = "es",
}: {
  home?: Set;
  spanish?: Set;
  sitemapHome?: Set;
  sitemapSpanish?: Set;
  spanishLang?: string;
} = {}) {
  return {
    pages: {
      "/": page("/", { hreflang: home, links: ["/es"] }),
      "/es": page("/es", { hreflang: spanish, lang: spanishLang }),
      ...privateOk(),
    },
    options: { sitemapLinks: { "/": sitemapHome, "/es": sitemapSpanish } },
  };
}

async function twoLanguageRun(over: Parameters<typeof twoLanguages>[0] = {}) {
  const { pages, options } = twoLanguages(over);
  return (await run(pages, options)).result.findings;
}

describe("the codes", () => {
  it.each(["en", "es", "pt-BR", "ja", "x-default", "zh-TW"])(
    "accepts %s",
    (code) => {
      expect(validHreflangCode(code)).toBe(true);
    },
  );
  it.each(["pt_BR", "jp", "EN", "es-es", "en-UK", "eng", "", "xx"])(
    "rejects %s",
    (code) => {
      expect(validHreflangCode(code)).toBe(false);
    },
  );
  it("compares sets by code and normalised URL, whatever the order", () => {
    expect(
      hreflangKey([
        { hreflang: "x-default", href: "https://x.test" },
        { hreflang: "EN", href: "https://x.test/" },
      ]),
    ).toBe(
      hreflangKey([
        { hreflang: "en", href: "https://x.test/" },
        { hreflang: "x-default", href: "https://x.test/" },
      ]),
    );
  });
});

describe("a site in two languages", () => {
  it("is clean when the sets are the same in the head and the sitemap", async () => {
    expect(await twoLanguageRun()).toEqual([]);
  });

  it("reports a return link that is missing", async () => {
    const findings = await twoLanguageRun({
      spanish: [
        { code: "es", href: es },
        { code: "x-default", href: en },
      ],
    });
    expect(has(findings, "/", "hreflang-reciprocal")).toBe(true);
  });

  it("reports sets that differ between the head and the sitemap", async () => {
    const findings = await twoLanguageRun({
      sitemapHome: [
        { code: "en", href: en },
        { code: "x-default", href: en },
      ],
    });
    expect(has(findings, "/", "hreflang-head-sitemap")).toBe(true);
    expect(has(findings, "/es", "hreflang-head-sitemap")).toBe(false);
  });

  it("reports a page whose set leaves out its own URL", async () => {
    const findings = await twoLanguageRun({
      spanish: [
        { code: "en", href: en },
        { code: "x-default", href: en },
      ],
      sitemapSpanish: [
        { code: "en", href: en },
        { code: "x-default", href: en },
      ],
    });
    expect(has(findings, "/es", "hreflang-self")).toBe(true);
  });

  it("expects a page in another language to say so in <html lang>", async () => {
    const findings = await twoLanguageRun({ spanishLang: "en" });
    expect(has(findings, "/es", "html-lang")).toBe(true);
  });
});

describe("the sets on one page", () => {
  const withSet = async (hreflang: Set | null, sitemap?: Set) => {
    const pages = { ...good(), "/x": page("/x", { hreflang }) };
    const { result } = await run(pages, {
      sitemapLinks: sitemap ? { "/x": sitemap } : { "/x": hreflang ?? [] },
    });
    return result.findings;
  };
  const x = `${SITE}/x`;

  it("reports a set that lacks x-default, and one that has two", async () => {
    expect(
      has(await withSet([{ code: "en", href: x }]), "/x", "hreflang-x-default"),
    ).toBe(true);
    expect(
      has(
        await withSet([
          { code: "en", href: x },
          { code: "x-default", href: x },
          { code: "x-default", href: `${SITE}/good` },
        ]),
        "/x",
        "hreflang-x-default",
      ),
    ).toBe(true);
  });

  it("reports a page with no set at all", async () => {
    const findings = await withSet(null);
    expect(has(findings, "/x", "hreflang-self")).toBe(true);
    expect(has(findings, "/x", "hreflang-x-default")).toBe(true);
  });

  it("reports a code that is not ISO 639-1 with an ISO 3166-1 region", async () => {
    const set = [
      { code: "jp", href: x },
      { code: "x-default", href: x },
    ];
    expect(has(await withSet(set), "/x", "hreflang-code")).toBe(true);
    const underscore = [
      { code: "en", href: x },
      { code: "pt_BR", href: `${SITE}/good` },
      { code: "x-default", href: x },
    ];
    expect(has(await withSet(underscore), "/x", "hreflang-code")).toBe(true);
  });

  it("reports an href that is not a loc of this sitemap", async () => {
    const set = [
      { code: "en", href: x },
      { code: "fr", href: `${SITE}/fr` },
      { code: "x-default", href: x },
    ];
    expect(has(await withSet(set), "/x", "hreflang-target")).toBe(true);
  });

  it("matches the root with or without its trailing slash", async () => {
    const pages = {
      ...good(),
      "/": page("/", {
        links: ["/good"],
        hreflang: [
          { code: "en", href: SITE },
          { code: "x-default", href: SITE },
        ],
      }),
    };
    const { result } = await run(pages);
    expect(
      result.findings.filter(
        (f) => f.page === "/" && f.rule.startsWith("hreflang"),
      ),
    ).toEqual([]);
  });

  it("reports a Link header that carries hreflang, and an alternate that is not a language", async () => {
    const pages = {
      ...good(),
      "/h": () => ({
        headers: { link: `<${SITE}/h>; rel="alternate"; hreflang="en"` },
        body: page("/h"),
      }),
      "/feed": () => ({
        headers: {
          link: `<${SITE}/feed.xml>; rel="alternate"; type="application/atom+xml"`,
        },
        body: page("/feed", {
          extraHead: `<link rel="alternate" type="application/atom+xml" href="${SITE}/feed.xml">`,
        }),
      }),
    };
    const { result } = await run(pages);
    expect(has(result.findings, "/h", "hreflang-header")).toBe(true);
    expect(result.findings.filter((f) => f.page === "/feed")).toEqual([]);
  });

  it("counts an hreflang link after </head> as head metadata in the body", async () => {
    const pages = {
      ...good(),
      "/late": page("/late", { hreflangInBody: true }),
    };
    const { result } = await run(pages);
    expect(has(result.findings, "/late", "head-metadata-in-body")).toBe(true);
  });

  it("reports hreflang on a private page that answers 200", async () => {
    const pages = {
      ...good(),
      "/history": () => ({
        body: page("/history", { robots: "noindex, nofollow" }),
      }),
    };
    const { result } = await run(pages);
    expect(has(result.findings, "/history", "hreflang-private")).toBe(true);
    expect(has(result.findings, "/history", "private-page-indexable")).toBe(
      false,
    );
  });
});

describe("the sitemap fixture", () => {
  it("lists a set per url", () => {
    expect(sitemapXml(["/"])).toContain('hreflang="x-default"');
  });
});
