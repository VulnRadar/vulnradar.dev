#!/usr/bin/env node
// After the 4.0.0 deploy: does what search engines and AI crawlers read from
// the live host match the release? Read-only GETs. The live host sits behind
// Cloudflare, which can keep serving a 3.9.x copy of a page, rewrite one, or
// add to robots.txt, so where the release defines the answer (robots.txt, the
// sitemap, titles) the live answer is compared with the built image's rather
// than with a format typed out here.
//
// What it checks, against --live (default https://vulnradar.dev):
// - / and /landing answer 200 with the canonical <live>/;
// - ten retired check ids answer 301 to their target (lib/seo/retired-checks.ts);
// - robots.txt and sitemap.xml equal the built image's, with the build's
//   origin swapped for the live one;
// - /sitemap.css answers 200, text/css, the bytes of public/sitemap.css;
// - /icon-512.png answers 200 image/png;
// - as Googlebot and as GPTBot, five fetches each of /, /pricing, /docs, a
//   category page and a check page carry the title and the canonical in
//   <head>, and the / and /docs titles equal the built image's;
// - the head of those pages is the same with Cookie: vr_locale=ja and
//   Accept-Language: ja as without, and an answer whose <html lang> changed
//   says Vary: Cookie, Accept-Language;
// - the Organization sameAs on the home page equals the organization list in
//   .github/site-checks/same-as.json; each of those URLs is fetched once and
//   one that does not answer 2xx or 3xx is a warning, since a platform may
//   refuse an automated request.
// When a check fails it prints the Cloudflare URLs to purge.
//
// --built is the release image booted locally, for example with the compose
// quick start: http://localhost:3000. It is asked as if over TLS, as the
// deployed app is.
//
// Run: `node scripts/release/check-seo-live.mjs --built http://localhost:3000
//   [--live https://vulnradar.dev] [--same-as .github/site-checks/same-as.json]
//   [--sitemap-css public/sitemap.css] [--retired lib/seo/retired-checks.ts]`

import { readFileSync } from "node:fs";
import { flags, isMain, reporter, send } from "./_http.mjs";

export const PAGES = [
  "/",
  "/pricing",
  "/docs",
  "/checks/category/headers",
  "/checks/hsts-missing",
];

export const BOTS = {
  Googlebot:
    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  GPTBot:
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)",
};

const FETCHES_PER_PAGE = 5;

/** The retired ids and their targets, read from lib/seo/retired-checks.ts. */
export function readRetired(source) {
  return [...source.matchAll(/^\s*"([a-z0-9-]+)":\s*"(\/[^"]+)",?$/gm)].map(
    (m) => [m[1], m[2]],
  );
}

/** The organization URLs of same-as.json: strings, or objects with a url. */
export function readSameAs(json) {
  return (json.organization ?? []).map((entry) =>
    typeof entry === "string" ? entry : entry.url,
  );
}

/** The <head> element up to </head>, or "" when there is none. */
export function headOf(html) {
  const start = html.search(/<head[\s>]/i);
  const end = html.indexOf("</head>");
  return start === -1 || end < start ? "" : html.slice(start, end);
}

/** The head as two requests can share it: nonces differ on every request. */
export function comparableHead(html) {
  return headOf(html).replace(/\snonce="[^"]*"/g, "");
}

export function titleOf(html) {
  return /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1] ?? null;
}

export function canonicalOf(html) {
  const tag = /<link\b[^>]*\brel="canonical"[^>]*>/i.exec(html)?.[0];
  return tag ? (/\bhref="([^"]*)"/i.exec(tag)?.[1] ?? null) : null;
}

export function langOf(html) {
  return /<html\b[^>]*\blang="([^"]*)"/i.exec(html)?.[1] ?? null;
}

/** The sameAs of the page's Organization node, from its JSON-LD. */
export function organizationSameAs(html) {
  const blocks = html.matchAll(
    /<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi,
  );
  for (const [, text] of blocks) {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      continue;
    }
    const nodes = [
      data,
      ...(Array.isArray(data?.["@graph"]) ? data["@graph"] : []),
    ].flat();
    for (const node of nodes) {
      const type = [node?.["@type"]].flat();
      if (type.includes("Organization") && Array.isArray(node.sameAs)) {
        return node.sameAs;
      }
    }
  }
  return null;
}

