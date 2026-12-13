import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  parseSitemap,
  stylesheetBlockedByCsp,
  stylesheetDeclaresXhtml,
} from "../../../../scripts/ci/site-checks/check-site.mjs";
import {
  MAX_URLS,
  validateSitemap,
} from "../../../../scripts/ci/site-checks/sitemap-grammar.mjs";
import {
  CSS,
  SITE,
  SITEMAP_CSP,
  good,
  has,
  page,
  run,
  sitemapXml,
} from "./fixtures/site";

/**
 * The sitemap against the sitemaps.org 0.9 grammar and the xhtml:link rule,
 * its stylesheet, and the policy that lets a browser apply it.
 */

const NOW = new Date("2026-12-09T12:00:00Z");
const rulesOf = (xml: string) => [
  ...new Set(
    validateSitemap(xml, { now: NOW }).problems.map(
      (p: { rule: string }) => p.rule,
    ),
  ),
];

const valid = () => sitemapXml(["/", "/a"]);

describe("validateSitemap", () => {
  it("accepts a sitemap with hreflang, a stylesheet and a dated entry", () => {
    const { problems, urls } = validateSitemap(valid(), { now: NOW });
    expect(problems).toEqual([]);
    expect(urls).toHaveLength(2);
    expect(urls[0].links.map((l: { hreflang: string }) => l.hreflang)).toEqual([
      "en",
      "x-default",
    ]);
  });

  it("accepts a sitemap with no lastmod and no alternates", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?xml-stylesheet type="text/css" href="/sitemap.css"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${SITE}/a</loc></url></urlset>`;
    expect(validateSitemap(xml, { now: NOW }).problems).toEqual([]);
  });

  const broken: [string, string, string][] = [
    [
      "no XML declaration",
      valid().replace(/^<\?xml[^>]*\?>\n/, ""),
      "sitemap-schema",
    ],
    [
      "a declaration without UTF-8",
      valid().replace('encoding="UTF-8"', 'encoding="ISO-8859-1"'),
      "sitemap-schema",
    ],
    [
      "a wrong root",
      valid().replace(/urlset/g, "sitemapindex"),
      "sitemap-schema",
    ],
    [
      "a wrong namespace",
      valid().replace(
        "sitemaps.org/schemas/sitemap/0.9",
        "sitemaps.org/schemas/sitemap/0.8",
      ),
      "sitemap-schema",
    ],
    [
      "an undeclared xhtml prefix use",
      valid().replace(' xmlns:xhtml="http://www.w3.org/1999/xhtml"', ""),
      "sitemap-schema",
    ],
    [
      "another namespace",
      valid().replace(
        "<urlset ",
        '<urlset xmlns:image="http://www.google.com/schemas/sitemap-image/1.1" ',
      ),
      "sitemap-schema",
    ],
    [
      "an element that is not url",
      valid().replace("</urlset>", "<note>x</note></urlset>"),
      "sitemap-schema",
    ],
    [
      "a url with no loc",
      valid().replace(/<loc>[^<]*<\/loc>/, ""),
      "sitemap-schema",
    ],
    [
      "a loc that is not first",
      valid().replace(
        /(<url>)(<loc>[^<]*<\/loc>)(<lastmod>[^<]*<\/lastmod>)/,
        "$1$3$2",
      ),
      "sitemap-schema",
    ],
    [
      "a relative loc",
      valid().replace(`<loc>${SITE}/a</loc>`, "<loc>/a/abcdefghijklmnop</loc>"),
      "sitemap-schema",
    ],
    [
      "a loc under 12 characters",
      valid().replace(`<loc>${SITE}/a</loc>`, "<loc>http://a.b</loc>"),
      "sitemap-schema",
    ],
    [
      "an unescaped ampersand in a loc",
      valid().replace(`<loc>${SITE}/a</loc>`, `<loc>${SITE}/a?x=1&y=2</loc>`),
      "sitemap-schema",
    ],
    [
      "a quote in a loc",
      valid().replace(`<loc>${SITE}/a</loc>`, `<loc>${SITE}/a"b</loc>`),
      "sitemap-schema",
    ],
    [
      "a doubled lastmod",
      valid().replace("</lastmod>", "</lastmod><lastmod>2026-11-02</lastmod>"),
      "sitemap-schema",
    ],
    [
      "elements out of order",
      valid().replace(
        /(<lastmod>[^<]*<\/lastmod>)(<xhtml:link[^>]*\/>)/,
        "$2$1",
      ),
      "sitemap-schema",
    ],
    [
      "an xhtml:link with a missing hreflang",
      valid().replace(' hreflang="en"', ""),
      "sitemap-schema",
    ],
    [
      "an xhtml:link with an extra attribute",
      valid().replace('rel="alternate"', 'rel="alternate" type="text/html"'),
      "sitemap-schema",
    ],
    [
      "an xhtml:link whose rel is not alternate",
      valid().replace('rel="alternate"', 'rel="canonical"'),
      "sitemap-schema",
    ],
    [
      "a relative xhtml:link href",
      valid().replace(`href="${SITE}/a"`, 'href="/a"'),
      "sitemap-schema",
    ],
    [
      "an xhtml:link with content",
      valid().replace(/<xhtml:link([^>]*)\/>/, "<xhtml:link$1>x</xhtml:link>"),
      "sitemap-schema",
    ],
    ["an unclosed element", valid().replace("</loc>", ""), "sitemap-schema"],
    [
      "text between entries",
      valid().replace("</url>", "</url>stray"),
      "sitemap-schema",
    ],
    [
      "a CDATA section",
      valid().replace(
        `<loc>${SITE}/a</loc>`,
        `<loc><![CDATA[${SITE}/a]]></loc>`,
      ),
      "sitemap-schema",
    ],
    [
      "a priority, which the grammar accepts",
      valid().replace("</lastmod>", "</lastmod><priority>0.5</priority>"),
      "sitemap-legacy-tags",
    ],
    [
      "a changefreq, which the grammar accepts",
      valid().replace(
        "</lastmod>",
        "</lastmod><changefreq>weekly</changefreq>",
      ),
      "sitemap-legacy-tags",
    ],
    [
      "a lastmod that is a date-time",
      valid().replace("2026-11-01", "2026-11-01T10:00:00Z"),
      "sitemap-lastmod",
    ],
    [
      "a lastmod that is not a date",
      valid().replace("2026-11-01", "yesterday"),
      "sitemap-lastmod",
    ],
    [
      "a lastmod that is not a calendar date",
      valid().replace("2026-11-01", "2026-02-31"),
      "sitemap-lastmod",
    ],
    [
      "a lastmod in the future",
      valid().replace("2026-11-01", "2027-03-01"),
      "sitemap-lastmod",
    ],
    [
      "no stylesheet",
      valid().replace(/<\?xml-stylesheet[^>]*\?>\n/, ""),
      "sitemap-stylesheet",
    ],
    [
      "a stylesheet of the wrong type",
      valid().replace('type="text/css"', 'type="text/plain"'),
      "sitemap-stylesheet",
    ],
    [
      "a stylesheet at another path",
      valid().replace('href="/sitemap.css"', 'href="/other.css"'),
      "sitemap-stylesheet",
    ],
    [
      "an XSL stylesheet",
      valid().replace(
        'type="text/css" href="/sitemap.css"',
        'type="text/xsl" href="/sitemap.xsl"',
      ),
      "sitemap-stylesheet",
    ],
    [
      "two stylesheet instructions",
      valid().replace(
        "<urlset",
        '<?xml-stylesheet type="text/css" href="/sitemap.css"?>\n<urlset',
      ),
      "sitemap-stylesheet",
    ],
  ];

  it.each(broken)("rejects %s as %s", (_name, xml, rule) => {
    expect(rulesOf(xml)).toContain(rule);
  });

  it("accepts a lastmod that is today in a zone ahead of UTC, and nothing later", () => {
    expect(rulesOf(valid().replace("2026-11-01", "2026-12-10"))).not.toContain(
      "sitemap-lastmod",
    );
    expect(rulesOf(valid().replace("2026-11-01", "2026-12-11"))).toContain(
      "sitemap-lastmod",
    );
  });

  it("rejects more than the allowed number of entries", () => {
    const entry = `<url><loc>${SITE}/a</loc></url>`;
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?xml-stylesheet type="text/css" href="/sitemap.css"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entry.repeat(MAX_URLS + 1)}</urlset>`;
    expect(rulesOf(xml)).toContain("sitemap-schema");
  });

  it("reads the prolog and each url's alternates in the lenient parser", () => {
    const parsed = parseSitemap(valid());
    expect(parsed.prolog.declaration).toContain("UTF-8");
    expect(parsed.prolog.instructions).toEqual([
      { target: "xml-stylesheet", data: 'type="text/css" href="/sitemap.css"' },
    ]);
    expect(parsed.urls[1].links).toEqual([
      { rel: "alternate", hreflang: "en", href: `${SITE}/a` },
      { rel: "alternate", hreflang: "x-default", href: `${SITE}/a` },
    ]);
  });
});

describe("the sitemap through the check", () => {
  const cases: [string, string, string][] = [
    [
      "a schema violation",
      valid().replace("</urlset>", "<note/></urlset>"),
      "sitemap-schema",
    ],
    [
      "a changefreq",
      valid().replace(
        "</lastmod>",
        "</lastmod><changefreq>weekly</changefreq>",
      ),
      "sitemap-legacy-tags",
    ],
    [
      "a lastmod that is not a date",
      valid().replace("2026-11-01", "soon"),
      "sitemap-lastmod",
    ],
    [
      "a missing stylesheet",
      valid().replace(/<\?xml-stylesheet[^>]*\?>\n/, ""),
      "sitemap-stylesheet",
    ],
  ];
  it.each(cases)("reports %s as %s", async (_name, sitemap, rule) => {
    const { result } = await run(
      { ...good(), "/a": page("/a") },
      { sitemap, sitemapPaths: ["/", "/a"] },
    );
    expect(has(result.findings, "/sitemap.xml", rule)).toBe(true);
  });

  it("is clean for a valid sitemap", async () => {
    const { result } = await run(good());
    expect(
      result.findings.filter((f) => f.rule.startsWith("sitemap-")),
    ).toEqual([]);
  });
});

describe("/sitemap.css", () => {
  const css = (over: {
    status?: number;
    headers?: Record<string, string>;
    body?: string;
  }) => ({
    "/sitemap.css": {
      status: over.status,
      headers: over.headers ?? {
        "content-type": "text/css",
        "x-content-type-options": "nosniff",
      },
      body: over.body ?? CSS,
    },
  });

  it("is clean when it is served as text/css with nosniff and the namespace first", async () => {
    const { result } = await run(good(), { files: css({}) });
    expect(has(result.findings, "/sitemap.css", "sitemap-css")).toBe(false);
  });

  it.each([
    ["a 404", { status: 404 }],
    [
      "a redirect",
      {
        status: 302,
        headers: { location: "/login", "content-type": "text/css" },
      },
    ],
    [
      "the wrong type",
      {
        headers: {
          "content-type": "text/plain",
          "x-content-type-options": "nosniff",
        },
      },
    ],
    ["no nosniff", { headers: { "content-type": "text/css" } }],
    ["no xhtml namespace", { body: "url { display: block; }\n" }],
    [
      "the namespace after the first rule",
      {
        body: "url { display: block; }\n@namespace xhtml url(http://www.w3.org/1999/xhtml);\n",
      },
    ],
  ])("is reported for %s", async (_name, over) => {
    const { result } = await run(good(), { files: css(over) });
    expect(has(result.findings, "/sitemap.css", "sitemap-css")).toBe(true);
  });

  it("is requested without a session cookie", async () => {
    const { site } = await run(good());
    expect(
      site.hits
        .filter((h) => h.url === "/sitemap.css")
        .every((h) => h.cookie === ""),
    ).toBe(true);
  });

  it("accepts the namespace written with a quoted string, after a comment", () => {
    expect(
      stylesheetDeclaresXhtml(
        '/* x */ @namespace xhtml "http://www.w3.org/1999/xhtml"; a { b: c }',
      ),
    ).toBe(true);
  });
});

describe("sitemap-css-csp", () => {
  const ORIGINS = ["https://vulnradar.dev", "http://localhost:3000"];
  // The directives a stylesheet is checked against, read from the policy
  // middleware.ts sends today, so a change there is a change here.
  const MIDDLEWARE = [
    ...readFileSync(join(process.cwd(), "middleware.ts"), "utf8").matchAll(
      /"((?:default-src|style-src|style-src-elem) [^"]*)"/g,
    ),
  ]
    .map((m) => m[1])
    .join("; ");

  it("reads the stylesheet directives from middleware.ts", () => {
    expect(MIDDLEWARE).toMatch(/^default-src /);
    expect(MIDDLEWARE).toMatch(/; style-src-elem /);
  });

  it("passes the current middleware policy", () => {
    expect(stylesheetBlockedByCsp(MIDDLEWARE, ORIGINS)).toBeNull();
  });

  it("passes when no policy is sent", () => {
    expect(stylesheetBlockedByCsp(null, ORIGINS)).toBeNull();
  });

  it("passes an explicit own origin where 'self' is absent", () => {
    expect(
      stylesheetBlockedByCsp("style-src https://vulnradar.dev", ORIGINS),
    ).toBeNull();
    expect(
      stylesheetBlockedByCsp("style-src *.vulnradar.dev", ORIGINS),
    ).not.toBeNull();
    expect(stylesheetBlockedByCsp("style-src https:", ORIGINS)).toBeNull();
  });

  it("fails default-src 'none' with no style directive", () => {
    expect(stylesheetBlockedByCsp("default-src 'none'", ORIGINS)).toMatch(
      /default-src holds 'none'/,
    );
  });

  it("fails a style-src-elem that holds only a nonce, whatever style-src says", () => {
    expect(
      stylesheetBlockedByCsp(
        "style-src 'self'; style-src-elem 'nonce-abc'",
        ORIGINS,
      ),
    ).toMatch(/style-src-elem/);
  });

  it("fails when two enforced policies are sent and one refuses", () => {
    expect(
      stylesheetBlockedByCsp(`${MIDDLEWARE}, default-src 'none'`, ORIGINS),
    ).not.toBeNull();
  });

  it("fails an empty style directive and a different origin", () => {
    expect(stylesheetBlockedByCsp("style-src", ORIGINS)).not.toBeNull();
    expect(
      stylesheetBlockedByCsp("style-src https://cdn.example.test", ORIGINS),
    ).not.toBeNull();
  });

  it("is checked against the policy sent with /sitemap.xml, and report-only is ignored", async () => {
    const blocked = await run(good(), {
      sitemapHeaders: { "content-security-policy": "default-src 'none'" },
    });
    expect(
      has(blocked.result.findings, "/sitemap.xml", "sitemap-css-csp"),
    ).toBe(true);
    const reportOnly = await run(good(), {
      sitemapHeaders: {
        "content-security-policy": SITEMAP_CSP,
        "content-security-policy-report-only": "default-src 'none'",
      },
    });
    expect(
      has(reportOnly.result.findings, "/sitemap.xml", "sitemap-css-csp"),
    ).toBe(false);
  });
});
