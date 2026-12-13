import { describe, it, expect, afterAll } from "vitest";
import type { IncomingMessage } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  BROWSER_UA,
  GOOGLEBOT_UA,
  RULES,
  baseOriginOf,
  checkSite,
  decodeEntities,
  judge,
  sameUrl,
  main,
  parsePage,
  parseRobots,
  robotsAllows,
} from "../../../../scripts/ci/site-checks/check-site.mjs";
import {
  SITE,
  good,
  has,
  page,
  run,
  serve,
  type PageOptions,
} from "./fixtures/site";

/**
 * scripts/ci/site-checks/check-site.mjs runs against the app the CI job booted,
 * and nothing else. These tests run it against a stand-in site on 127.0.0.1
 * with one good page and one bad page per rule, so a rule that stopped firing
 * (or one that fires on a page that is fine) is caught here and not by a
 * green job that checked nothing. The rules added with the sitemap grammar,
 * hreflang, cards, languages, JSON-LD and private pages have their own files
 * beside this one.
 */

const DIR = mkdtempSync(path.join(tmpdir(), "vr-check-site-"));
afterAll(() => rmSync(DIR, { recursive: true, force: true }));
const SAME_AS_FILE = path.resolve(
  __dirname,
  "../../../../.github/site-checks/same-as.json",
);

describe("a site that is fine", () => {
  it("has no findings, checks every sitemap page as Googlebot and fetches a browser's copy", async () => {
    const { result, site } = await run(good());
    expect(result.findings).toEqual([]);
    expect(result.pages).toBe(3);
    for (const ua of [GOOGLEBOT_UA, BROWSER_UA]) {
      expect(site.hits.some((h) => h.ua === ua && h.url === "/good")).toBe(
        true,
      );
    }
  });
});

describe("one bad page per rule", () => {
  const bad: [string, PageOptions, string][] = [
    ["/no-title", { title: null }, "title"],
    ["/two-titles", { titleCount: 2 }, "title"],
    ["/title-late", { titleInBody: true }, "head-metadata-in-body"],
    ["/short-description", { description: "Too short." }, "description"],
    ["/no-description", { description: null }, "description"],
    ["/wrong-canonical", { canonical: `${SITE}/elsewhere` }, "canonical"],
    ["/relative-canonical", { canonical: "/relative-canonical" }, "canonical"],
    ["/no-canonical", { canonical: null }, "canonical"],
    ["/hidden", { robots: "noindex" }, "noindex"],
    ["/no-og", { og: false }, "og"],
    ["/dead-image", { tags: { "og:image": `${SITE}/gone.png` } }, "og-image"],
    ["/broken-ld", { jsonLd: "{not json" }, "json-ld"],
    [
      "/other-ld",
      { jsonLd: JSON.stringify({ url: `${SITE}/another` }) },
      "json-ld",
    ],
    ["/no-ld", { jsonLd: null }, "json-ld"],
    ["/two-h1", { h1: 2 }, "h1"],
    ["/no-h1", { h1: 0 }, "h1"],
  ];

  it.each(bad)("%s is reported as %s", async (urlPath, options, rule) => {
    const pages = { ...good(), [urlPath]: page(urlPath, options) };
    const { result } = await run(pages);
    expect(
      has(result.findings, urlPath, rule),
      JSON.stringify(result.findings),
    ).toBe(true);
    // And the good pages stay clean next to it.
    expect(result.findings.filter((f) => f.page === "/good")).toEqual([]);
  });

  it("reports a title two pages share on the later path only", async () => {
    const pages = {
      ...good(),
      "/a": page("/a", { title: "Same" }),
      "/b": page("/b", { title: "Same" }),
    };
    const { result } = await run(pages);
    expect(has(result.findings, "/b", "title-unique")).toBe(true);
    expect(has(result.findings, "/a", "title-unique")).toBe(false);
  });

  it("reports a sitemap URL that redirects or is missing, without following it", async () => {
    const pages = {
      ...good(),
      "/moved": () => ({
        status: 308,
        headers: { location: "https://elsewhere.invalid/" },
      }),
    };
    const { result, site } = await run(pages, {
      sitemapPaths: ["/", "/good", "/moved", "/nowhere"],
    });
    expect(has(result.findings, "/moved", "status")).toBe(true);
    expect(has(result.findings, "/nowhere", "status")).toBe(true);
    expect(site.hits.every((h) => !h.url.includes("elsewhere"))).toBe(true);
  });

  it("reports the head metadata Googlebot is served in the body", async () => {
    const pages = {
      ...good(),
      "/streamed": (req: IncomingMessage) => ({
        body: String(req.headers["user-agent"]).includes("Googlebot")
          ? page("/streamed", {
              title: null,
              canonical: null,
              description: null,
              titleInBody: true,
            })
          : page("/streamed"),
      }),
    };
    const { result } = await run(pages);
    expect(has(result.findings, "/streamed", "title")).toBe(true);
    expect(has(result.findings, "/streamed", "head-metadata-in-body")).toBe(
      true,
    );
  });

  it("accepts the metadata Next streams into a browser's body, when it says the same", async () => {
    const streamed = (title: string) =>
      [
        "<!doctype html><html><head></head><body>",
        `<title>${title}</title>`,
        `<link rel="canonical" href="${SITE}/streamed">`,
        "<h1>Heading</h1></body></html>",
      ].join("");
    const pages = {
      ...good(),
      "/streamed": (req: IncomingMessage) => ({
        body: String(req.headers["user-agent"]).includes("Googlebot")
          ? page("/streamed")
          : streamed("Page /streamed"),
      }),
      "/differs": (req: IncomingMessage) => ({
        body: String(req.headers["user-agent"]).includes("Googlebot")
          ? page("/differs")
          : streamed("Something else"),
      }),
    };
    const { result } = await run(pages);
    expect(result.findings.filter((f) => f.page === "/streamed")).toEqual([]);
    expect(has(result.findings, "/differs", "browser")).toBe(true);
  });

  it("reports a broken same-origin link once, by its target, and never fetches an external one", async () => {
    const pages = {
      ...good(),
      "/links": page("/links", {
        links: [
          "/missing",
          "/missing#x",
          "https://evil.invalid/p",
          `http://127.0.0.1:1/other`,
        ],
      }),
    };
    const { result, site } = await run(pages);
    expect(result.findings.filter((f) => f.rule === "link-broken")).toEqual([
      expect.objectContaining({ page: "/missing" }),
    ]);
    expect(site.hits.every((h) => !h.url.includes("evil"))).toBe(true);
  });

  it("reports a private page that answers 200 with no noindex", async () => {
    const pages = { ...good(), "/profile": page("/profile") };
    const { result } = await run(pages);
    expect(has(result.findings, "/profile", "private-page-indexable")).toBe(
      true,
    );
    expect(has(result.findings, "/history", "private-page-indexable")).toBe(
      false,
    );
  });
});

