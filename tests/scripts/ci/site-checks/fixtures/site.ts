import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  PRIVATE_PAGES,
  checkSite,
} from "../../../../../scripts/ci/site-checks/check-site.mjs";

/**
 * A stand-in site on 127.0.0.1 for scripts/ci/site-checks/check-site.mjs: one
 * good page per rule family, and a way to break exactly one thing at a time.
 * Everything it serves is what the real app serves in shape, so a rule that
 * stops firing, or fires on a page that is fine, is caught by a test here and
 * not by a green job that checked nothing.
 */

export const SITE = "https://site.example.test";
export const DESCRIPTION =
  "A description that is long enough to be useful in a search result, and short enough to fit.";

export const SAME_AS = JSON.parse(
  readFileSync(
    path.resolve(__dirname, "../../../../../.github/site-checks/same-as.json"),
    "utf8",
  ),
) as {
  organization: { url: string }[];
  extension: { url: string }[];
  notYet: { url: string }[];
};

/** A PNG header with the size in its IHDR: all the check reads. */
export function png(width: number, height: number): Buffer {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

/** A JPEG with a start-of-frame segment of the given size. */
export function jpeg(width: number, height: number): Buffer {
  const b = Buffer.alloc(24);
  Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08]).copy(b, 0);
  b.writeUInt16BE(height, 7);
  b.writeUInt16BE(width, 9);
  return b;
}

export type Tags = Record<string, string | null>;

export interface PageOptions {
  title?: string | null;
  titleCount?: number;
  description?: string | null;
  canonical?: string | null;
  robots?: string;
  /** false leaves out every og: and twitter: tag. */
  og?: boolean;
  /** Replaces or (with null) removes single og: and twitter: tags. */
  tags?: Tags;
  /** Raw text for the whole JSON-LD, or null for none. */
  jsonLd?: string | null;
  /** Receives the default blocks and returns the ones to publish. */
  blocks?: (defaults: unknown[]) => unknown[];
  h1?: number;
  titleInBody?: boolean;
  links?: string[];
  /** The hreflang set in the head; null for none. Defaults to en and x-default, both this page. */
  hreflang?: { code: string; href: string }[] | null;
  hreflangInBody?: boolean;
  lang?: string | null;
  extraHead?: string;
}

export const ORGANIZATION_ID = `${SITE}/#organization`;

export function organization(): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    "@id": ORGANIZATION_ID,
    name: "VulnRadar",
    url: `${SITE}/`,
    logo: {
      "@type": "ImageObject",
      url: `${SITE}/logo.png`,
      width: 512,
      height: 512,
    },
    sameAs: SAME_AS.organization.map((e) => e.url),
  };
}

export function selfHreflang(loc: string) {
  return [
    { code: "en", href: loc },
    { code: "x-default", href: loc },
  ];
}