/** The first line where two texts differ, for a readable failure. */
export function firstDifference(a, b) {
  const x = a.split("\n");
  const y = b.split("\n");
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] !== y[i]) {
      return `line ${i + 1}: ${JSON.stringify(x[i] ?? "")} vs ${JSON.stringify(y[i] ?? "")}`;
    }
  }
  return null;
}

/** The built text with the build's origin replaced by the live one. */
export function asLive(text, builtOrigin, liveOrigin) {
  return text.split(builtOrigin).join(liveOrigin);
}

/**
 * @param {object} o
 * @param {string} o.live           the live origin
 * @param {string} o.built          the built image's base URL
 * @param {string[]} o.sameAs       same-as.json's organization list
 * @param {Buffer} o.sitemapCss     public/sitemap.css
 * @param {[string, string][]} o.retired  retired ids and targets
 * @param {typeof fetch} [o.fetchImpl]
 */
export async function checkSeoLive({
  live,
  built,
  sameAs,
  sitemapCss,
  retired,
  fetchImpl = fetch,
}) {
  const r = reporter();
  const purge = new Set();
  const liveOrigin = new URL(live).origin;
  const fromLive = (path, headers = {}) =>
    send(new URL(path, liveOrigin), { headers, fetchImpl });
  const fromBuilt = (path, headers = {}) =>
    send(new URL(path, built), {
      headers: { "X-Forwarded-Proto": "https", ...headers },
      fetchImpl,
    });
  const check = (ok, line, paths) => {
    r.report(ok, line);
    if (!ok) for (const p of paths) purge.add(new URL(p, liveOrigin).href);
  };
  const asBot = { "User-Agent": BOTS.Googlebot };

  for (const path of ["/", "/landing"]) {
    const res = await fromLive(path, asBot);
    const canonical = canonicalOf(res.body);
    check(
      res.status === 200 && canonical === `${liveOrigin}/`,
      `${path}: ${res.status}, canonical ${canonical}${canonical === `${liveOrigin}/` ? "" : `, expected ${liveOrigin}/`}`,
      [path],
    );
  }

  for (const [id, target] of retired.slice(0, 10)) {
    const path = `/checks/${id}`;
    const res = await fromLive(path);
    const location = res.headers.get("location");
    const to = location ? new URL(location, liveOrigin).pathname : null;
    check(
      res.status === 301 && to === target,
      `${path}: ${res.status} to ${to}${res.status === 301 && to === target ? "" : `, expected 301 to ${target}`}`,
      [path],
    );
  }

  // The built robots.txt names its origin in its Sitemap line; that is the
  // origin every built URL carries.
  const builtRobots = await fromBuilt("/robots.txt");
  const sitemapLine = /^Sitemap:\s*(\S+)/im.exec(builtRobots.body)?.[1];
  const builtOrigin = sitemapLine
    ? new URL(sitemapLine).origin
    : new URL(built).origin;
  for (const path of ["/robots.txt", "/sitemap.xml"]) {
    const want = path === "/robots.txt" ? builtRobots : await fromBuilt(path);
    const got = await fromLive(path);
    const expected = asLive(want.body, builtOrigin, liveOrigin);
    const diff =
      got.status === 200 ? firstDifference(expected, got.body) : null;
    check(
      want.status === 200 && got.status === 200 && diff === null,
      `${path}: live ${got.status}, built ${want.status}${diff ? `, differs from the build at ${diff}` : ""}`,
      [path],
    );
  }

  {
    const res = await fromLive("/sitemap.css");
    const type = res.headers.get("content-type") ?? "";
    const same = Buffer.compare(res.bytes, sitemapCss) === 0;
    check(
      res.status === 200 && type.startsWith("text/css") && same,
      `/sitemap.css: ${res.status} ${type}${same ? "" : ", not the bytes of public/sitemap.css"}`,
      ["/sitemap.css"],
    );
  }

  {
    const res = await fromLive("/icon-512.png");
    const type = res.headers.get("content-type") ?? "";
    check(
      res.status === 200 && type.startsWith("image/png"),
      `/icon-512.png: ${res.status} ${type}`,
      ["/icon-512.png"],
    );
  }

  for (const [bot, agent] of Object.entries(BOTS)) {
    for (const path of PAGES) {
      const misses = [];
      for (let i = 0; i < FETCHES_PER_PAGE; i++) {
        const head = headOf(
          (await fromLive(path, { "User-Agent": agent })).body,
        );
        if (titleOf(head) === null) misses.push(`fetch ${i + 1}: no title`);
        if (canonicalOf(head) === null) {
          misses.push(`fetch ${i + 1}: no canonical`);
        }
      }
      check(
        misses.length === 0,
        `${path} as ${bot}: ${misses.length ? `${misses.join(", ")} in <head>` : `title and canonical in <head> on all ${FETCHES_PER_PAGE} fetches`}`,
        [path],
      );
    }
  }

  for (const path of ["/", "/docs"]) {
    const want = titleOf((await fromBuilt(path, asBot)).body);
    const got = titleOf((await fromLive(path, asBot)).body);
    check(
      want !== null && got === want,
      `${path} title: ${JSON.stringify(got)}${got === want ? "" : `, the release's is ${JSON.stringify(want)}`}`,
      [path],
    );
  }

  for (const path of PAGES) {
    const plain = await fromLive(path);
    const ja = await fromLive(path, {
      Cookie: "vr_locale=ja",
      "Accept-Language": "ja",
    });
    const problems = [];
    const diff = firstDifference(
      comparableHead(plain.body),
      comparableHead(ja.body),
    );
    if (diff) problems.push(`the head differs in Japanese at ${diff}`);
    if (langOf(plain.body) !== langOf(ja.body)) {
      const vary = (ja.headers.get("vary") ?? "").toLowerCase();
      for (const name of ["cookie", "accept-language"]) {
        if (!vary.split(/\s*,\s*/).includes(name)) {
          problems.push(`<html lang> changed but Vary does not name ${name}`);
        }
      }
    }
    check(
      problems.length === 0,
      `${path} with vr_locale=ja: ${problems.length ? problems.join("; ") : "same head, and the language is varied on"}`,
      [path],
    );
  }

  {
    const home = await fromLive("/", asBot);
    const onPage = organizationSameAs(home.body);
    const sorted = (list) => [...(list ?? [])].sort();
    check(
      onPage !== null &&
        JSON.stringify(sorted(onPage)) === JSON.stringify(sorted(sameAs)),
      `Organization sameAs on /: ${JSON.stringify(onPage)}${JSON.stringify(sorted(onPage)) === JSON.stringify(sorted(sameAs)) ? "" : `, same-as.json lists ${JSON.stringify(sameAs)}`}`,
      ["/"],
    );
    for (const url of sameAs) {
      try {
        const res = await send(url, { fetchImpl });
        if (res.status < 200 || res.status > 399) {
          r.warn(`${url} answered ${res.status}`);
        }
      } catch (err) {
        r.warn(`${url} could not be fetched: ${err.message}`);
      }
    }
  }

  return { ...r, purge: [...purge] };
}

