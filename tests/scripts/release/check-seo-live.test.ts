import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  BOTS,
  PAGES,
  checkSeoLive,
  comparableHead,
  organizationSameAs,
  readRetired,
  readSameAs,
} from "../../../scripts/release/check-seo-live.mjs";
import { RETIRED_CHECK_REDIRECTS } from "@/lib/seo/retired-checks";

/**
 * The post-deploy SEO check (scripts/release/check-seo-live.mjs), run against
 * fixture responses: a live host that serves exactly what the build serves
 * passes, and each way the live host can drift from the build (a copy
 * Cloudflare kept, an edge rewrite, a cache rule that ignores the language)
 * fails that one check, names the URL to purge, and fails nothing else.
 */

const LIVE = "https://vulnradar.dev";
const BUILT = "http://localhost:3000";
const BUILD_ORIGIN = "https://build.invalid";
const SAME_AS = [
  "https://github.com/VulnRadar",
  "https://www.youtube.com/@VulnRadar",
];
const CSS = Buffer.from("urlset { display: block; }\n");
const RETIRED: [string, string][] = Array.from({ length: 12 }, (_, i) => [
  `old-check-${i}`,
  `/checks/category/headers`,
]);

type Answer = {
  status?: number;
  body?: string | Buffer;
  headers?: Record<string, string>;
};
type Override = (url: URL, headers: Headers) => Answer | undefined;

const robots = (origin: string) =>
  `User-Agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\nHost: ${origin}\n`;
const sitemap = (origin: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<?xml-stylesheet type="text/xsl" href="/sitemap.css"?>\n<urlset><url><loc>${origin}/</loc></url></urlset>\n`;

let nonce = 0;
function page(origin: string, pathname: string, locale: string) {
  const ld = JSON.stringify({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${origin}/#organization`,
        sameAs: SAME_AS,
      },
    ],
  });
  nonce++;
  return [
    `<!DOCTYPE html><html lang="${locale}"><head>`,
    `<script nonce="n${nonce}" src="/_next/static/chunks/a.js"></script>`,
    `<title>${pathname === "/" ? "VulnRadar" : `${pathname} | VulnRadar`}</title>`,
    `<link rel="canonical" href="${LIVE}${pathname === "/landing" ? "/" : pathname}"/>`,
    `<script type="application/ld+json">${ld}</script>`,
    `</head><body></body></html>`,
  ].join("");
}

/** The world in which the live host serves the release exactly. */
function good(url: URL, headers: Headers): Answer {
  const live = url.origin === LIVE;
  const origin = live ? LIVE : BUILD_ORIGIN;
  if (!live && headers.get("x-forwarded-proto") !== "https") {
    return {
      status: 301,
      headers: { location: url.href.replace("http:", "https:") },
    };
  }
  const p = url.pathname;
  if (p === "/robots.txt")
    return { body: robots(origin), headers: { "content-type": "text/plain" } };
  if (p === "/sitemap.xml")
    return {
      body: sitemap(origin),
      headers: { "content-type": "application/xml" },
    };
  if (p === "/sitemap.css")
    return {
      body: CSS,
      headers: { "content-type": "text/css; charset=utf-8" },
    };
  if (p === "/icon-512.png")
    return {
      body: Buffer.from([0x89, 0x50]),
      headers: { "content-type": "image/png" },
    };
  const retired = RETIRED.find(([id]) => p === `/checks/${id}`);
  if (retired)
    return { status: 301, headers: { location: `${LIVE}${retired[1]}` } };
  const ja = (headers.get("cookie") ?? "").includes("vr_locale=ja");
  return {
    body: page(origin, p, ja ? "ja" : "en"),
    headers: {
      "content-type": "text/html; charset=utf-8",
      vary: "RSC, Next-Router-State-Tree, Cookie, Accept-Language",
    },
  };
}

function fetchWith(override: Override = () => undefined): typeof fetch {
  return async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    if (SAME_AS.includes(url.href)) {
      return new Response("", { status: 200 });
    }
    const a = override(url, headers) ?? good(url, headers);
    return new Response((a.body ?? "") as BodyInit, {
      status: a.status ?? 200,
      headers: a.headers,
    });
  };
}