export function page(urlPath: string, o: PageOptions = {}): string {
  const loc = `${SITE}${urlPath}`;
  const title = o.title === undefined ? `Page ${urlPath}` : o.title;
  const description = o.description === undefined ? DESCRIPTION : o.description;
  const canonical = o.canonical === undefined ? loc : o.canonical;
  const og = o.og ?? true;
  const defaults: unknown[] = [
    organization(),
    {
      "@context": "https://schema.org",
      "@type": "WebPage",
      "@id": `${loc}#webpage`,
      url: loc,
      name: title ?? "t",
    },
    ...(urlPath === "/"
      ? [
          {
            "@context": "https://schema.org",
            "@type": "WebSite",
            "@id": `${SITE}/#website`,
            name: "VulnRadar",
            url: `${SITE}/`,
          },
        ]
      : []),
  ];
  const blocks = o.blocks ? o.blocks(defaults) : defaults;
  const ld =
    o.jsonLd === null
      ? ""
      : o.jsonLd !== undefined
        ? `<script type="application/ld+json">${o.jsonLd}</script>`
        : blocks
            .map(
              (b) =>
                `<script type="application/ld+json">${JSON.stringify(b)}</script>`,
            )
            .join("");

  const tags: Record<string, string | null> = {
    "og:title": title ?? "t",
    "og:description": description ?? "d",
    "og:url": loc,
    "og:type": "website",
    "og:site_name": "VulnRadar",
    "og:locale": "en_US",
    "og:image": `${SITE}/og.png`,
    "og:image:width": "1200",
    "og:image:height": "630",
    "og:image:type": "image/png",
    "og:image:alt": "The card",
    "twitter:card": "summary_large_image",
    "twitter:title": title ?? "t",
    "twitter:description": description ?? "d",
    "twitter:image": `${SITE}/og.png`,
    "twitter:image:alt": "The card",
    "twitter:site": "@vulnradardev",
    ...o.tags,
  };
  const tagHtml = og
    ? Object.entries(tags)
        .filter(([, v]) => v !== null)
        .map(([k, v]) =>
          k.startsWith("og:")
            ? `<meta property="${k}" content="${v}">`
            : `<meta name="${k}" content="${v}">`,
        )
        .join("")
    : "";
  const hreflang =
    (o.hreflang === undefined ? selfHreflang(loc) : o.hreflang) ?? [];
  const hreflangHtml = hreflang
    .map((h) => `<link rel="alternate" hreflang="${h.code}" href="${h.href}">`)
    .join("");

  const titles = Array.from(
    { length: o.titleCount ?? (title === null ? 0 : 1) },
    () => `<title>${title}</title>`,
  ).join("");
  const lang = o.lang === undefined ? "en" : o.lang;
  return [
    `<!doctype html><html${lang === null ? "" : ` lang="${lang}"`}><head>`,
    titles,
    description === null
      ? ""
      : `<meta name="description" content="${description}">`,
    canonical === null ? "" : `<link rel="canonical" href="${canonical}">`,
    o.robots ? `<meta name="robots" content="${o.robots}">` : "",
    hreflangHtml,
    tagHtml,
    ld,
    o.extraHead ?? "",
    "</head><body>",
    o.titleInBody ? "<title>late</title>" : "",
    o.hreflangInBody
      ? `<link rel="alternate" hreflang="fr" href="${SITE}/fr">`
      : "",
    "<svg><title>An icon</title></svg>",
    ...Array.from({ length: o.h1 ?? 1 }, () => "<h1>Heading</h1>"),
    ...(o.links ?? []).map((href) => `<a href="${href}">link</a>`),
    "</body></html>",
  ].join("");
}

export interface Reply {
  status?: number;
  headers?: Record<string, string>;
  body?: string | Buffer;
}

export type Route = string | ((req: IncomingMessage) => Reply);

export function sitemapXml(
  paths: string[],
  {
    lastmod = "2026-11-01",
    links = {},
    prolog = '<?xml version="1.0" encoding="UTF-8"?>\n<?xml-stylesheet type="text/css" href="/sitemap.css"?>\n',
    urlset = '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
  }: {
    lastmod?: string | null;
    links?: Record<string, { code: string; href: string }[]>;
    prolog?: string;
    urlset?: string;
  } = {},
): string {
  const body = paths
    .map((p) => {
      const loc = `${SITE}${p}`;
      const set = links[p] ?? selfHreflang(loc);
      return `<url><loc>${loc}</loc>${lastmod === null ? "" : `<lastmod>${lastmod}</lastmod>`}${set
        .map(
          (h) =>
            `<xhtml:link rel="alternate" hreflang="${h.code}" href="${h.href}"/>`,
        )
        .join("")}</url>`;
    })
    .join("\n");
  return `${prolog}${urlset}\n${body}\n</urlset>\n`;
}

export const CSS =
  "@namespace xhtml url(http://www.w3.org/1999/xhtml);\nurl { display: block; }\n";
export const SITEMAP_CSP =
  "default-src 'self'; style-src 'self' 'unsafe-inline'; style-src-elem 'self' 'unsafe-inline'";

export interface Site {
  base: string;
  hits: {
    url: string;
    ua: string;
    method: string;
    cookie: string;
    lang: string;
  }[];
  close: () => Promise<void>;
}

export interface ServeOptions {
  robots?: string;
  sitemapPaths?: string[];
  sitemap?: string;
  sitemapHeaders?: Record<string, string>;
  /** Extra or replacement non-page files, by path. */
  files?: Record<string, Reply>;
  sitemapLinks?: Record<string, { code: string; href: string }[]>;
}

const PRIVATE_PATHS = new Set(
  PRIVATE_PAGES.map((p: string) => p.split("?")[0]),
);

