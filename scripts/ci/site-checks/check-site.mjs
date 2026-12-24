#!/usr/bin/env node
// SEO and link checks over every page of the sitemap, against the app the
// job itself booted.
//
//   node scripts/ci/site-checks/check-site.mjs --base http://localhost:3000 \
//     --baseline .github/site-checks/baseline.json
//
// The sitemap is read from <base>/sitemap.xml. It names every page with the
// origin the server was started with, so each <loc> is fetched with its origin
// swapped for --base. Nothing else is ever requested: every request goes
// through one function that refuses a URL whose origin is not --base, and
// --base itself must be a loopback address. Redirects are not followed, so a
// page that sends a visitor elsewhere is reported, not visited.
//
// The sitemap: validated against the sitemaps.org grammar with the xhtml
// extension (sitemap-grammar.mjs), its stylesheet fetched and its CSP read.
//
// Per page: a 200; exactly one <title> inside <head>, unique across the site;
// a description of 50 to 160 characters; exactly one absolute canonical equal
// to the sitemap URL; no noindex and no notranslate; one hreflang set in the
// head that is the sitemap's set, reciprocal across languages; a complete
// Open Graph and Twitter card with a 1200 by 630 image of the size it says;
// JSON-LD that parses, names the page's own URL and is valid against the
// committed schema.org table (json-ld.mjs); exactly one <h1>. Every
// same-origin link found is requested once as Googlebot, and a 404, 410 or 5xx
// fails, as does a page that is indexable, canonical to itself and missing
// from the sitemap. Pages are fetched as Googlebot, which is one of
// next.config's htmlLimitedBots and so is served the metadata in <head>: the
// regression where Next streamed the title and canonical into <body> for
// crawlers fails the head rules. A browser is not one of them, and Next
// streams its copy of the metadata into <body> on purpose, so static pages
// are fetched a second time as a browser only to check they answer 200 with
// the same title and canonical, and again as Googlebot in each shipped
// language to check that a crawler reads one set of metadata whatever the
// language. robots.txt, the sitemap and the pages that must never be indexed
// are checked as a whole.
//
// Known issues live in .github/site-checks/baseline.json as {page, rule,
// reason}. The baseline can only shrink: a finding that is not in it fails,
// and so does an entry that matches no finding ("remove it").
//
// No dependencies.

import { appendFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { validateSitemap } from "./sitemap-grammar.mjs";
import { checkJsonLd, normalUrl, urlOf } from "./json-ld.mjs";

export const BROWSER_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
export const GOOGLEBOT_UA =
  "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";

export const DESCRIPTION_MIN = 50;
export const DESCRIPTION_MAX = 160;

/**
 * Pages an unauthenticated visitor must never be handed as indexable: each
 * answers with a redirect, a 404, a noindex meta or an X-Robots-Tag noindex.
 */
export const PRIVATE_PAGES = [
  "/dashboard",
  "/admin",
  "/history",
  "/profile",
  "/compare",
  "/assets",
  "/attack-surface",
  "/teams",
  "/repos",
  "/shares",
  "/credits",
  "/checkout/success",
  "/badge",
  "/public-scans",
  "/forgot-password",
  "/host/example.com",
  "/shared/x",
  "/login?redirect=%2Fdashboard",
];

/**
 * The languages the app ships and the cookie that picks one. A unit test fails
 * when these differ from LOCALES and LOCALE_COOKIE in lib/i18n/config.ts, so a
 * seventh language cannot ship unchecked.
 */
export const SITE_LOCALES = ["en", "es", "fr", "de", "pt-BR", "ja"];
export const DEFAULT_SITE_LOCALE = "en";
export const LOCALE_COOKIE = "vr_locale";
/** Three of the languages are also asked for by Accept-Language, with no cookie. */
const ACCEPT_LANGUAGE_SAMPLE = ["es", "pt-BR", "ja"];

/** Per-check detail pages are generated from one template: a sample is enough for the second fetch. */
const GENERATED_PREFIX = "/checks/";

export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;
export const OG_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const LOGO_MIN = 112;

/** Every rule a finding can carry, in the order the step summary lists them. */
export const RULES = [
  "robots-status",
  "robots-sitemap-line",
  "robots-disallow-all",
  "robots-disallows-sitemap-url",
  "robots-blocks-noindex",
  "sitemap-status",
  "sitemap-format",
  "sitemap-origin",
  "sitemap-duplicate",
  "sitemap-schema",
  "sitemap-legacy-tags",
  "sitemap-lastmod",
  "sitemap-stylesheet",
  "sitemap-css",
  "sitemap-css-csp",
  "sitemap-missing",
  "status",
  "title",
  "title-unique",
  "head-metadata-in-body",
  "description",
  "canonical",
  "noindex",
  "notranslate",
  "hreflang-head-sitemap",
  "hreflang-self",
  "hreflang-x-default",
  "hreflang-code",
  "hreflang-target",
  "hreflang-reciprocal",
  "hreflang-header",
  "hreflang-private",
  "og",
  "og-image",
  "og-image-size",
  "twitter",
  "locale-head",
  "html-lang",
  "vary-locale",
  "json-ld",
  "json-ld-vocabulary",
  "json-ld-required",
  "json-ld-ref",
  "json-ld-banned",
  "json-ld-date",
  "sameas-allowlist",
  "repo-identity",
  "h1",
  "browser",
  "link-broken",
  "private-page-indexable",
];

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/* ------------------------------------------------------------------ */
/* Reading HTML without a parser                                        */
/* ------------------------------------------------------------------ */

const ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function decodeEntities(text) {
  return String(text).replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") {
      const code =
        e[1].toLowerCase() === "x"
          ? Number.parseInt(e.slice(2), 16)
          : Number.parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** The attributes of one tag, names lowercased, values decoded. */
export function attributesOf(tag) {
  const attrs = {};
  const re =
    /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  for (const m of tag.matchAll(re)) {
    attrs[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return attrs;
}

/** Whether the character after a tag name ends the name. */
function endsTagName(ch) {
  return ch === undefined || /[\s/>]/.test(ch);
}

/**
 * The document with every <tag> element cut out, the way a browser's parser
 * ends one: at the first </tag, whatever sits between the name and its ">",
 * or at the end of the input when it is never closed.
 */
function withoutElement(html, tag) {
  const lower = html.toLowerCase();
  const open = `<${tag}`;
  const close = `</${tag}`;
  let out = "";
  let i = 0;
  for (;;) {
    const start = lower.indexOf(open, i);
    if (start === -1) return out + html.slice(i);
    if (!endsTagName(lower[start + open.length])) {
      out += html.slice(i, start + 1);
      i = start + 1;
      continue;
    }
    out += html.slice(i, start);
    let end = lower.indexOf(close, start + open.length);
    while (end !== -1 && !endsTagName(lower[end + close.length])) {
      end = lower.indexOf(close, end + 1);
    }
    if (end === -1) return out;
    const gt = lower.indexOf(">", end);
    if (gt === -1) return out;
    i = gt + 1;
  }
}

// Repeated until nothing changes, so a tag split around another one cannot
// survive a single pass.
function withoutScriptsAndStyles(html) {
  let out = html;
  let previous;
  do {
    previous = out;
    out = withoutElement(withoutElement(out, "script"), "style");
  } while (out !== previous);
  return out;
}

/** What the checks need from one HTML document. */
export function parsePage(html) {
  const headEnd = html.search(/<\/head\s*>/i);
  const head = headEnd === -1 ? "" : html.slice(0, headEnd);
  const body = headEnd === -1 ? html : html.slice(headEnd);
  const headText = withoutScriptsAndStyles(head);
  const bodyText = withoutScriptsAndStyles(body);
  // An <svg> may carry its own <title> for screen readers; that is not the
  // document's title streaming into the body.
  const bodyNoSvg = bodyText.replace(/<svg\b[\s\S]*?<\/svg\s*>/gi, "");

  const titles = (text) =>
    [...text.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/gi)].map((m) =>
      decodeEntities(m[1]).trim(),
    );
  const metas = (text) =>
    [...text.matchAll(/<meta\b[^>]*>/gi)].map((m) => attributesOf(m[0]));
  const links = (text) =>
    [...text.matchAll(/<link\b[^>]*>/gi)].map((m) => attributesOf(m[0]));

  const meta = (list, key) =>
    list.filter((a) =>
      [a.name, a.property].some((v) => (v ?? "").toLowerCase() === key),
    );
  const headMetas = metas(headText);
  const bodyMetas = metas(bodyText);

  const canonicalOf = (list) =>
    list
      .filter((a) =>
        (a.rel ?? "").toLowerCase().split(/\s+/).includes("canonical"),
      )
      .map((a) => a.href ?? "");
  const hreflangOf = (list) =>
    list
      .filter(
        (a) =>
          (a.rel ?? "").toLowerCase().split(/\s+/).includes("alternate") &&
          a.hreflang !== undefined,
      )
      .map((a) => ({ hreflang: a.hreflang, href: a.href ?? "" }));

  // Every og: and twitter: tag in the head, name or property, by key.
  const tags = {};
  for (const a of headMetas) {
    const key = (a.property ?? a.name ?? "").toLowerCase();
    if (key.startsWith("og:") || key.startsWith("twitter:")) {
      (tags[key] ??= []).push(a.content ?? "");
    }
  }

  const jsonLd = [
    ...html.matchAll(
      /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi,
    ),
  ].map((m) => m[1]);

  const anchors = [...bodyText.matchAll(/<a\b[^>]*>/gi)]
    .map((m) => attributesOf(m[0]).href)
    .filter((href) => typeof href === "string" && href !== "");

  const htmlTag = /<html\b[^>]*>/i.exec(html)?.[0];

  return {
    titlesInHead: titles(headText),
    titlesInBody: titles(bodyNoSvg),
    descriptions: meta(headMetas, "description").map((a) => a.content ?? ""),
    descriptionsInBody: meta(bodyMetas, "description").length,
    canonicalsInHead: canonicalOf(links(headText)),
    canonicalsInBody: canonicalOf(links(bodyText)).length,
    bodyCanonicals: canonicalOf(links(bodyText)),
    hreflangs: hreflangOf(links(headText)),
    hreflangsInBody: hreflangOf(links(bodyText)).length,
    htmlLang: htmlTag ? (attributesOf(htmlTag).lang ?? null) : null,
    robots: meta(headMetas, "robots")
      .map((a) => (a.content ?? "").toLowerCase())
      .join(","),
    // robots and googlebot together: the meta tags a crawler obeys.
    directives: [...meta(headMetas, "robots"), ...meta(headMetas, "googlebot")]
      .map((a) => (a.content ?? "").toLowerCase())
      .join(","),
    og: Object.fromEntries(
      ["og:title", "og:description", "og:image", "og:url"].map((k) => [
        k,
        meta(headMetas, k)
          .map((a) => a.content ?? "")
          .filter((v) => v !== ""),
      ]),
    ),
    tags,
    twitterCard: meta(headMetas, "twitter:card").map((a) => a.content ?? ""),
    jsonLd,
    h1Count: [...bodyText.matchAll(/<h1[\s>]/gi)].length,
    anchors,
    hrefs: [...html.matchAll(/\shref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map(
      (m) => decodeEntities(m[1] ?? m[2] ?? ""),
    ),
  };
}

/**
 * Whether two absolute URLs name the same resource, as a crawler parses them:
 * an origin with no path is its root, so https://x and https://x/ match. Any
 * other difference, a trailing slash on a deeper path included, does not.
 */
export function sameUrl(a, b) {
  try {
    return new URL(a).href === new URL(b).href;
  } catch {
    return false;
  }
}

function stringsIn(value, out = []) {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) stringsIn(v, out);
  else if (value && typeof value === "object") {
    for (const v of Object.values(value)) stringsIn(v, out);
  }
  return out;
}

const noSlash = (url) => url.replace(/\/+$/, "");

/* ------------------------------------------------------------------ */
/* robots.txt and the sitemap                                           */
/* ------------------------------------------------------------------ */

/** The rules of the `*` group, and every Sitemap: line. */
export function parseRobots(text) {
  const groups = [];
  const sitemaps = [];
  let current = null;
  let lastWasAgent = false;
  for (const raw of text.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.replace(/#.*$/, "").trim();
    if (line === "") continue;
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === "sitemap") {
      sitemaps.push(value);
    } else if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    } else if ((key === "disallow" || key === "allow") && current) {
      current.rules.push({ allow: key === "allow", path: value });
    }
    lastWasAgent = false;
  }
  const star = groups
    .filter((g) => g.agents.includes("*"))
    .flatMap((g) => g.rules);
  return { star, sitemaps };
}

function ruleMatches(rulePath, urlPath) {
  if (rulePath === "") return false;
  const pattern = rulePath
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\\\$$/, "$");
  return new RegExp(`^${pattern}`).test(urlPath);
}

/** Longest matching rule wins, Allow on a tie, as crawlers read it. */
export function robotsAllows(star, urlPath) {
  let best = null;
  for (const rule of star) {
    if (!ruleMatches(rule.path, urlPath)) continue;
    if (
      !best ||
      rule.path.length > best.path.length ||
      (rule.path.length === best.path.length && rule.allow)
    ) {
      best = rule;
    }
  }
  return best ? best.allow : true;
}

/**
 * What the page checks need from a sitemap, read leniently so one malformed
 * entry does not hide the rest: each url's loc, lastmod and xhtml:link pairs,
 * and the prolog (the declaration and every processing instruction). Whether
 * the document is valid is sitemap-grammar.mjs's question, not this one's.
 */
export function parseSitemap(xml) {
  const root = /<urlset\b/i.exec(xml);
  const before = root ? xml.slice(0, root.index) : "";
  const prolog = {
    declaration: /^\s*<\?xml\b[^?]*\?>/i.exec(before)?.[0] ?? null,
    instructions: [...before.matchAll(/<\?([\w.:-]+)\s*([^?]*)\?>/g)]
      .filter((m) => m[1].toLowerCase() !== "xml")
      .map((m) => ({ target: m[1], data: m[2].trim() })),
  };
  if (/<sitemapindex\b/i.test(xml)) return { index: true, urls: [], prolog };
  const urls = [...xml.matchAll(/<url\b[^>]*>([\s\S]*?)<\/url\s*>/gi)].map(
    (m) => ({
      loc: decodeEntities(
        /<loc\b[^>]*>([\s\S]*?)<\/loc\s*>/i.exec(m[1])?.[1] ?? "",
      ).trim(),
      lastmod: /<lastmod\b[^>]*>([\s\S]*?)<\/lastmod\s*>/i
        .exec(m[1])?.[1]
        ?.trim(),
      links: [...m[1].matchAll(/<xhtml:link\b[^>]*>/gi)].map((l) => {
        const a = attributesOf(l[0]);
        return { rel: a.rel, hreflang: a.hreflang ?? "", href: a.href ?? "" };
      }),
    }),
  );
  return { index: false, urls, hasUrlset: Boolean(root), prolog };
}

/** A set of hreflang pairs as one comparable string: codes lowercased, URLs normalised, order ignored. */
export function hreflangKey(pairs) {
  return pairs
    .map((p) => `${p.hreflang.toLowerCase()} ${normalUrl(p.href)}`)
    .sort()
    .join("\n");
}

const ISO_639_1 = new Set(
  "aa ab ae af ak am an ar as av ay az ba be bg bh bi bm bn bo br bs ca ce ch co cr cs cu cv cy da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or os pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo za zh zu".split(
    " ",
  ),
);
const ISO_3166_1 = new Set(
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW".split(
    " ",
  ),
);

/** x-default, or an ISO 639-1 language with an optional ISO 3166-1 region: es, pt-BR. Not pt_BR, not jp. */
export function validHreflangCode(code) {
  if (code === "x-default") return true;
  const m = /^([a-z]{2})(?:-([A-Z]{2}))?$/.exec(code);
  return Boolean(m && ISO_639_1.has(m[1]) && (!m[2] || ISO_3166_1.has(m[2])));
}

/* ------------------------------------------------------------------ */
/* Images                                                               */
/* ------------------------------------------------------------------ */

/** The format and pixel size an image's own header gives: a PNG's IHDR or a JPEG's SOF. */
export function imageInfo(bytes) {
  const b = Buffer.from(bytes);
  if (
    b.length >= 24 &&
    b.readUInt32BE(0) === 0x89504e47 &&
    b.readUInt32BE(4) === 0x0d0a1a0a &&
    b.toString("latin1", 12, 16) === "IHDR"
  ) {
    return {
      format: "png",
      width: b.readUInt32BE(16),
      height: b.readUInt32BE(20),
    };
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = b[i + 1];
      if (marker === 0xff) {
        i++;
        continue;
      }
      // Stand-alone markers carry no length.
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
        i += 2;
        continue;
      }
      const sof =
        marker >= 0xc0 &&
        marker <= 0xcf &&
        ![0xc4, 0xc8, 0xcc].includes(marker);
      if (sof) {
        return {
          format: "jpeg",
          height: b.readUInt16BE(i + 5),
          width: b.readUInt16BE(i + 7),
        };
      }
      i += 2 + b.readUInt16BE(i + 2);
    }
    return { format: "jpeg", width: 0, height: 0 };
  }
  return { format: "unknown", width: 0, height: 0 };
}