function run(override?: Override) {
  return checkSeoLive({
    live: LIVE,
    built: BUILT,
    sameAs: SAME_AS,
    sitemapCss: CSS,
    retired: RETIRED,
    fetchImpl: fetchWith(override),
  });
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const onLive = (url: URL, p: string) =>
  url.origin === LIVE && url.pathname === p;

describe("the post-deploy SEO check", () => {
  it("passes a live host that serves what the build serves", async () => {
    const result = await run();
    expect(result.failures).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.purge).toEqual([]);
  });

  it("asks only for ten retired ids, and fetches each crawler page five times", async () => {
    const seen: string[] = [];
    await checkSeoLive({
      live: LIVE,
      built: BUILT,
      sameAs: SAME_AS,
      sitemapCss: CSS,
      retired: RETIRED,
      fetchImpl: async (input, init) => {
        seen.push(
          `${String(input)} ${new Headers(init?.headers).get("user-agent") ?? ""}`,
        );
        return fetchWith()(input, init);
      },
    });
    expect(seen.filter((s) => s.includes("/checks/old-check-"))).toHaveLength(
      10,
    );
    for (const agent of Object.values(BOTS)) {
      for (const p of PAGES) {
        expect(
          seen.filter((s) => s === `${new URL(p, LIVE).href} ${agent}`).length,
          `${p} ${agent}`,
        ).toBeGreaterThanOrEqual(5);
      }
    }
  });

  it.each<[string, Override, string, string]>([
    [
      "a /landing canonical that is not the home page",
      (url) =>
        onLive(url, "/landing")
          ? {
              body: page(LIVE, "/landing", "en").replace(
                `href="${LIVE}/"`,
                `href="${LIVE}/landing"`,
              ),
            }
          : undefined,
      "/landing: 200, canonical https://vulnradar.dev/landing",
      `${LIVE}/landing`,
    ],
    [
      "a retired check that answers 404",
      (url) =>
        onLive(url, "/checks/old-check-3") ? { status: 404 } : undefined,
      "/checks/old-check-3: 404 to null, expected 301 to /checks/category/headers",
      `${LIVE}/checks/old-check-3`,
    ],
    [
      "a robots.txt with an edge-added block",
      (url) =>
        onLive(url, "/robots.txt")
          ? { body: `User-agent: GPTBot\nDisallow: /\n\n${robots(LIVE)}` }
          : undefined,
      "/robots.txt: live 200, built 200, differs from the build at line 1",
      `${LIVE}/robots.txt`,
    ],
    [
      "a sitemap Cloudflare kept from 3.9.x",
      (url) =>
        onLive(url, "/sitemap.xml")
          ? {
              body: `<urlset><url><loc>${LIVE}/</loc><changefreq>weekly</changefreq><priority>1</priority></url></urlset>`,
            }
          : undefined,
      "/sitemap.xml: live 200, built 200, differs from the build at line 1",
      `${LIVE}/sitemap.xml`,
    ],
    [
      "a sitemap stylesheet that redirects",
      (url) =>
        onLive(url, "/sitemap.css")
          ? { status: 308, headers: { location: "/sitemap.css/" } }
          : undefined,
      "/sitemap.css: 308",
      `${LIVE}/sitemap.css`,
    ],
    [
      "a sitemap stylesheet with other bytes",
      (url) =>
        onLive(url, "/sitemap.css")
          ? { body: "/* old */", headers: { "content-type": "text/css" } }
          : undefined,
      "not the bytes of public/sitemap.css",
      `${LIVE}/sitemap.css`,
    ],
    [
      "an icon served as HTML",
      (url) =>
        onLive(url, "/icon-512.png")
          ? { body: "<html>", headers: { "content-type": "text/html" } }
          : undefined,
      "/icon-512.png: 200 text/html",
      `${LIVE}/icon-512.png`,
    ],
    [
      "metadata streamed into the body for GPTBot",
      (url, headers) =>
        onLive(url, "/pricing") && headers.get("user-agent") === BOTS.GPTBot
          ? {
              body: page(LIVE, "/pricing", "en")
                .replace(/<title>[^<]*<\/title>/, "")
                .replace(
                  "</body>",
                  "<title>/pricing | VulnRadar</title></body>",
                ),
            }
          : undefined,
      "/pricing as GPTBot: fetch 1: no title, fetch 2: no title",
      `${LIVE}/pricing`,
    ],
    [
      "a /docs title that is not the release's",
      (url) =>
        onLive(url, "/docs")
          ? {
              body: page(LIVE, "/docs", "en").replace(
                "/docs | VulnRadar",
                "Docs | VulnRadar 3.9",
              ),
            }
          : undefined,
      '/docs title: "Docs | VulnRadar 3.9", the release\'s is "/docs | VulnRadar"',
      `${LIVE}/docs`,
    ],
    [
      "a head that changes with the language",
      (url, headers) =>
        onLive(url, "/checks/hsts-missing") &&
        (headers.get("cookie") ?? "").includes("ja")
          ? {
              body: page(LIVE, "/checks/hsts-missing", "ja").replace(
                "| VulnRadar",
                "| VulnRadar JA",
              ),
            }
          : undefined,
      "/checks/hsts-missing with vr_locale=ja: the head differs in Japanese",
      `${LIVE}/checks/hsts-missing`,
    ],
    [
      "a language change a cache cannot see",
      (url, headers) =>
        onLive(url, "/checks/category/headers")
          ? {
              body: page(
                LIVE,
                "/checks/category/headers",
                (headers.get("cookie") ?? "").includes("ja") ? "ja" : "en",
              ),
              headers: { "content-type": "text/html", vary: "RSC, Cookie" },
            }
          : undefined,
      "<html lang> changed but Vary does not name accept-language",
      `${LIVE}/checks/category/headers`,
    ],
    [
      "an Organization sameAs that differs from same-as.json",
      (url, headers) =>
        onLive(url, "/") && headers.get("user-agent") === BOTS.Googlebot
          ? {
              body: page(LIVE, "/", "en").replace(
                ',"https://www.youtube.com/@VulnRadar"',
                "",
              ),
            }
          : undefined,
      "Organization sameAs on /",
      `${LIVE}/`,
    ],
  ])(
    "fails %s, and names the URL to purge",
    async (_, override, message, purge) => {
      const result = await run(override);
      expect(result.failures).toHaveLength(1);
      expect(result.failures[0]).toContain(message);
      expect(result.purge).toEqual([purge]);
    },
  );

  it("only warns about a sameAs profile that refuses the request", async () => {
    const result = await checkSeoLive({
      live: LIVE,
      built: BUILT,
      sameAs: SAME_AS,
      sitemapCss: CSS,
      retired: RETIRED,
      fetchImpl: async (input, init) =>
        String(input) === SAME_AS[1]
          ? new Response("", { status: 403 })
          : fetchWith()(input, init),
    });
    expect(result.failures).toEqual([]);
    expect(result.warnings).toEqual([`${SAME_AS[1]} answered 403`]);
  });
});

