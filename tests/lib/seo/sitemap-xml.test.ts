import { afterEach, describe, expect, it, vi } from "vitest";
import { APP_URL } from "@/lib/config/constants";
import { pageAlternates } from "@/lib/seo/alternates";
import { PUBLIC_ROUTES, type PublicRoute } from "@/lib/seo/routes";
import { renderSitemap, sitemapEntries } from "@/lib/seo/sitemap-xml";

const xml = renderSitemap(PUBLIC_ROUTES, APP_URL);

afterEach(() => {
  vi.useRealTimers();
});

describe("renderSitemap", () => {
  it("opens with the prolog, the stylesheet instruction and the root, in that order", () => {
    expect(xml.split("\n").slice(0, 3)).toEqual([
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<?xml-stylesheet type="text/css" href="/sitemap.css"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ]);
    expect(xml.trimEnd().endsWith("</urlset>")).toBe(true);
  });

  it("lists one url per route in PUBLIC_ROUTES order, with the locs the metadata route had", () => {
    const locs = [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toEqual(PUBLIC_ROUTES.map((r) => `${APP_URL}${r.path}`));
    expect(xml.match(/<url>/g)).toHaveLength(PUBLIC_ROUTES.length);
  });

  it("orders each url as loc, then lastmod when there is one, then the alternates", () => {
    const blocks = xml.split("<url>").slice(1);
    for (const block of blocks) {
      const tags = [...block.matchAll(/<(loc|lastmod|xhtml:link)\b/g)].map(
        (m) => m[1],
      );
      expect(tags[0]).toBe("loc");
      const lastmod = tags.indexOf("lastmod");
      if (lastmod >= 0) expect(lastmod).toBe(1);
      expect(
        tags.slice(lastmod >= 0 ? 2 : 1).every((t) => t === "xhtml:link"),
      ).toBe(true);
    }
  });

  it("writes lastmod as the route's day, and leaves it out of an undated route", () => {
    const dated: PublicRoute = { path: "/a", lastModified: "2026-02-09" };
    const undated: PublicRoute = { path: "/b" };
    const out = renderSitemap([dated, undated], APP_URL);
    const [first, second] = out.split("<url>").slice(1);
    expect(first).toContain("<lastmod>2026-02-09</lastmod>");
    expect(second).not.toContain("lastmod");
  });

  it("carries, for each url, exactly the hreflang set the page head carries", () => {
    for (const route of PUBLIC_ROUTES) {
      const block = renderSitemap([route], APP_URL);
      const links = [
        ...block.matchAll(
          /<xhtml:link rel="alternate" hreflang="([^"]+)" href="([^"]+)"\/>/g,
        ),
      ];
      expect(
        Object.fromEntries(links.map((m) => [m[1], m[2]])),
        route.path,
      ).toEqual(pageAlternates(route.path));
      expect(links).toHaveLength(
        Object.keys(pageAlternates(route.path)).length,
      );
    }
  });

  it("escapes & < > ' and \" in every value", () => {
    const out = renderSitemap([{ path: `/x?a=1&b=<2>'"` }], APP_URL);
    expect(out).toContain("/x?a=1&amp;b=&lt;2&gt;&apos;&quot;</loc>");
    expect(out).toContain(
      'href="' + APP_URL + "/x?a=1&amp;b=&lt;2&gt;&apos;&quot;" + '"/>',
    );
    expect(out).not.toMatch(/&(?!amp;|lt;|gt;|apos;|quot;)/);
  });

  it("has no changefreq, priority or XSL anywhere, and neither field on a route", () => {
    expect(xml).not.toMatch(/changefreq|priority|xsl/i);
    for (const route of PUBLIC_ROUTES) {
      expect(route).not.toHaveProperty("changeFrequency");
      expect(route).not.toHaveProperty("priority");
    }
  });

  it("is byte-identical under two different clocks, so nothing comes from the build time", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const first = renderSitemap(PUBLIC_ROUTES, APP_URL);
    vi.setSystemTime(new Date("2031-07-15T23:59:59Z"));
    expect(renderSitemap(PUBLIC_ROUTES, APP_URL)).toBe(first);
  });
});

describe("sitemapEntries", () => {
  it("is the list the document renders", () => {
    const entries = sitemapEntries(APP_URL);
    expect(entries.map((e) => e.url)).toEqual(
      PUBLIC_ROUTES.map((r) => `${APP_URL}${r.path}`),
    );
    expect(
      entries.every(
        (e) =>
          e.lastModified === undefined ||
          /^\d{4}-\d{2}-\d{2}$/.test(e.lastModified),
      ),
    ).toBe(true);
  });
});