/* ------------------------------------------------------------------ */
/* Content-Security-Policy, as a stylesheet is checked against it       */
/* ------------------------------------------------------------------ */

function sourceMatches(token, origins) {
  const t = token.toLowerCase();
  if (t === "'self'" || t === "*") return true;
  if (/^[a-z][a-z0-9+.-]*:$/.test(t)) {
    return origins.some(
      (o) => o.protocol === t || (t === "http:" && o.protocol === "https:"),
    );
  }
  const m =
    /^(?:([a-z][a-z0-9+.-]*):\/\/)?(\*\.)?([a-z0-9.[\]:-]+?|\*)(?::(\d+|\*))?(?:\/.*)?$/.exec(
      t,
    );
  if (!m) return false;
  const [, scheme, wildcard, host, port] = m;
  return origins.some((o) => {
    if (
      scheme &&
      o.protocol !== `${scheme}:` &&
      !(scheme === "http" && o.protocol === "https:")
    ) {
      return false;
    }
    const hostname = o.hostname.toLowerCase();
    const hostOk = wildcard
      ? hostname.endsWith(`.${host}`)
      : host === "*" || hostname === host;
    return hostOk && (port === "*" || (port ?? "") === o.port);
  });
}

/**
 * Why the enforced Content-Security-Policy on the sitemap keeps a browser from
 * applying a stylesheet from the page's own origin, or null when it does not.
 * Read the way CSP3 picks the directive for a stylesheet: style-src-elem, then
 * style-src, then default-src, and every enforced policy has to allow it. Pass
 * only Content-Security-Policy: a report-only policy never blocks anything.
 */
export function stylesheetBlockedByCsp(header, origins) {
  const parsed = origins.map((o) => new URL(o));
  for (const policy of String(header ?? "").split(",")) {
    const directives = new Map();
    for (const part of policy.split(";")) {
      const [name, ...tokens] = part.trim().split(/\s+/);
      if (name && !directives.has(name.toLowerCase())) {
        directives.set(name.toLowerCase(), tokens);
      }
    }
    const name = ["style-src-elem", "style-src", "default-src"].find((n) =>
      directives.has(n),
    );
    if (!name) continue;
    const tokens = directives.get(name);
    if (tokens.some((t) => t.toLowerCase() === "'none'")) {
      return `${name} holds 'none'.`;
    }
    if (!tokens.some((t) => sourceMatches(t, parsed))) {
      return `${name} does not allow a stylesheet from the page's own origin ('self' or the origin itself).`;
    }
  }
  return null;
}