describe("robots.txt and the sitemap", () => {
  it("reports a missing Sitemap line and a disallow-all", async () => {
    const { result } = await run(good(), {
      robots: "User-agent: *\nDisallow: /\n",
    });
    expect(has(result.findings, "/robots.txt", "robots-sitemap-line")).toBe(
      true,
    );
    expect(has(result.findings, "/robots.txt", "robots-disallow-all")).toBe(
      true,
    );
    expect(has(result.findings, "/good", "robots-disallows-sitemap-url")).toBe(
      true,
    );
  });

  it("reports a sitemap URL the longest matching rule disallows, and honours an Allow that is longer", async () => {
    const robots =
      "User-agent: *\nDisallow: /good\nDisallow: /other\nAllow: /other\nSitemap: x\n";
    const { result } = await run(good(), { robots });
    expect(has(result.findings, "/good", "robots-disallows-sitemap-url")).toBe(
      true,
    );
    expect(has(result.findings, "/other", "robots-disallows-sitemap-url")).toBe(
      false,
    );
  });

  it("reports a duplicate entry", async () => {
    const { result } = await run(good(), {
      sitemapPaths: ["/", "/good", "/good", "/other"],
    });
    expect(has(result.findings, "/sitemap.xml", "sitemap-duplicate")).toBe(
      true,
    );
  });
});