describe("its readers", () => {
  it("reads every retired id the middleware redirects, in order", () => {
    const source = readFileSync(
      path.join(process.cwd(), "lib", "seo", "retired-checks.ts"),
      "utf8",
    );
    expect(Object.fromEntries(readRetired(source))).toEqual(
      RETIRED_CHECK_REDIRECTS,
    );
  });

  it("reads same-as.json's organization list as strings or as entries with evidence", () => {
    expect(
      readSameAs({
        organization: [
          "https://github.com/VulnRadar",
          { url: "https://x.com/vulnradardev", evidence: "bio links back" },
        ],
        notYet: [{ url: "https://instagram.com/x" }],
      }),
    ).toEqual(["https://github.com/VulnRadar", "https://x.com/vulnradardev"]);
  });

  it("finds the Organization in a graph or on its own, and ignores a broken block", () => {
    const html = (ld: string) =>
      `<script type="application/ld+json">${ld}</script>`;
    expect(
      organizationSameAs(
        html("{oops") +
          html(JSON.stringify({ "@type": "Organization", sameAs: ["a"] })),
      ),
    ).toEqual(["a"]);
    expect(
      organizationSameAs(html(JSON.stringify({ "@type": "WebSite" }))),
    ).toBeNull();
  });

  it("compares heads without their per-request nonces", () => {
    expect(comparableHead('<head><script nonce="a"></script></head>')).toBe(
      comparableHead('<head><script nonce="b"></script></head>'),
    );
  });
});
