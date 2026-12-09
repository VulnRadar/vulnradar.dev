import { pageAlternates } from "@/lib/seo/alternates";
import { PUBLIC_ROUTES, type PublicRoute } from "@/lib/seo/routes";

export interface SitemapEntry {
  url: string;
  /** `YYYY-MM-DD`, absent when the route has no known date. */
  lastModified?: string;
  /** hreflang to absolute URL: the set the page's own head carries. */
  alternates: Record<string, string>;
}

function toEntry(route: PublicRoute, origin: string): SitemapEntry {
  return {
    url: `${origin}${route.path}`,
    ...(route.lastModified ? { lastModified: route.lastModified } : {}),
    alternates: pageAlternates(route.path, origin),
  };
}

/** The list the /sitemap.xml route renders, so tests can read it without parsing XML. */
export function sitemapEntries(origin: string): SitemapEntry[] {
  return PUBLIC_ROUTES.map((route) => toEntry(route, origin));
}

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  "'": "&apos;",
  '"': "&quot;",
};

function escapeXml(value: string): string {
  return value.replace(/[&<>'"]/g, (char) => ESCAPES[char]);
}

/**
 * The sitemap document. Pure: nothing in it comes from the clock, so two
 * renders of the same routes are byte-identical. No changefreq and no priority
 * (Google ignores both). The stylesheet is CSS, not XSL: Chrome stopped
 * running XSLT, and an xml-stylesheet instruction that points at CSS still
 * works. Crawlers ignore the instruction.
 */
export function renderSitemap(
  routes: readonly PublicRoute[],
  origin: string,
): string {
  const urls = routes.map((route) => {
    const entry = toEntry(route, origin);
    return [
      "  <url>",
      `    <loc>${escapeXml(entry.url)}</loc>`,
      ...(entry.lastModified
        ? [`    <lastmod>${escapeXml(entry.lastModified)}</lastmod>`]
        : []),
      ...Object.entries(entry.alternates).map(
        ([hreflang, href]) =>
          `    <xhtml:link rel="alternate" hreflang="${escapeXml(hreflang)}" href="${escapeXml(href)}"/>`,
      ),
      "  </url>",
    ].join("\n");
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<?xml-stylesheet type="text/css" href="/sitemap.css"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...urls,
    "</urlset>",
    "",
  ].join("\n");
}