describe("what it will request", () => {
  it("refuses a base that is not a loopback address, before any request", async () => {
    const calls: string[] = [];
    await expect(
      checkSite({
        base: "https://vulnradar.dev",
        fetchImpl: (async (url: unknown) => {
          calls.push(String(url));
          return new Response("x");
        }) as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/loopback/);
    expect(calls).toEqual([]);
    expect(() => baseOriginOf("http://192.168.1.5:3000")).toThrow(/loopback/);
    expect(() => baseOriginOf("ftp://localhost")).toThrow(/http or https/);
    expect(baseOriginOf("http://localhost:3000/ignored/path")).toBe(
      "http://localhost:3000",
    );
    expect(baseOriginOf("http://[::1]:3000")).toBe("http://[::1]:3000");
  });

  it("sends every request to --base, whatever the pages name", async () => {
    const seen: string[] = [];
    const site = await serve({
      ...good(),
      "/hostile": page("/hostile", {
        tags: { "og:image": "https://evil.invalid/og.png" },
        links: [
          "https://evil.invalid/",
          "//evil.invalid/x",
          "http://127.0.0.1:9/y",
        ],
      }),
    });
    try {
      await checkSite({
        base: site.base,
        fetchImpl: (async (url: URL, init: RequestInit) => {
          seen.push(url.origin);
          return fetch(url, init);
        }) as unknown as typeof fetch,
      });
    } finally {
      await site.close();
    }
    expect(seen.length).toBeGreaterThan(5);
    expect(new Set(seen)).toEqual(new Set([site.base]));
  });
});

describe("the baseline", () => {
  const finding = { page: "/x", rule: "title", message: "m" };

  it("lets a baselined finding through and counts it", () => {
    const v = judge(
      [finding],
      [{ page: "/x", rule: "title", reason: "known" }],
    );
    expect(v.unexpected).toEqual([]);
    expect(v.accepted).toBe(1);
  });

  it("fails a finding that is not in it", () => {
    expect(judge([finding], []).unexpected).toEqual([finding]);
    expect(
      judge([finding], [{ page: "/x", rule: "h1", reason: "r" }]).unexpected,
    ).toEqual([finding]);
  });

  it("fails an entry that no longer occurs, so the baseline can only shrink", () => {
    const v = judge([], [{ page: "/gone", rule: "title", reason: "known" }]);
    expect(v.stale).toHaveLength(1);
  });

  it("fails an entry with no reason", () => {
    const v = judge([finding], [{ page: "/x", rule: "title", reason: " " }]);
    expect(v.problems).toHaveLength(1);
  });
});

describe("the command", () => {
  async function command(
    pages: Parameters<typeof serve>[0],
    baseline: unknown,
  ) {
    const site = await serve(pages);
    const file = path.join(
      DIR,
      `baseline-${Math.random().toString(36).slice(2)}.json`,
    );
    writeFileSync(file, JSON.stringify(baseline));
    const lines: string[] = [];
    const original = console.log;
    console.log = (...args: unknown[]) => void lines.push(args.join(" "));
    try {
      const code = await main(
        [
          "--base",
          site.base,
          "--baseline",
          file,
          "--same-as",
          SAME_AS_FILE,
          "--concurrency",
          "2",
        ],
        {} as NodeJS.ProcessEnv,
      );
      return { code, lines };
    } finally {
      console.log = original;
      await site.close();
    }
  }

  it("exits 0 on a clean site and 1 on a new finding, naming it", async () => {
    expect((await command(good(), [])).code).toBe(0);
    const bad = await command(
      { ...good(), "/two-h1": page("/two-h1", { h1: 2 }) },
      [],
    );
    expect(bad.code).toBe(1);
    expect(bad.lines.join("\n")).toContain("::error::/two-h1 [h1]");
  });

  it("exits 0 when the finding is baselined, and 1 when the entry goes stale", async () => {
    const pages = { ...good(), "/two-h1": page("/two-h1", { h1: 2 }) };
    const entry = {
      page: "/two-h1",
      rule: "h1",
      reason: "two headings, fixed in wave 6",
    };
    expect((await command(pages, [entry])).code).toBe(0);
    const stale = await command(good(), [entry]);
    expect(stale.code).toBe(1);
    expect(stale.lines.join("\n")).toContain("Remove it");
  });
});

describe("the step summary", () => {
  it("has a row for every rule, so a rule that never fires is visibly one the run evaluated", async () => {
    const site = await serve(good());
    const baseline = path.join(DIR, "summary-baseline.json");
    const summary = path.join(DIR, "summary.md");
    writeFileSync(baseline, "[]");
    const original = console.log;
    console.log = () => undefined;
    try {
      const code = await main(
        [
          "--base",
          site.base,
          "--baseline",
          baseline,
          "--same-as",
          SAME_AS_FILE,
        ],
        { GITHUB_STEP_SUMMARY: summary } as unknown as NodeJS.ProcessEnv,
      );
      expect(code).toBe(0);
    } finally {
      console.log = original;
      await site.close();
    }
    const text = readFileSync(summary, "utf8");
    for (const rule of RULES) expect(text, rule).toContain(`| ${rule} | 0 |`);
    for (const rule of [
      "sitemap-schema",
      "sitemap-css-csp",
      "hreflang-reciprocal",
      "og-image-size",
      "locale-head",
      "json-ld-vocabulary",
      "sameas-allowlist",
      "sitemap-missing",
      "robots-blocks-noindex",
    ]) {
      expect(RULES).toContain(rule);
    }
    expect(new Set(RULES).size).toBe(RULES.length);
  });

  it("reads the same-as list beside the baseline when none is named", async () => {
    const dir = mkdtempSync(path.join(DIR, "beside-"));
    writeFileSync(path.join(dir, "baseline.json"), "[]");
    const lines: string[] = [];
    const original = console.log;
    console.log = (...args: unknown[]) => void lines.push(args.join(" "));
    try {
      const code = await main(
        [
          "--base",
          "http://127.0.0.1:1",
          "--baseline",
          path.join(dir, "baseline.json"),
        ],
        {} as NodeJS.ProcessEnv,
      );
      expect(code).toBe(1);
    } finally {
      console.log = original;
    }
    expect(lines.join("\n")).toContain("same-as.json");
  });
});

describe("the committed same-as list", () => {
  const list = JSON.parse(readFileSync(SAME_AS_FILE, "utf8"));
  const urls = (entries: { url: string }[]) => entries.map((e) => e.url);

  it("holds the verified profiles, each with its evidence, and the not-yet ones with a reason", () => {
    expect(urls(list.organization)).toEqual([
      "https://github.com/VulnRadar",
      "https://github.com/VulnRadar/vulnradar.dev",
      "https://www.youtube.com/@VulnRadar",
      "https://x.com/vulnradardev",
      "https://discord.gg/Y7R6hdGbNe",
    ]);
    expect(urls(list.extension)).toHaveLength(1);
    expect(urls(list.notYet).join(" ")).toMatch(
      /instagram.*tiktok.*firefox|instagram.*tiktok.*mozilla/i,
    );
    for (const e of [...list.organization, ...list.extension])
      expect(e.evidence.length).toBeGreaterThan(10);
    for (const e of list.notYet) expect(e.reason.length).toBeGreaterThan(10);
  });

  it("never lists a URL on both the allowed and the not-yet side", () => {
    const allowed = new Set([
      ...urls(list.organization),
      ...urls(list.extension),
    ]);
    for (const url of urls(list.notYet)) expect(allowed.has(url)).toBe(false);
  });
});

describe("the readers", () => {
  it("decodes the entities a description carries", () => {
    expect(
      decodeEntities("a &amp; b &#39;c&#x27; &quot;d&quot; &unknown;"),
    ).toBe(`a & b 'c' "d" &unknown;`);
  });

  it("finds head metadata whatever the attribute order or quoting", () => {
    const p = parsePage(
      `<html><head><meta content='x y' name=description><link href=/c rel="canonical"><title> T </title></head><body><h1>a</h1></body></html>`,
    );
    expect(p.descriptions).toEqual(["x y"]);
    expect(p.canonicalsInHead).toEqual(["/c"]);
    expect(p.titlesInHead).toEqual(["T"]);
    expect(p.h1Count).toBe(1);
  });

  it("does not count an h1 or a link that is only text inside a script", () => {
    const p = parsePage(
      `<head><title>t</title></head><body><script>"<h1>x</h1><a href='/z'>"</script></body>`,
    );
    expect(p.h1Count).toBe(0);
    expect(p.anchors).toEqual([]);
  });

  it("reads robots groups and the longest match", () => {
    const r = parseRobots(
      "User-agent: Googlebot\nDisallow: /g\n\nUser-agent: *\nDisallow: /a\nAllow: /a/b\nDisallow: /*.pdf$\nSitemap: https://x/s.xml\n",
    );
    expect(r.sitemaps).toEqual(["https://x/s.xml"]);
    expect(robotsAllows(r.star, "/a/c")).toBe(false);
    expect(robotsAllows(r.star, "/a/b")).toBe(true);
    expect(robotsAllows(r.star, "/g")).toBe(true);
    expect(robotsAllows(r.star, "/doc.pdf")).toBe(false);
    expect(robotsAllows(r.star, "/doc.pdf?x=1")).toBe(true);
  });
});

describe("the committed baseline", () => {
  it("is a list of entries that each carry a page, a rule and a reason", () => {
    const baseline = JSON.parse(
      readFileSync(
        path.resolve(
          __dirname,
          "../../../../.github/site-checks/baseline.json",
        ),
        "utf8",
      ),
    );
    expect(Array.isArray(baseline)).toBe(true);
    expect(judge([], baseline).problems).toEqual([]);
  });
});

describe("sameUrl", () => {
  it("reads an origin with no path as its root, and nothing else as equal", () => {
    expect(sameUrl("https://x.test", "https://x.test/")).toBe(true);
    expect(sameUrl("https://x.test/a", "https://x.test/a")).toBe(true);
    expect(sameUrl("https://x.test/a/", "https://x.test/a")).toBe(false);
    expect(sameUrl("http://x.test/", "https://x.test/")).toBe(false);
    expect(sameUrl("not a url", "not a url")).toBe(false);
  });
});