/** The @namespace statement for xhtml, and whether it comes before the first rule. */
export function stylesheetDeclaresXhtml(css) {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const ns =
    /@namespace\s+xhtml\s+(?:url\(\s*["']?http:\/\/www\.w3\.org\/1999\/xhtml["']?\s*\)|["']http:\/\/www\.w3\.org\/1999\/xhtml["'])\s*;/i.exec(
      stripped,
    );
  if (!ns) return false;
  const firstRule = stripped.indexOf("{");
  return firstRule === -1 || ns.index < firstRule;
}

/** Repository URLs naming VulnRadar under an owner other than VulnRadar. */
export function foreignRepos(text) {
  const out = [];
  for (const m of String(text).matchAll(
    /github\.com[/:]+([A-Za-z0-9_.-]+)\/(vulnradar(?:\.dev)?)(?![\w-])/gi,
  )) {
    if (m[1].toLowerCase() !== "vulnradar") out.push(m[0]);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* The check                                                            */
/* ------------------------------------------------------------------ */

/** Runs `fn` over `items` with at most `limit` in flight. */
async function pool(items, limit, fn) {
  let next = 0;
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (next < items.length) {
        const item = items[next++];
        await fn(item);
      }
    },
  );
  await Promise.all(workers);
}

export function baseOriginOf(base) {
  const url = new URL(base);
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error(`--base must be http or https: ${base}`);
  }
  if (!LOOPBACK.has(url.hostname)) {
    throw new Error(
      `--base must be a loopback address (localhost, 127.0.0.1 or [::1]), not ${url.hostname}: these checks only ever run against the app the job booted.`,
    );
  }
  return url.origin;
}

/** The committed list of verified profiles: .github/site-checks/same-as.json. */
export function readSameAs(
  file = new URL("../../../.github/site-checks/same-as.json", import.meta.url),
) {
  return JSON.parse(readFileSync(file, "utf8"));
}

/** The URLs of a same-as.json list, whose entries are strings or {url, evidence}. */
const entryUrls = (list = []) =>
  list.map((e) => (typeof e === "string" ? e : e.url));

const mediaType = (value) =>
  String(value ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();

/** A JSON-LD block in a form two renders of the same data share. */
function canonicalJson(block) {
  try {
    return JSON.stringify(JSON.parse(block));
  } catch {
    return block.trim();
  }
}

/** What a crawler reads of a page's head, field by field, for comparing two requests. */
function headSignature(page) {
  return {
    title: page.titlesInHead.join(" | "),
    description: page.descriptions.join(" | "),
    canonical: page.canonicalsInHead.join(" | "),
    robots: page.robots,
    "hreflang set": hreflangKey(page.hreflangs),
    "og and twitter tags": Object.entries(page.tags)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => `${k}=${v.join(" | ")}`)
      .join("\n"),
    "JSON-LD": page.jsonLd.map(canonicalJson).join("\n"),
  };
}

/**
 * Runs every check. Returns the findings (page, rule, message) and counts;
 * judging them against the baseline is `judge`. `sameAs` is the parsed
 * same-as.json, `now` is when a lastmod is judged a future date.
 */
export async function checkSite({
  base,
  concurrency = 6,
  fetchImpl = fetch,
  sameAs = readSameAs(),
  now = new Date(),
}) {
  const baseOrigin = baseOriginOf(base);
  const findings = [];
  const seen = new Set();
  const add = (page, rule, message) => {
    const key = JSON.stringify([page, rule]);
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({ page, rule, message });
  };
  /** Files each problem under its rule, one finding per rule per page. */
  const addAll = (page, problems) => {
    const byRule = new Map();
    for (const p of problems) {
      byRule.set(p.rule, [...(byRule.get(p.rule) ?? []), p.message]);
    }
    for (const [rule, messages] of byRule) {
      const more =
        messages.length > 3 ? ` (and ${messages.length - 3} more)` : "";
      add(page, rule, `${messages.slice(0, 3).join(" ")}${more}`);
    }
  };

  /** The one place a request is made: nothing off --base gets through. */
  async function request(
    url,
    { method = "GET", ua = BROWSER_UA, headers = {} } = {},
  ) {
    const target = new URL(url);
    if (target.origin !== baseOrigin) {
      throw new Error(`refused: ${target.origin} is not ${baseOrigin}`);
    }
    const send = () =>
      fetchImpl(target, {
        method,
        redirect: "manual",
        // X-Forwarded-Proto: https, as the TLS terminator the image runs
        // behind sends. Without it the app answers plain HTTP with a redirect
        // to https, and every page would read as a 301.
        headers: {
          "user-agent": ua,
          accept: "text/html,application/xml,*/*",
          "x-forwarded-proto": "https",
          ...headers,
        },
        signal: AbortSignal.timeout(30_000),
      });
    // Every request here is an idempotent read, and a keep-alive socket the
    // server closed a moment ago fails the first attempt and not the second.
    try {
      return await send();
    } catch {
      return send();
    }
  }

  async function text(url, options) {
    const res = await request(url, options);
    return { res, body: await res.text() };
  }

  const repoFindings = (page, texts) => {
    const hits = [...new Set(texts.flatMap(foreignRepos))];
    if (hits.length > 0) {
      add(
        page,
        "repo-identity",
        `Names a GitHub repository called VulnRadar under another owner: ${hits.slice(0, 3).join(", ")}.`,
      );
    }
  };

  /* robots.txt */
  let star = [];
  let robotsSitemaps = null;
  try {
    const { res, body } = await text(`${baseOrigin}/robots.txt`);
    if (res.status !== 200) {
      add("/robots.txt", "robots-status", `robots.txt answered ${res.status}.`);
    } else {
      const robots = parseRobots(body);
      star = robots.star;
      robotsSitemaps = robots.sitemaps;
      repoFindings("/robots.txt", [body]);
      if (star.some((r) => !r.allow && r.path === "/")) {
        add(
          "/robots.txt",
          "robots-disallow-all",
          "robots.txt disallows / for every crawler.",
        );
      }
    }
  } catch (error) {
    add(
      "/robots.txt",
      "robots-status",
      `robots.txt could not be read: ${error.message}`,
    );
  }

  /* llms.txt and llms-full.txt: read for one rule, a missing file is not this check's concern */
  for (const file of ["/llms.txt", "/llms-full.txt"]) {
    try {
      const { res, body } = await text(`${baseOrigin}${file}`);
      if (res.status === 200) repoFindings(file, [body]);
    } catch {
      // Not served, or not readable: the pages that link to it report that.
    }
  }

  /* sitemap.xml */
  let entries = [];
  let siteOrigin = baseOrigin;
  let sitemapHeaders = null;
  try {
    const { res, body } = await text(`${baseOrigin}/sitemap.xml`);
    if (res.status !== 200) {
      add(
        "/sitemap.xml",
        "sitemap-status",
        `sitemap.xml answered ${res.status}.`,
      );
    } else {
      sitemapHeaders = res.headers;
      addAll("/sitemap.xml", validateSitemap(body, { now }).problems);
      const sitemap = parseSitemap(body);
      if (sitemap.index || !sitemap.hasUrlset) {
        add(
          "/sitemap.xml",
          "sitemap-format",
          "sitemap.xml is not a <urlset> document.",
        );
      }
      const locs = new Set();
      for (const { loc, lastmod, links } of sitemap.urls) {
        let url;
        try {
          url = new URL(loc);
        } catch {
          add(
            "/sitemap.xml",
            "sitemap-format",
            `A <loc> is not a URL: ${loc.slice(0, 80)}`,
          );
          continue;
        }
        if (entries.length === 0) siteOrigin = url.origin;
        if (url.origin !== siteOrigin) {
          add(
            "/sitemap.xml",
            "sitemap-origin",
            `${loc} is not on ${siteOrigin}, the origin of the first entry.`,
          );
          continue;
        }
        if (locs.has(loc)) {
          add(
            "/sitemap.xml",
            "sitemap-duplicate",
            `${loc} is listed more than once.`,
          );
          continue;
        }
        locs.add(loc);
        entries.push({ loc, path: url.pathname + url.search, lastmod, links });
      }
      if (entries.length === 0) {
        add("/sitemap.xml", "sitemap-format", "sitemap.xml lists no pages.");
      }
    }
  } catch (error) {
    add(
      "/sitemap.xml",
      "sitemap-status",
      `sitemap.xml could not be read: ${error.message}`,
    );
  }

  if (robotsSitemaps) {
    const expected = `${siteOrigin}/sitemap.xml`;
    if (robotsSitemaps.length === 0) {
      add(
        "/robots.txt",
        "robots-sitemap-line",
        "robots.txt has no Sitemap: line.",
      );
    } else if (robotsSitemaps.some((line) => line !== expected)) {
      add(
        "/robots.txt",
        "robots-sitemap-line",
        `A Sitemap: line is ${robotsSitemaps.find((l) => l !== expected).slice(0, 100)}, expected ${expected}.`,
      );
    }
  }

  /* the stylesheet the sitemap names, and the policy that governs it */
  if (sitemapHeaders) {
    try {
      const { res, body } = await text(`${baseOrigin}/sitemap.css`);
      const problems = [];
      if (res.status !== 200) {
        problems.push(
          `/sitemap.css answered ${res.status}${res.status >= 300 && res.status < 400 ? ` to ${res.headers.get("location") ?? "somewhere"}` : ""}, expected 200 with no redirect.`,
        );
      } else {
        const type = mediaType(res.headers.get("content-type"));
        if (type !== "text/css") {
          problems.push(
            `Content-Type is ${type || "missing"}, expected text/css.`,
          );
        }
        if (
          (res.headers.get("x-content-type-options") ?? "").toLowerCase() !==
          "nosniff"
        ) {
          problems.push("X-Content-Type-Options: nosniff is missing.");
        }
        if (!stylesheetDeclaresXhtml(body)) {
          problems.push(
            "The xhtml @namespace statement is missing or comes after the first style rule.",
          );
        }
      }
      if (problems.length > 0)
        add("/sitemap.css", "sitemap-css", problems.join(" "));
    } catch (error) {
      add(
        "/sitemap.css",
        "sitemap-css",
        `/sitemap.css could not be read: ${error.message}`,
      );
    }
    // The policy sent with /sitemap.xml governs the stylesheet it loads.
    const blocked = stylesheetBlockedByCsp(
      sitemapHeaders.get("content-security-policy"),
      [siteOrigin, baseOrigin],
    );
    if (blocked) add("/sitemap.xml", "sitemap-css-csp", blocked);
  }

  for (const { path } of entries) {
    if (!robotsAllows(star, path)) {
      add(
        path,
        "robots-disallows-sitemap-url",
        `robots.txt disallows ${path}, which the sitemap lists.`,
      );
    }
  }

  /* pages */
  const pageTitles = new Map();
  const headSets = new Map();
  const cardTags = new Map();
  const images = new Map();
  const linkTargets = new Map();
  const locSet = new Set(entries.map((e) => normalUrl(e.loc)));
  // One category page and one check page stand for the ~800 generated ones:
  // between them they cover every page family the static group serves.
  const sample = [
    entries.find((e) => e.path.startsWith("/checks/category/")),
    entries.find((e) => /^\/checks\/(?!category(?:\/|$))[^/?]+/.test(e.path)),
  ]
    .filter(Boolean)
    .map((e) => e.path);
  const secondFetch = new Set(
    entries
      .filter((e) => !e.path.startsWith(GENERATED_PREFIX))
      .map((e) => e.path)
      .concat(sample),
  );
  const localeRequests = [
    ...SITE_LOCALES.filter((l) => l !== DEFAULT_SITE_LOCALE).map((l) => ({
      label: `Cookie: ${LOCALE_COOKIE}=${l}`,
      headers: { cookie: `${LOCALE_COOKIE}=${l}` },
    })),
    ...ACCEPT_LANGUAGE_SAMPLE.map((l) => ({
      label: `Accept-Language: ${l} and no cookie`,
      headers: { "accept-language": l },
    })),
  ];

  /** An image through --base, once per URL: its status, type, size and the size its header gives. */
  function fetchImage(url) {
    if (!images.has(url)) {
      images.set(
        url,
        (async () => {
          try {
            const res = await request(url);
            const bytes = new Uint8Array(await res.arrayBuffer());
            return {
              status: res.status,
              type: res.headers.get("content-type") ?? "",
              size: bytes.length,
              info: imageInfo(bytes),
            };
          } catch (error) {
            return {
              status: 0,
              type: error.message,
              size: 0,
              info: { format: "unknown", width: 0, height: 0 },
            };
          }
        })(),
      );
    }
    return images.get(url);
  }

  /** An absolute URL on the site, as the address --base answers at, or null. */
  function onSiteUrl(value) {
    if (!/^https?:[/][/]/i.test(value)) return null;
    try {
      const parsed = new URL(value);
      if (parsed.origin !== siteOrigin && parsed.origin !== baseOrigin)
        return null;
      return `${baseOrigin}${parsed.pathname}${parsed.search}`;
    } catch {
      return null;
    }
  }

  async function checkCard(path, loc, page) {
    const first = (key) => page.tags[key]?.[0];
    const og = [];
    for (const key of [
      "og:title",
      "og:description",
      "og:url",
      "og:type",
      "og:site_name",
      "og:image",
      "og:image:width",
      "og:image:height",
      "og:image:type",
      "og:image:alt",
    ]) {
      if (!first(key)) og.push(`${key} is missing.`);
    }
    if (
      first("og:title") &&
      page.titlesInHead[0] !== undefined &&
      first("og:title") !== page.titlesInHead[0]
    ) {
      og.push("og:title differs from the <title>.");
    }
    if (
      first("og:description") &&
      page.descriptions[0] !== undefined &&
      first("og:description") !== page.descriptions[0]
    ) {
      og.push("og:description differs from the meta description.");
    }
    if (
      first("og:url") &&
      page.canonicalsInHead[0] &&
      !sameUrl(first("og:url"), page.canonicalsInHead[0])
    ) {
      og.push("og:url differs from the canonical.");
    }
    if (
      first("og:type") &&
      !["website", "article"].includes(first("og:type"))
    ) {
      og.push(
        `og:type is ${first("og:type").slice(0, 30)}, expected website or article.`,
      );
    }
    if (first("og:locale") !== "en_US") {
      og.push(
        `og:locale is ${first("og:locale") ?? "missing"}, expected en_US.`,
      );
    }
    if (page.tags["og:locale:alternate"]?.length) {
      og.push(
        "og:locale:alternate is present, and no other language has a URL.",
      );
    }
    if (og.length > 0) add(path, "og", og.join(" "));

    const image = first("og:image");
    if (image) {
      const imageUrl = onSiteUrl(image);
      if (!imageUrl) {
        add(
          path,
          "og-image",
          `og:image ${image.slice(0, 80)} is not an absolute URL on the site.`,
        );
      } else {
        const img = await fetchImage(imageUrl);
        const declared = mediaType(first("og:image:type"));
        const actual = mediaType(img.type);
        const typeOk = declared
          ? actual === declared
          : /^image[/]/.test(actual);
        if (img.status !== 200 || !typeOk) {
          add(
            path,
            "og-image",
            `og:image ${new URL(imageUrl).pathname} answered ${img.status || "no response"} (${img.type.slice(0, 40)}), expected 200 and ${declared || "image/*"}.`,
          );
        } else if (img.size > OG_IMAGE_MAX_BYTES) {
          add(
            path,
            "og-image",
            `og:image is ${img.size} bytes, over ${OG_IMAGE_MAX_BYTES}.`,
          );
        }
        if (img.status === 200) {
          const size = [];
          const { format, width, height } = img.info;
          const wanted = { "image/png": "png", "image/jpeg": "jpeg" }[declared];
          if (format === "unknown")
            size.push("The image is neither a PNG nor a JPEG.");
          if (format !== "unknown" && wanted && format !== wanted) {
            size.push(
              `og:image:type says ${declared} but the file is a ${format}.`,
            );
          }
          if (format !== "unknown") {
            const w = first("og:image:width");
            const h = first("og:image:height");
            if (String(width) !== w || String(height) !== h) {
              size.push(
                `The image is ${width} by ${height}, og:image:width and og:image:height say ${w ?? "nothing"} by ${h ?? "nothing"}.`,
              );
            }
            if (width !== OG_IMAGE_WIDTH || height !== OG_IMAGE_HEIGHT) {
              size.push(
                `The image is ${width} by ${height}, expected ${OG_IMAGE_WIDTH} by ${OG_IMAGE_HEIGHT}.`,
              );
            }
          }
          if (size.length > 0) add(path, "og-image-size", size.join(" "));
        }
      }
    }

    const tw = [];
    if (first("twitter:card") !== "summary_large_image") {
      tw.push(
        `twitter:card is ${first("twitter:card") ?? "missing"}, expected summary_large_image.`,
      );
    }
    for (const key of ["title", "description", "image", "image:alt"]) {
      if (first(`twitter:${key}`) !== first(`og:${key}`)) {
        tw.push(`twitter:${key} differs from og:${key}.`);
      }
    }
    if ([...(first("twitter:image:alt") ?? "")].length > 420) {
      tw.push("twitter:image:alt is over 420 characters.");
    }
    const site = first("twitter:site");
    if (!site || !/^@\w{1,15}$/.test(site)) {
      tw.push(`twitter:site is ${site ?? "missing"}, expected an @handle.`);
    }
    if (tw.length > 0) add(path, "twitter", tw.join(" "));
    cardTags.set(path, { siteName: first("og:site_name"), twitterSite: site });
  }

  async function checkStructuredData(path, loc, entry, page, res) {
    if (page.jsonLd.length === 0) {
      add(path, "json-ld", "No JSON-LD.");
      return;
    }
    const strings = [];
    const blocks = [];
    let parsed = true;
    for (const block of page.jsonLd) {
      try {
        const value = JSON.parse(block);
        blocks.push(value);
        stringsIn(value, strings);
      } catch {
        parsed = false;
      }
    }
    if (!parsed) {
      add(path, "json-ld", "A JSON-LD block does not parse.");
      return;
    }
    if (!strings.some((s) => noSlash(s) === noSlash(loc))) {
      add(path, "json-ld", `No JSON-LD value names the page's own URL ${loc}.`);
    }
    repoFindings(path, strings);

    const { problems, organization, software } = checkJsonLd({
      blocks,
      siteOrigin,
      isHome: path === "/",
      locs: locSet,
      lastmod: entry.lastmod,
    });
    addAll(path, problems);

    if (organization) {
      const logo = urlOf(organization.logo);
      const logoUrl = logo ? onSiteUrl(logo) : null;
      if (!logoUrl) {
        add(
          path,
          "json-ld-required",
          `The Organization logo ${String(logo).slice(0, 80)} is not an absolute URL on the site.`,
        );
      } else {
        const img = await fetchImage(logoUrl);
        const { format, width, height } = img.info;
        if (
          img.status !== 200 ||
          mediaType(img.type) !== "image/png" ||
          format !== "png" ||
          width < LOGO_MIN ||
          height < LOGO_MIN
        ) {
          add(
            path,
            "json-ld-required",
            `The Organization logo answered ${img.status || "no response"} (${img.type.slice(0, 30)}, ${width} by ${height}), expected 200 image/png of at least ${LOGO_MIN} by ${LOGO_MIN}.`,
          );
        }
      }
      const listed = [organization.sameAs]
        .flat()
        .filter((s) => typeof s === "string");
      const wanted = entryUrls(sameAs.organization);
      if ([...listed].sort().join("\n") !== [...wanted].sort().join("\n")) {
        add(
          path,
          "sameas-allowlist",
          `The Organization sameAs is ${listed.length === 0 ? "empty" : listed.join(", ").slice(0, 200)}, which differs from .github/site-checks/same-as.json.`,
        );
      }
    }
    if (path === "/docs/extension") {
      const node =
        software.find((n) => n.installUrl !== undefined) ??
        software.find((n) => String(n["@id"] ?? "").endsWith("#extension"));
      const wanted = entryUrls(sameAs.extension);
      const listed = node
        ? [node.sameAs].flat().filter((s) => typeof s === "string")
        : [];
      if (
        !node ||
        !wanted.includes(node.installUrl) ||
        [...listed].sort().join("\n") !== [...wanted].sort().join("\n")
      ) {
        add(
          path,
          "sameas-allowlist",
          "The extension's SoftwareApplication node is missing or its sameAs and installUrl differ from .github/site-checks/same-as.json.",
        );
      }
    }
    const notYet = entryUrls(sameAs.notYet).map(noSlash);
    const premature = strings.find((s) => notYet.includes(noSlash(s)));
    if (premature) {
      add(
        path,
        "sameas-allowlist",
        `${premature.slice(0, 100)} is on the not-yet list in same-as.json.`,
      );
    }
  }

  function checkHreflang(path, loc, entry, page, res) {
    const head = page.hreflangs;
    const problems = [];
    if (hreflangKey(head) !== hreflangKey(entry.links)) {
      add(
        path,
        "hreflang-head-sitemap",
        "The hreflang set in the head and the one in the sitemap differ in codes or URLs.",
      );
    }
    if (
      !head.some(
        (h) => h.hreflang.toLowerCase() !== "x-default" && sameUrl(h.href, loc),
      )
    ) {
      add(
        path,
        "hreflang-self",
        "The hreflang set does not list the page's own URL under a language code.",
      );
    }
    if (head.filter((h) => h.hreflang === "x-default").length !== 1) {
      add(
        path,
        "hreflang-x-default",
        `${head.filter((h) => h.hreflang === "x-default").length} x-default entries, expected exactly 1.`,
      );
    }
    for (const h of head) {
      if (!validHreflangCode(h.hreflang)) problems.push(h.hreflang);
    }
    if (problems.length > 0) {
      add(
        path,
        "hreflang-code",
        `${problems.slice(0, 3).join(", ")} is neither x-default nor an ISO 639-1 language with an optional ISO 3166-1 region.`,
      );
    }
    const strays = head.filter((h) => !locSet.has(normalUrl(h.href)));
    if (strays.length > 0) {
      add(
        path,
        "hreflang-target",
        `${strays[0].href.slice(0, 100)} is not a loc of this sitemap.`,
      );
    }
    if (/hreflang\s*=/i.test(res.headers.get("link") ?? "")) {
      add(
        path,
        "hreflang-header",
        "A Link response header carries hreflang, a third copy of the set that would drift.",
      );
    }
    headSets.set(path, head);
  }

  async function checkPage(entry) {
    const { loc, path } = entry;
    const pageUrl = `${baseOrigin}${path}`;
    let res;
    let body;
    try {
      ({ res, body } = await text(pageUrl, { ua: GOOGLEBOT_UA }));
    } catch (error) {
      add(path, "status", `The request failed: ${error.message}`);
      return;
    }
    if (res.status !== 200) {
      add(
        path,
        "status",
        `The page answered ${res.status}${res.status >= 300 && res.status < 400 ? ` to ${res.headers.get("location") ?? "somewhere"}` : ""}; a sitemap URL has to answer 200.`,
      );
      return;
    }
    const page = parsePage(body);

    if (page.titlesInHead.length !== 1) {
      add(
        path,
        "title",
        `${page.titlesInHead.length} <title> elements in <head>, expected 1.`,
      );
    } else {
      const title = page.titlesInHead[0];
      if (title === "") add(path, "title", "The <title> is empty.");
      else pageTitles.set(path, title);
    }
    if (
      page.titlesInBody.length > 0 ||
      page.canonicalsInBody > 0 ||
      page.descriptionsInBody > 0 ||
      page.hreflangsInBody > 0
    ) {
      add(
        path,
        "head-metadata-in-body",
        "A title, canonical, description or hreflang link sits after </head>, where a crawler that reads only the head does not see it.",
      );
    }

    if (page.descriptions.length !== 1) {
      add(
        path,
        "description",
        `${page.descriptions.length} meta descriptions, expected 1.`,
      );
    } else {
      const length = [...page.descriptions[0]].length;
      if (length < DESCRIPTION_MIN || length > DESCRIPTION_MAX) {
        add(
          path,
          "description",
          `The description is ${length} characters, expected ${DESCRIPTION_MIN} to ${DESCRIPTION_MAX}.`,
        );
      }
    }

    if (page.canonicalsInHead.length !== 1) {
      add(
        path,
        "canonical",
        `${page.canonicalsInHead.length} canonical links in <head>, expected 1.`,
      );
    } else {
      const canonical = page.canonicalsInHead[0];
      if (!/^https?:[/][/]/i.test(canonical)) {
        add(
          path,
          "canonical",
          `The canonical ${canonical.slice(0, 80)} is not absolute.`,
        );
      } else if (!sameUrl(canonical, loc)) {
        add(
          path,
          "canonical",
          `The canonical is ${canonical.slice(0, 100)}, the sitemap says ${loc}.`,
        );
      }
    }

    if (
      /noindex/.test(page.robots) ||
      /noindex/i.test(res.headers.get("x-robots-tag") ?? "")
    ) {
      add(path, "noindex", "A page the sitemap lists is marked noindex.");
    }
    // Until a page has its own translation, Google's translated results are
    // how a Spanish or Japanese searcher reads it, and this turns them off.
    if (
      /notranslate/.test(page.directives) ||
      /notranslate/i.test(res.headers.get("x-robots-tag") ?? "")
    ) {
      add(
        path,
        "notranslate",
        "A notranslate rule turns off Google's translated results, the way a reader in another language finds the page.",
      );
    }
    repoFindings(path, page.hrefs);

    // The request carries no language, so the page is in the language its own
    // hreflang entry names: English for every page today, and whatever a page
    // with a URL of its own for another language says the day there is one.
    const ownCode =
      page.hreflangs.find(
        (h) => h.hreflang.toLowerCase() !== "x-default" && sameUrl(h.href, loc),
      )?.hreflang ?? DEFAULT_SITE_LOCALE;
    if ((page.htmlLang ?? "").toLowerCase() !== ownCode.toLowerCase()) {
      add(
        path,
        "html-lang",
        `<html lang> is ${page.htmlLang ?? "missing"} for a request with no cookie and no Accept-Language, expected ${ownCode}.`,
      );
    }

    checkHreflang(path, loc, entry, page, res);
    await checkCard(path, loc, page);
    await checkStructuredData(path, loc, entry, page, res);

    if (page.h1Count !== 1)
      add(path, "h1", `${page.h1Count} <h1> elements, expected 1.`);

    for (const href of page.anchors) {
      let target;
      try {
        target = new URL(href, pageUrl);
      } catch {
        continue;
      }
      if (!["http:", "https:"].includes(target.protocol)) continue;
      if (target.origin !== baseOrigin && target.origin !== siteOrigin)
        continue;
      target.hash = "";
      const key = `${target.pathname}${target.search}`;
      if (!linkTargets.has(key)) linkTargets.set(key, path);
    }

    if (secondFetch.has(path)) {
      try {
        const b = await text(pageUrl);
        if (b.res.status !== 200) {
          add(
            path,
            "browser",
            `As a browser the page answered ${b.res.status}.`,
          );
        } else {
          // A browser is not one of next.config's htmlLimitedBots, so Next
          // streams its metadata into <body> and React moves it into the
          // head. Where it sits is the crawler's concern, checked above;
          // here only what it says has to match.
          const bp = parsePage(b.body);
          const title = [...bp.titlesInHead, ...bp.titlesInBody][0];
          const canonical = [...bp.canonicalsInHead, ...bp.bodyCanonicals][0];
          if (
            title !== page.titlesInHead[0] ||
            canonical !== page.canonicalsInHead[0]
          ) {
            add(
              path,
              "browser",
              "A browser is served a different title or canonical than Googlebot.",
            );
          }
        }
      } catch (error) {
        add(
          path,
          "browser",
          `The request as a browser failed: ${error.message}`,
        );
      }

      // The same page as Googlebot in every shipped language. A URL publishes
      // one set of metadata, and a crawler only ever reads the English one.
      const baseline = headSignature(page);
      for (const variant of localeRequests) {
        try {
          const v = await text(pageUrl, {
            ua: GOOGLEBOT_UA,
            headers: variant.headers,
          });
          if (v.res.status !== 200) {
            add(
              path,
              "locale-head",
              `With ${variant.label} the page answered ${v.res.status}.`,
            );
            continue;
          }
          const vp = parsePage(v.body);
          const vs = headSignature(vp);
          const differs = Object.keys(baseline).filter(
            (k) => baseline[k] !== vs[k],
          );
          if (differs.length > 0) {
            add(
              path,
              "locale-head",
              `With ${variant.label} the ${differs.join(", ")} differ from the request with neither: one URL publishes one set of metadata.`,
            );
          }
          if ((vp.htmlLang ?? "") !== (page.htmlLang ?? "")) {
            const vary = (v.res.headers.get("vary") ?? "")
              .toLowerCase()
              .split(",")
              .map((s) => s.trim());
            if (
              !vary.includes("*") &&
              !(vary.includes("cookie") && vary.includes("accept-language"))
            ) {
              add(
                path,
                "vary-locale",
                `<html lang> follows ${variant.label} but Vary does not name both Cookie and Accept-Language, so a shared cache could hand one reader's language to another.`,
              );
            }
          }
        } catch (error) {
          add(
            path,
            "locale-head",
            `The request with ${variant.label} failed: ${error.message}`,
          );
        }
      }
    }
  }

  await pool(entries, concurrency, checkPage);

  // After the pool, in path order, so which page of a pair is the one named
  // does not depend on which request finished first.
  const byTitle = new Map();
  for (const path of [...pageTitles.keys()].sort()) {
    const title = pageTitles.get(path);
    if (!byTitle.has(title)) byTitle.set(title, path);
    else {
      add(
        path,
        "title-unique",
        `The title "${title.slice(0, 60)}" is also the title of ${byTitle.get(title)}.`,
      );
    }
  }

  const cardPaths = [...cardTags.keys()].sort();
  for (const [field, rule, label] of [
    ["siteName", "og", "og:site_name"],
    ["twitterSite", "twitter", "twitter:site"],
  ]) {
    const reference = cardPaths
      .map((p) => cardTags.get(p)[field])
      .find(Boolean);
    for (const path of cardPaths) {
      const value = cardTags.get(path)[field];
      if (value && reference && value !== reference) {
        add(
          path,
          rule,
          `${label} is ${value.slice(0, 40)} here and ${reference.slice(0, 40)} elsewhere.`,
        );
      }
    }
  }

  // Every alternate has to hold the same set, which includes the link back.
  const pathOfLoc = new Map(entries.map((e) => [normalUrl(e.loc), e.path]));
  for (const path of [...headSets.keys()].sort()) {
    const mine = headSets.get(path);
    for (const alternate of mine) {
      const target = pathOfLoc.get(normalUrl(alternate.href));
      if (target === undefined || target === path || !headSets.has(target))
        continue;
      if (hreflangKey(headSets.get(target)) !== hreflangKey(mine)) {
        add(
          path,
          "hreflang-reciprocal",
          `${alternate.hreflang} points at ${target}, whose own hreflang set is not the same, so it does not link back.`,
        );
        break;
      }
    }
  }

  /* links */
  const sitemapPaths = new Set(entries.map((e) => e.path));
  const toCheck = [...linkTargets.entries()].filter(
    ([p]) => !sitemapPaths.has(p),
  );
  await pool(toCheck, concurrency, async ([target, from]) => {
    const url = `${baseOrigin}${target}`;
    try {
      const res = await request(url, { ua: GOOGLEBOT_UA });
      if (res.status === 404 || res.status === 410 || res.status >= 500) {
        await res.body?.cancel();
        add(
          target,
          "link-broken",
          `A link to it answers ${res.status} (linked from ${from}).`,
        );
        return;
      }
      if (
        res.status !== 200 ||
        mediaType(res.headers.get("content-type")) !== "text/html"
      ) {
        await res.body?.cancel();
        return;
      }
      const linked = parsePage(await res.text());
      const itself = `${siteOrigin}${target}`;
      if (
        !/noindex/.test(linked.robots) &&
        !/noindex/i.test(res.headers.get("x-robots-tag") ?? "") &&
        linked.canonicalsInHead.length === 1 &&
        sameUrl(linked.canonicalsInHead[0], itself)
      ) {
        add(
          target,
          "sitemap-missing",
          `It answers 200, is indexable and names itself as canonical, but is not in the sitemap (linked from ${from}).`,
        );
      }
    } catch (error) {
      add(
        target,
        "link-broken",
        `A link to it failed: ${error.message} (linked from ${from}).`,
      );
    }
  });

  /* pages that are never indexable */
  for (const path of PRIVATE_PAGES) {
    if (!robotsAllows(star, path)) {
      add(
        path,
        "robots-blocks-noindex",
        `robots.txt disallows ${path}, so a crawler never reads the noindex it carries.`,
      );
    }
    try {
      const res = await request(`${baseOrigin}${path}`, { ua: GOOGLEBOT_UA });
      let body = "";
      if (res.status === 200) body = await res.text();
      else await res.body?.cancel();
      const parsed = res.status === 200 ? parsePage(body) : null;
      const robots = parsed?.robots ?? "";
      const header = res.headers.get("x-robots-tag") ?? "";
      const hidden =
        res.status >= 300 || /noindex/.test(robots) || /noindex/i.test(header);
      if (!hidden)
        add(
          path,
          "private-page-indexable",
          `${path} answers 200 to a visitor with neither a redirect nor noindex.`,
        );
      if (
        parsed &&
        (parsed.hreflangs.length > 0 || parsed.hreflangsInBody > 0)
      ) {
        add(
          path,
          "hreflang-private",
          `${path} carries hreflang, which only a page that wants indexing in several languages should.`,
        );
      }
    } catch (error) {
      add(
        path,
        "private-page-indexable",
        `${path} could not be read: ${error.message}`,
      );
    }
  }

  return {
    findings,
    pages: entries.length,
    links: toCheck.length,
    siteOrigin,
    baseOrigin,
  };
}

/**
 * Sets the findings against the baseline: what fails is a finding not in the
 * baseline, an entry that matches no finding, and an entry with no reason.
 */
export function judge(findings, baseline) {
  const problems = [];
  const used = new Set();
  const unexpected = [];
  for (const f of findings) {
    const entry = baseline.find((b) => b.page === f.page && b.rule === f.rule);
    if (entry) used.add(entry);
    else unexpected.push(f);
  }
  const stale = [];
  for (const entry of baseline) {
    if (
      typeof entry.page !== "string" ||
      typeof entry.rule !== "string" ||
      typeof entry.reason !== "string" ||
      entry.reason.trim() === ""
    ) {
      problems.push(
        `A baseline entry needs a page, a rule and a reason: ${JSON.stringify(entry).slice(0, 100)}`,
      );
    } else if (!used.has(entry)) {
      stale.push(entry);
    }
  }
  return { unexpected, stale, problems, accepted: used.size };
}

/* ------------------------------------------------------------------ */
/* Command line                                                         */
/* ------------------------------------------------------------------ */

function plain(text) {
  return String(text)
    .split("")
    .map((ch) => (ch >= " " && ch <= "~" && ch !== "%" ? ch : "_"))
    .join("");
}

function argValue(argv, name) {
  const at = argv.indexOf(name);
  return at === -1 ? undefined : argv[at + 1];
}

export async function main(argv, env = process.env) {
  const base = argValue(argv, "--base");
  const baselineFile = argValue(argv, "--baseline");
  const concurrency = Number(argValue(argv, "--concurrency") ?? "6");
  if (
    !base ||
    !baselineFile ||
    !Number.isInteger(concurrency) ||
    concurrency < 1
  ) {
    console.error(
      "usage: check-site.mjs --base <origin> --baseline <file> [--same-as <file>] [--concurrency 6]",
    );
    return 2;
  }
  let baseline;
  try {
    baseline = JSON.parse(readFileSync(baselineFile, "utf8"));
    if (!Array.isArray(baseline)) throw new Error("not a list");
  } catch (error) {
    console.log(
      `::error::The baseline ${plain(baselineFile)} is not a JSON list (${plain(error.message)}).`,
    );
    return 1;
  }

  let result;
  try {
    const sameAsFile = argValue(argv, "--same-as");
    result = await checkSite({
      base,
      concurrency,
      // Beside the baseline unless told otherwise: both are reviewed lists.
      sameAs: readSameAs(
        sameAsFile ?? join(dirname(baselineFile), "same-as.json"),
      ),
    });
  } catch (error) {
    console.log(`::error::${plain(error.message)}`);
    return 1;
  }
  const verdict = judge(result.findings, baseline);

  const shown = verdict.unexpected.slice(0, 100);
  for (const f of shown) {
    console.log(
      `::error::${plain(f.page)} [${plain(f.rule)}] ${plain(f.message)}`,
    );
  }
  if (verdict.unexpected.length > shown.length) {
    console.log(
      `::error::...and ${verdict.unexpected.length - shown.length} more findings.`,
    );
  }
  for (const e of verdict.stale) {
    console.log(
      `::error::The baseline lists ${plain(e.page)} [${plain(e.rule)}], which no longer occurs. Remove it.`,
    );
  }
  for (const p of verdict.problems) console.log(`::error::${plain(p)}`);

  const byRule = new Map();
  for (const f of result.findings)
    byRule.set(f.rule, (byRule.get(f.rule) ?? 0) + 1);
  const summary = [
    "### Sitemap SEO and link check",
    "",
    `${result.pages} sitemap pages and ${result.links} other same-origin links checked on ${result.baseOrigin}; ${verdict.accepted} baselined findings, ${verdict.unexpected.length} new, ${verdict.stale.length} stale baseline entries.`,
    "",
    // Every rule gets a row, so a rule that never fires is visibly one the
    // run still evaluated.
    "| Rule | Findings |",
    "|---|---|",
    ...[...new Set([...RULES, ...byRule.keys()])].map(
      (r) => `| ${plain(r)} | ${byRule.get(r) ?? 0} |`,
    ),
    "",
  ];
  if (env.GITHUB_STEP_SUMMARY) {
    appendFileSync(env.GITHUB_STEP_SUMMARY, `${summary.join("\n")}\n`);
  }
  console.log(summary[2]);

  return verdict.unexpected.length +
    verdict.stale.length +
    verdict.problems.length >
    0
    ? 1
    : 0;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.exitCode = await main(process.argv.slice(2));
}