if (isMain(import.meta.url)) {
  const opts = flags(process.argv.slice(2));
  if (typeof opts.built !== "string") {
    console.error(
      "usage: check-seo-live.mjs --built <the release image, booted locally> [--live <origin>]",
    );
    process.exit(2);
  }
  const opt = (name, fallback) =>
    typeof opts[name] === "string" ? opts[name] : fallback;
  checkSeoLive({
    live: opt("live", "https://vulnradar.dev"),
    built: opts.built,
    sameAs: readSameAs(
      JSON.parse(
        readFileSync(
          opt("same-as", ".github/site-checks/same-as.json"),
          "utf8",
        ),
      ),
    ),
    sitemapCss: readFileSync(opt("sitemap-css", "public/sitemap.css")),
    retired: readRetired(
      readFileSync(opt("retired", "lib/seo/retired-checks.ts"), "utf8"),
    ),
  }).then(
    ({ failures, warnings, purge }) => {
      if (warnings.length > 0) {
        console.warn(`${warnings.length} warning(s), listed above`);
      }
      if (failures.length > 0) {
        console.error(
          `${failures.length} check(s) failed. Purge these URLs in Cloudflare (Caching, Configuration, Custom Purge), wait a minute and run this again:`,
        );
        for (const url of purge) console.error(`  ${url}`);
        process.exit(1);
      }
      console.log("the live host serves what the release built");
    },
    (err) => {
      console.error(err);
      process.exit(1);
    },
  );
}