export async function serve(
  pages: Record<string, Route>,
  options: ServeOptions = {},
): Promise<Site> {
  const hits: Site["hits"] = [];
  const listed =
    options.sitemapPaths ??
    Object.keys(pages).filter((p) => !PRIVATE_PATHS.has(p));
  const files: Record<string, Reply> = {
    "/robots.txt": {
      headers: { "content-type": "text/plain" },
      body:
        options.robots ??
        `User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${SITE}/sitemap.xml\n`,
    },
    "/sitemap.xml": {
      headers: {
        "content-type": "application/xml",
        "content-security-policy": SITEMAP_CSP,
        ...options.sitemapHeaders,
      },
      body:
        options.sitemap ?? sitemapXml(listed, { links: options.sitemapLinks }),
    },
    "/sitemap.css": {
      headers: {
        "content-type": "text/css; charset=utf-8",
        "x-content-type-options": "nosniff",
      },
      body: CSS,
    },
    "/og.png": {
      headers: { "content-type": "image/png" },
      body: png(1200, 630),
    },
    "/logo.png": {
      headers: { "content-type": "image/png" },
      body: png(512, 512),
    },
    "/llms.txt": {
      headers: { "content-type": "text/plain" },
      body: "# VulnRadar\nhttps://github.com/VulnRadar/vulnradar.dev\n",
    },
    "/llms-full.txt": {
      headers: { "content-type": "text/plain" },
      body: "# VulnRadar\n",
    },
    ...options.files,
  };
  const routes = Object.entries(pages);
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = req.url ?? "/";
    hits.push({
      url,
      ua: String(req.headers["user-agent"] ?? ""),
      method: req.method ?? "",
      cookie: String(req.headers.cookie ?? ""),
      lang: String(req.headers["accept-language"] ?? ""),
    });
    const send = (
      status: number,
      headers: Record<string, string>,
      body: string | Buffer,
    ) => {
      res.writeHead(status, headers);
      res.end(req.method === "HEAD" ? undefined : body);
    };
    const urlPath = url.split("?")[0];
    const file = files[urlPath];
    if (file)
      return send(file.status ?? 200, file.headers ?? {}, file.body ?? "");
    const entry = routes.find(([p]) => p === urlPath)?.[1];
    if (entry === undefined)
      return send(404, { "content-type": "text/html" }, "missing");
    if (typeof entry === "string")
      return send(200, { "content-type": "text/html" }, entry);
    const out = entry(req);
    return send(
      out.status ?? 200,
      { "content-type": "text/html", ...out.headers },
      out.body ?? "",
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`,
    hits,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

/** Every private page answers as the real app does: a redirect, or a 200 that says noindex. */
export function privateOk(): Record<string, Route> {
  const out: Record<string, Route> = {};
  for (const p of PRIVATE_PAGES as string[]) {
    const bare = p.split("?")[0];
    out[bare] = () => ({ status: 307, headers: { location: "/login" } });
  }
  out["/history"] = () => ({
    body: page("/history", { robots: "noindex, nofollow", hreflang: null }),
  });
  out["/shared/x"] = () => ({
    body: page("/shared/x", { robots: "noindex, nofollow", hreflang: null }),
  });
  out["/login"] = () => ({
    body: page("/login", { robots: "noindex, nofollow", hreflang: null }),
  });
  return out;
}

export const good = (): Record<string, Route> => ({
  "/": page("/", { links: ["/good", "/other"] }),
  "/good": page("/good"),
  "/other": page("/other", {
    links: ["/", "#top", "mailto:a@b.test", "https://elsewhere.invalid/x"],
  }),
  ...privateOk(),
});

export async function run(
  pages: Record<string, Route>,
  options?: ServeOptions,
  check: { now?: Date; sameAs?: unknown } = {},
) {
  const site = await serve(pages, options);
  try {
    const result = await checkSite({
      base: site.base,
      concurrency: 3,
      ...(check.now ? { now: check.now } : {}),
      ...(check.sameAs ? { sameAs: check.sameAs } : {}),
    });
    return { result, site };
  } finally {
    await site.close();
  }
}

export const has = (
  findings: { page: string; rule: string }[],
  pagePath: string,
  rule: string,
) => findings.some((f) => f.page === pagePath && f.rule === rule);

export const rulesOf = (
  findings: { page: string; rule: string }[],
  pagePath: string,
) => findings.filter((f) => f.page === pagePath).map((f) => f.rule);
