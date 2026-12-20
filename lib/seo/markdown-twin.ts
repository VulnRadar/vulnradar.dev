/**
 * Which public pages have a Markdown twin, and when a request gets it.
 *
 * A docs page, a check page, a check category and a shared scan report are
 * each served as text/markdown at the same path plus ".md", for AI tools and
 * LLM agents that read a page rather than render it. The same URL without the
 * suffix also answers in Markdown when the request's Accept header prefers
 * text/markdown to text/html. Never by user agent: serving crawlers something
 * other than what a browser gets is cloaking, and an agent that looks like a
 * browser would get the wrong one anyway.
 *
 * Imported by middleware.ts, so this stays free of data and Node imports: the
 * twins themselves are rendered by the routes under app/md/.
 */

import { NextResponse } from "next/server";
import { APP_URL } from "@/lib/config/client-constants";

const TWIN =
  /^\/(?:docs(?:\/[a-z0-9-]+)*|checks\/[a-z0-9-]+|checks\/category\/[a-z0-9-]+|shared\/[A-Za-z0-9_-]+)$/;

/** The page's Markdown URL for its <link rel="alternate">, or null when it has none. */
export function markdownAlternate(path: string): string | null {
  return TWIN.test(path) ? `${path}.md` : null;
}

/** The q-value and position of the most specific Accept range covering `type`. */
function weigh(
  ranges: { range: string; q: number }[],
  type: string,
): { q: number; at: number } {
  const family = `${type.split("/")[0]}/*`;
  for (const candidate of [type, family, "*/*"]) {
    const at = ranges.findIndex((r) => r.range === candidate);
    if (at !== -1) return { q: ranges[at].q, at };
  }
  return { q: 0, at: -1 };
}

/**
 * True when Accept prefers text/markdown to text/html: a higher q-value, or
 * the same one listed first. A browser's Accept names text/html outright and
 * reaches Markdown only through the any-type wildcard, so it always gets the
 * page.
 */
export function prefersMarkdown(accept: string | null): boolean {
  if (!accept) return false;
  const ranges = accept.split(",").map((part) => {
    const [range, ...params] = part.trim().toLowerCase().split(";");
    const qParam = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
    const q = qParam ? Number.parseFloat(qParam.slice(2)) : 1;
    return { range: range.trim(), q: Number.isFinite(q) ? q : 0 };
  });
  const md = weigh(ranges, "text/markdown");
  const html = weigh(ranges, "text/html");
  return md.q > 0 && (md.q > html.q || (md.q === html.q && md.at < html.at));
}

/**
 * Where middleware rewrites a public page request for its Markdown twin, or
 * null to serve the page. A ".md" URL always; the page URL itself when Accept
 * prefers Markdown.
 */
export function markdownRewrite(
  pathname: string,
  accept: string | null,
): string | null {
  if (pathname.endsWith(".md")) {
    const page = pathname.slice(0, -3);
    return TWIN.test(page) ? `/md${page}` : null;
  }
  return TWIN.test(pathname) && prefersMarkdown(accept)
    ? `/md${pathname}`
    : null;
}

/**
 * The Link header that names the HTML page as the canonical copy of its
 * twin, so a search engine folds /checks/x.md into /checks/x instead of
 * indexing both.
 */
export function canonicalLink(pagePath: string): Record<string, string> {
  return { Link: `<${APP_URL}${pagePath}>; rel="canonical"` };
}

/** A twin's response. The docs and check twins are build output, cached like /llms.txt. */
export function markdownResponse(
  body: string,
  cacheControl = "public, max-age=3600, must-revalidate",
  extraHeaders: Record<string, string> = {},
): NextResponse {
  return new NextResponse(body, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": cacheControl,
      ...extraHeaders,
    },
  });
}

/** A miss, with nothing in it that says whether the page ever existed. */
export function markdownNotFound(extraHeaders: Record<string, string> = {}) {
  return new NextResponse("Not found\n", {
    status: 404,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "private, no-store",
      ...extraHeaders,
    },
  });
}
