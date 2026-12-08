#!/usr/bin/env node
// Run by the Self-host smoke test job in .github/workflows/ci.yml against the
// image it booted, after the health checks pass. It probes behaviour Next and
// its bundler take part in, which no unit test sees because unit tests never
// run a build:
//
// 1. Script nonces. Every script Next renders takes its nonce from the CSP
//    header middleware sets, through a copy Next makes onto the request, and
//    Turbopack emits the bootstrap scripts differently from webpack. Every
//    executable script on the probed public pages must carry the header's
//    nonce. The one exception is next-themes' theme script, which
//    components/providers/theme-provider.tsx passes no nonce: CSP blocks it,
//    and the class="dark" app/layout.tsx puts on <html> stands. It is allowed
//    once per page, and only as the exact call this app's props produce.
// 2. Escaped API prefixes. A write whose /api prefix is spelled with escapes
//    must meet the same refusal as the plain spelling (middleware.ts, the
//    escaped-prefix checks). The same-origin pair is the positive control: it
//    shows the escaped spelling gets the plain spelling's answer once the
//    Origin is right, so the 403s are about the Origin.
// 3. Route types the page loop does not reach: metadata routes and
//    force-static handlers, config rewrites, the redirects middleware builds,
//    Next's trailing-slash redirect, RSC responses, the plain-text 404 for
//    subresource requests (Next 16.3), the header overrides middleware applies
//    after NextResponse.next(), and the hashed static assets a page names.
// 4. The front server's path guard. A path that does not decode, and a /_next
//    address that is none of Next's files, get server.mjs's 404 with the
//    middleware's security headers, while real assets, an encoded space and
//    an encoded slash still reach Next, and every /_next URL a page names
//    still loads.
// 5. The front server's cap on a chunked API body, together with the copy of
//    the body Next 16 makes for middleware.
// 6. Made-up slugs. /checks/<id>, /checks/category/<id> and
//    /alternatives/<id> render any slug (dynamicParams), so a 404 for one
//    that some cache kept, or that Next wrote under .next/server, is a way to
//    fill a cache or the disk without signing in. Each answers 404 in every
//    language with no-store and no s-maxage, as HTML and as RSC, and with
//    --container, 300 of them leave no file behind in the container.
//
// Every page probed is public (lib/config/public-paths.ts), because a
// signed-out request for any other page is redirected to /login. The
// not-found page is reached through /docs/no-such-page-here for that reason.
// Requests go over node:http rather than fetch so paths are sent exactly as
// written: fetch would resolve the %2e%2e segment before sending it.
//
// Run: `node scripts/ci/next16-runtime-probes.mjs [baseUrl] [--container <name>]`
// (default http://localhost:3000). --container names the docker container
// serving baseUrl, for the disk probe; without it that probe fails, so CI
// cannot drop it by accident.

import http from "node:http";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

export const NONCE_PAGES = [
  "/landing",
  "/login",
  "/docs",
  "/changelog",
  "/checks",
  // The generateStaticParams routes. If Next ever prerendered one at build
  // time, its scripts would carry no request nonce.
  "/checks/hsts-missing",
  "/checks/category/headers",
  "/alternatives/detectify",
  // The public route with a loading.tsx; loading and template scripts only got
  // nonces in Next 16.3.5.
  "/pricing",
  "/docs/no-such-page-here",
];

/** The tail of the theme script next-themes 0.4.6 renders for app/layout.tsx's props. */
export const NEXT_THEMES_CALL =
  '("class","theme","system",null,["light","dark"],null,true,true)</script>';

const NONCE_RE = new RegExp("nonce-([A-Za-z0-9+/=_-]+)");
const SCRIPT_TAG_RE = new RegExp("<script\\b[^>]*>", "gi");
const NONCE_ATTR_RE = new RegExp('nonce="([^"]*)"', "gi");
const STATIC_ASSET_RE = new RegExp('(?:src|href)="(/_next/static/[^"]+)"', "g");

/** The nonce a Content-Security-Policy header carries, or null. */
export function cspNonce(csp) {
  const m = NONCE_RE.exec(csp ?? "");
  return m ? m[1] : null;
}

/**
 * Whether every executable script in `html` carries the nonce in `csp`.
 *
 * @returns {{ ok: boolean, message: string }}
 */
export function checkPageScripts(html, csp) {
  const nonce = cspNonce(csp);
  if (!nonce) return { ok: false, message: "no nonce in the CSP header" };
  // JSON data blocks never execute, so CSP does not govern them. HTML tag
  // and attribute names are case-insensitive, so the checks are too.
  const tags = (html.match(SCRIPT_TAG_RE) ?? []).filter((t) => {
    const lower = t.toLowerCase();
    return (
      !lower.includes("application/ld+json") &&
      !lower.includes("application/json")
    );
  });
  const isBare = (t) => t.toLowerCase() === "<script>";
  if (tags.length === 0)
    return { ok: false, message: "no script tags to check" };
  const bare = tags.filter(isBare).length;
  const themes = html.split(NEXT_THEMES_CALL).length - 1;
  if (bare !== themes || themes > 1) {
    return {
      ok: false,
      message: `${bare} bare script tags, ${themes} of them the next-themes script`,
    };
  }
  const unnonced = tags.filter(
    (t) => !isBare(t) && !t.toLowerCase().includes("nonce="),
  );
  if (unnonced.length > 0) {
    return {
      ok: false,
      message: `${unnonced.length} scripts carry no nonce: ${unnonced.join(" ")}`,
    };
  }
  const values = new Set(
    tags.flatMap((t) => [...t.matchAll(NONCE_ATTR_RE)].map((m) => m[1])),
  );
  if (values.size !== 1 || !values.has(nonce)) {
    return {
      ok: false,
      message: `script nonces differ from the header: ${[...values].join(" ")}`,
    };
  }
  return {
    ok: true,
    message: `${tags.length} scripts, all but ${themes} next-themes script carry the header nonce`,
  };
}

/** The /_next/static URLs a page names, each once. */
export function staticAssets(html) {
  const found = new Set();
  for (const m of html.matchAll(STATIC_ASSET_RE)) {
    found.add(m[1].replaceAll("&amp;", "&"));
  }
  return [...found].sort();
}

const NEXT_ATTR_RE = new RegExp(
  '(?:src|href|srcset|imagesrcset)="([^"]*/_next/[^"]*)"',
  "gi",
);
// Chunk and font paths the flight data in a page's scripts names, which the
// browser loads as the page hydrates. Only whole file names: the runtime also
// carries the bare "/_next/" prefix it builds URLs from, which is no file.
const NEXT_FILE_IN_TEXT_RE = new RegExp(
  "/_next/static/[A-Za-z0-9_\\-./~%]+\\.[A-Za-z0-9]+",
  "g",
);

/**
 * Every /_next URL a page references, each once: the attributes, with each
 * srcset candidate on its own, and the static files its scripts name.
 */
export function nextUrls(html) {
  const found = new Set();
  for (const m of html.matchAll(NEXT_ATTR_RE)) {
    for (const candidate of m[1].replaceAll("&amp;", "&").split(",")) {
      const url = candidate.trim().split(/\s+/)[0];
      if (url.startsWith("/_next/")) found.add(url);
    }
  }
  for (const m of html.matchAll(NEXT_FILE_IN_TEXT_RE)) found.add(m[0]);
  return [...found].sort();
}

/**
 * The answer server.mjs's path guard gives (lib/server/http-front.mjs): a
 * plain-text 404 that is never cached, with a CSP that allows nothing.
 */
export const GUARD_CSP = "default-src 'none'; frame-ancestors 'none'";

/** The security headers the guard copies from the middleware's answers. */
export const GUARD_COPIED_HEADERS = [
  "strict-transport-security",
  "x-content-type-options",
  "x-frame-options",
  "referrer-policy",
  "permissions-policy",
  "x-permitted-cross-domain-policies",
  "cross-origin-opener-policy",
  "cross-origin-resource-policy",
  "cross-origin-embedder-policy",
  "x-dns-prefetch-control",
  "origin-agent-cluster",
];

/** Whether a response is the path guard's 404 rather than Next's answer. */
export function isGuardAnswer(res) {
  const csp = headerValues(res, "content-security-policy");
  return res.status === 404 && csp.length === 1 && csp[0] === GUARD_CSP;
}

/**
 * Whether `res` is the guard's 404 and carries each copied header with the
 * value `reference`, a page answer the middleware built, carries.
 *
 * @returns {{ ok: boolean, message: string }}
 */
export function checkGuardAnswer(res, reference) {
  if (!isGuardAnswer(res)) {
    return {
      ok: false,
      message: `${res.status} with CSP ${JSON.stringify(headerValues(res, "content-security-policy"))}, expected 404 with ${GUARD_CSP}`,
    };
  }
  const cache = headerValues(res, "cache-control");
  if (cache.length !== 1 || cache[0] !== "no-store") {
    return {
      ok: false,
      message: `cache-control ${JSON.stringify(cache)}, expected no-store`,
    };
  }
  const wrong = [];
  for (const name of GUARD_COPIED_HEADERS) {
    const want = [...new Set(headerValues(reference, name))];
    const got = headerValues(res, name);
    if (want.length !== 1 || got.length !== 1 || got[0] !== want[0]) {
      wrong.push(`${name} ${JSON.stringify(got)} vs ${JSON.stringify(want)}`);
    }
  }
  if (wrong.length > 0) {
    return { ok: false, message: `headers differ: ${wrong.join("; ")}` };
  }
  return {
    ok: true,
    message: `404 no-store with ${GUARD_COPIED_HEADERS.length + 1} security headers`,
  };
}

/** Paths the guard answers: malformed escapes, and /_next that is no file. */
export const GUARDED_PATHS = [
  "/checks/%ff",
  "/alternatives/%ff",
  "/checks/%E0%A4%A",
  "/%ff",
  "/_next",
  "/_next/",
  "/_next/zzz",
  // Next's trailing-slash redirect would answer these, with no headers.
  "/_next/static/",
  "/_next/static/chunks/x.js/",
];

/** Paths it must hand to Next, whatever Next then answers. */
export const UNGUARDED_PATHS = [
  "/checks/sql%20injection",
  "/api%2Fv3%2Fhealth",
  "/_next/static/chunks/x.js",
  "/_next/image?url=%2Ficon.png&w=64&q=75",
];

/**
 * One request, with the path sent exactly as given. Every request says it
 * arrived over TLS, as the deployed app sees it behind its proxy, so the
 * plain-HTTP redirect does not answer in place of the route.
 *
 * @param {string} base
 * @param {{ method?: string, path: string, headers?: Record<string, string>, body?: string }} spec
 * @returns {Promise<{ status: number | undefined, headers: import("node:http").IncomingHttpHeaders, rawHeaders: string[], body: string }>}
 */
export function request(base, { method = "GET", path, headers = {}, body }) {
  const url = new URL(base);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: url.hostname,
        port: url.port || 80,
        method,
        path,
        agent: false,
        // "localhost" resolves to ::1 and 127.0.0.1, and Node tries them in turn
        // with 250 ms per attempt by default, which a busy runner can miss.
        autoSelectFamilyAttemptTimeout: 2_000,
        timeout: 20_000,
        // A header given as undefined is left out, which is how a caller
        // sends a plain-HTTP request the way a health probe does.
        headers: Object.fromEntries(
          Object.entries({ "X-Forwarded-Proto": "https", ...headers }).filter(
            ([, value]) => value !== undefined,
          ),
        ),
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("error", reject);
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            rawHeaders: res.rawHeaders,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    req.on("timeout", () => req.destroy(new Error("timed out")));
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

/** Every value of one response header, duplicates included. */
export function headerValues(res, name) {
  const out = [];
  for (let i = 0; i < res.rawHeaders.length; i += 2) {
    if (res.rawHeaders[i].toLowerCase() === name)
      out.push(res.rawHeaders[i + 1]);
  }
  return out;
}

const contentType = (res) => String(res.headers["content-type"] ?? "");
const hasHeader = (res, name) => headerValues(res, name).length > 0;

async function probeNonces(base, report) {
  for (const path of NONCE_PAGES) {
    const res = await request(base, { path });
    const csp = headerValues(res, "content-security-policy").join(", ");
    const { ok, message } = checkPageScripts(res.body, csp);
    report(ok, `${path} (${res.status}): ${message}`);
  }
}

async function probeEscapedWrites(base, report) {
  const self = `https://${new URL(base).host}`;
  const evil = "https://evil.example";
  const json = { "Content-Type": "application/json" };
  const cases = [
    [
      403,
      "CSRF_REJECTED",
      { method: "POST", path: "/api/v3/scan", headers: json, body: "{}" },
    ],
    [
      403,
      "CSRF_REJECTED",
      { method: "POST", path: "/%61pi/v3/scan", headers: json, body: "{}" },
    ],
    [
      403,
      "CSRF_REJECTED",
      {
        method: "POST",
        path: "/%61pi/v3/scan",
        headers: { ...json, Origin: evil },
        body: "{}",
      },
    ],
    [
      401,
      "UNAUTHENTICATED",
      {
        method: "POST",
        path: "/api/v3/scan",
        headers: { ...json, Origin: self },
        body: "{}",
      },
    ],
    [
      401,
      "UNAUTHENTICATED",
      {
        method: "POST",
        path: "/%61pi/v3/scan",
        headers: { ...json, Origin: self },
        body: "{}",
      },
    ],
    [
      403,
      "CSRF_REJECTED",
      {
        method: "PATCH",
        path: "/api/v3/support-tickets/12.png",
        headers: { Origin: evil },
      },
    ],
    [
      403,
      "CSRF_REJECTED",
      {
        method: "POST",
        path: "/api/v3/x/%2e%2e/scan",
        headers: { ...json, Origin: evil },
        body: "{}",
      },
    ],
    [404, "NOT_FOUND", { path: "/api%2Fv3%2Fhealth" }],
    // Middleware caps the declared Content-Length, but the server copies the
    // body for middleware and does not answer until that copy has ended, so
    // the whole declared body is sent. An empty code accepts a 413 from
    // server.mjs's front server too.
    [
      413,
      "",
      {
        method: "POST",
        path: "/%61pi/v3/scan",
        headers: { ...json, "Content-Length": "2000000" },
        body: " ".repeat(2_000_000),
      },
    ],
  ];
  for (const [want, code, spec] of cases) {
    const res = await request(base, spec);
    const ok = res.status === want && (code === "" || res.body.includes(code));
    const what = `${spec.method ?? "GET"} ${spec.path}${spec.headers?.Origin ? ` (Origin ${spec.headers.Origin})` : ""}`;
    report(
      ok,
      ok
        ? `${want} ${code}: ${what}`
        : `expected ${want} ${code} for ${what}, got ${res.status}: ${res.body.slice(0, 300)}`,
    );
  }
  const health = await request(base, { path: "/%61pi/v3/health" });
  report(
    true,
    `GET /%61pi/v3/health: ${health.status} (recorded, not asserted)`,
  );
}

async function probeRouteTypes(base, report) {
  // Metadata routes, the force-static handlers and the security.txt rewrites.
  for (const [path, want] of [
    ["/robots.txt", "text/plain"],
    ["/sitemap.xml", "application/xml"],
    ["/manifest.webmanifest", "application/manifest+json"],
    ["/security.txt", "text/plain"],
    ["/.well-known/security.txt", "text/plain"],
    ["/llms.txt", "text/plain"],
  ]) {
    const res = await request(base, { path });
    const ok =
      res.status === 200 &&
      contentType(res).startsWith(want) &&
      hasHeader(res, "content-security-policy");
    report(
      ok,
      `${path}: ${res.status} ${contentType(res)}${hasHeader(res, "content-security-policy") ? "" : ", no CSP header"}${ok ? "" : `, expected 200 ${want} with a CSP header`}`,
    );
  }

  // Redirects middleware builds: a short link (lib/config/client-constants.ts),
  // a retired check (lib/seo/retired-checks.ts) and the signed-out redirect to
  // /login. Each carries the config headers.
  for (const [want, target, path] of [
    [307, "https://github.com/", "/github"],
    [301, "/checks/category/headers", "/checks/age-header-reveals-cdn"],
    [307, "/login", "/dashboard"],
  ]) {
    const res = await request(base, { path });
    const loc = String(res.headers.location ?? "");
    const ok =
      res.status === want &&
      loc.includes(target) &&
      hasHeader(res, "x-frame-options");
    report(
      ok,
      `${path}: ${res.status} to ${loc}${hasHeader(res, "x-frame-options") ? "" : ", no X-Frame-Options"}${ok ? "" : `, expected ${want} to ${target}`}`,
    );
  }

  // Next's own trailing-slash redirect, which runs before middleware.
  {
    const res = await request(base, { path: "/pricing/" });
    const loc = String(res.headers.location ?? "");
    report(
      res.status === 308 && loc.endsWith("/pricing"),
      `/pricing/: ${res.status} to ${loc}${res.status === 308 && loc.endsWith("/pricing") ? "" : ", expected 308 to /pricing"}`,
    );
  }

  // An RSC response, what every client navigation fetches. With no router
  // headers the expected _rsc hash is empty, so an empty _rsc is the value
  // Next 16 accepts; without it, Next 16.3 and later answer a 307 that adds it.
  {
    const first = await request(base, {
      path: "/landing",
      headers: { RSC: "1" },
    });
    const res = await request(base, {
      path: "/landing?_rsc=",
      headers: { RSC: "1" },
    });
    const ok =
      res.status === 200 &&
      contentType(res).startsWith("text/x-component") &&
      hasHeader(res, "content-security-policy");
    report(
      ok,
      `RSC /landing: without _rsc ${first.status} (recorded), with it ${res.status} ${contentType(res)}${hasHeader(res, "content-security-policy") ? "" : ", no CSP header"}`,
    );
  }

  // A subresource request for a path nothing routes: plain-text 404 since
  // Next 16.3, the HTML not-found page before. The headers still apply.
  {
    const res = await request(base, {
      path: "/docs/no-such-page-here",
      headers: { "Sec-Fetch-Dest": "image" },
    });
    const ok = res.status === 404 && hasHeader(res, "content-security-policy");
    report(
      ok,
      `subresource 404: ${res.status} ${contentType(res)}${hasHeader(res, "content-security-policy") ? "" : ", no CSP header"} (content type recorded)`,
    );
  }

  // Header overrides middleware applies after NextResponse.next(), decided
  // on the path alone, so made-up tokens still get them.
  {
    const badge = await request(base, {
      path: "/api/v3/badge/not-a-real-token",
    });
    const corp = headerValues(badge, "cross-origin-resource-policy");
    report(
      corp.length === 1 && corp[0] === "cross-origin",
      `badge CORP: ${JSON.stringify(corp)}, expected exactly ["cross-origin"]`,
    );
    const shot = await request(base, {
      path: "/api/v3/shared/not-a-real-token/screenshot",
    });
    const csp = headerValues(shot, "content-security-policy");
    report(
      csp.length === 1 && csp[0] === "default-src 'none'; sandbox",
      `screenshot CSP: ${JSON.stringify(csp)}, expected exactly ["default-src 'none'; sandbox"]`,
    );
  }

  // The hashed static assets a page names.
  {
    const page = await request(base, { path: "/landing" });
    const assets = staticAssets(page.body);
    report(
      assets.length > 0,
      `/landing names ${assets.length} /_next/static assets`,
    );
    for (const asset of assets) {
      const bare = asset.split("?")[0];
      const want = bare.endsWith(".css")
        ? "text/css"
        : bare.endsWith(".js")
          ? "javascript"
          : "";
      const res = await request(base, { path: asset });
      const cache = String(res.headers["cache-control"] ?? "");
      const ok =
        res.status === 200 &&
        contentType(res).includes(want) &&
        cache.includes("immutable");
      if (!ok) {
        report(
          false,
          `${asset}: ${res.status} ${contentType(res)}, cache-control ${cache}`,
        );
      }
    }
    if (assets.length > 0) {
      report(
        true,
        `/landing: checked ${assets.length} static assets for 200, type and immutable`,
      );
    }
  }
}

// A path Next cannot decode, and a /_next address that is none of its files,
// used to get Next's own 500 or 308 before middleware ran, so with none of the
// security headers. server.mjs answers them now, and must still hand a real
// asset, an encoded space and an encoded slash to Next.
async function probePathGuard(base, report) {
  const reference = await request(base, { path: "/landing" });
  for (const path of GUARDED_PATHS) {
    const res = await request(base, { path });
    const { ok, message } = checkGuardAnswer(res, reference);
    report(ok, `${path}: ${message}`);
  }
  for (const path of UNGUARDED_PATHS) {
    const res = await request(base, { path });
    const guarded = isGuardAnswer(res);
    report(
      !guarded,
      `${path}: ${res.status}${guarded ? ", answered by the path guard, expected Next" : " from Next (status recorded)"}`,
    );
  }

  // Every /_next URL the home page and a check page reference loads.
  for (const path of ["/", "/checks/hsts-missing"]) {
    const page = await request(base, { path });
    const urls = nextUrls(page.body);
    if (page.status !== 200 || urls.length === 0) {
      report(
        false,
        `${path}: ${page.status} naming ${urls.length} /_next URLs, expected 200 naming some`,
      );
      continue;
    }
    const failed = [];
    for (const url of urls) {
      const res = await request(base, { path: url });
      if (res.status !== 200) failed.push(`${url} ${res.status}`);
    }
    report(
      failed.length === 0,
      failed.length === 0
        ? `${path}: all ${urls.length} /_next URLs it references answer 200`
        : `${path}: ${failed.length} of ${urls.length} /_next URLs did not answer 200: ${failed.join(", ")}`,
    );
  }
}

// The front server's cap on a chunked API body (lib/server/http-front.mjs),
// against Next 16's own copy of the body for middleware, which its unit tests
// replace with a stub. No Content-Length goes out, so node:http sends both
// bodies chunked. The same-origin Origin lets the small one reach the route.
async function probeChunkedBodyCap(base, report) {
  const headers = {
    "Content-Type": "application/json",
    Origin: `https://${new URL(base).host}`,
  };
  const big = await request(base, {
    method: "POST",
    path: "/api/v3/contact",
    headers,
    body: " ".repeat(2 * 1024 * 1024),
  });
  const refused = big.status === 413 && big.body.includes("PAYLOAD_TOO_LARGE");
  report(
    refused,
    `chunked 2 MiB POST /api/v3/contact: ${big.status}${refused ? " PAYLOAD_TOO_LARGE" : `, expected 413 PAYLOAD_TOO_LARGE: ${big.body.slice(0, 300)}`}`,
  );
  const small = await request(base, {
    method: "POST",
    path: "/api/v3/contact",
    headers,
    body: `{${" ".repeat(1022)}}`,
  });
  report(
    small.status !== 413,
    `chunked 1 KiB POST /api/v3/contact: ${small.status}${small.status === 413 ? ", refused for its size" : " (status recorded)"}`,
  );
}

/** Every vr_locale value lib/i18n/config.ts defines; a test keeps them equal. */
export const LOCALES = ["en", "es", "fr", "de", "pt-BR", "ja"];

/** The routes that render a slug outside generateStaticParams. */
export const SLUG_ROUTES = ["/checks/", "/checks/category/", "/alternatives/"];

/**
 * Why a response must not be stored, or [] when nothing may store it:
 * no-store, no s-maxage for a shared cache to honour, and no x-nextjs-cache,
 * which Next sends only for a response its incremental cache handled.
 */
export function cacheProblems(res) {
  const cache = headerValues(res, "cache-control").join(", ");
  const problems = [];
  if (!/\bno-store\b/i.test(cache)) {
    problems.push(`cache-control ${JSON.stringify(cache)} lacks no-store`);
  }
  if (/\bs-maxage\b/i.test(cache)) {
    problems.push(`cache-control ${JSON.stringify(cache)} has s-maxage`);
  }
  const isr = headerValues(res, "x-nextjs-cache");
  if (isr.length > 0) problems.push(`x-nextjs-cache ${JSON.stringify(isr)}`);
  return problems;
}

/**
 * `count` made-up slug paths, spread over every route and every locale: the
 * route turns fastest, so each consecutive three share a locale and all 18
 * pairs come up within the first 18.
 */
export function madeUpPaths(count, tag = randomUUID().slice(0, 8)) {
  return Array.from({ length: count }, (_, i) => ({
    path: `${SLUG_ROUTES[i % SLUG_ROUTES.length]}made-up-${tag}-${i}`,
    locale: LOCALES[Math.floor(i / SLUG_ROUTES.length) % LOCALES.length],
  }));
}

async function probeSlugCache(base, report) {
  for (const { path, locale } of madeUpPaths(
    SLUG_ROUTES.length * LOCALES.length,
  )) {
    const cookie = { Cookie: `vr_locale=${locale}` };
    const html = await request(base, { path, headers: cookie });
    const rsc = await request(base, {
      path: `${path}?_rsc=`,
      headers: { ...cookie, RSC: "1" },
    });
    const problems = [
      ...(html.status === 404 ? [] : [`HTML ${html.status}, expected 404`]),
      ...cacheProblems(html).map((p) => `HTML ${p}`),
      ...cacheProblems(rsc).map((p) => `RSC ${p}`),
    ];
    report(
      problems.length === 0,
      `${path} (${locale}): ${problems.length === 0 ? "404, and neither answer may be stored" : problems.join("; ")}`,
    );
  }
}

const MARKER = "/tmp/isr-marker";

/** `docker <args>`, its standard output as text. */
const docker = (args) => execFileSync("docker", args, { encoding: "utf8" });

/**
 * Made-up slugs must leave nothing on disk (tests/repo/isr-flush-to-disk.test.ts
 * holds the config line that ensures it). A marker file goes down first, then
 * 300 requests, then any file under .next/server newer than the marker fails.
 */
export async function probeIsrDisk(base, report, container, run = docker) {
  if (!container) {
    report(false, "isr-disk: no --container given, so the disk was not read");
    return;
  }
  run(["exec", container, "touch", MARKER]);
  const paths = madeUpPaths(300);
  // Ten at a time: quick, and still a burst the server has to keep up with.
  for (let i = 0; i < paths.length; i += 10) {
    await Promise.all(
      paths
        .slice(i, i + 10)
        .map(({ path, locale }) =>
          request(base, { path, headers: { Cookie: `vr_locale=${locale}` } }),
        ),
    );
  }
  const written = run([
    "exec",
    container,
    "find",
    "/app/.next/server",
    "-newer",
    MARKER,
    "-type",
    "f",
  ]).trim();
  report(
    written === "",
    written === ""
      ? `isr-disk: ${paths.length} made-up slugs wrote nothing under .next/server`
      : `isr-disk: ${paths.length} made-up slugs wrote files under .next/server: ${written.split("\n").slice(0, 10).join(", ")}`,
  );
}

export async function runProbes(base, { container } = {}) {
  const failures = [];
  const report = (ok, line) => {
    if (ok) {
      console.log(`ok    ${line}`);
    } else {
      console.error(`FAIL  ${line}`);
      failures.push(line);
    }
  };
  await probeNonces(base, report);
  await probeEscapedWrites(base, report);
  await probeRouteTypes(base, report);
  await probePathGuard(base, report);
  await probeChunkedBodyCap(base, report);
  await probeSlugCache(base, report);
  await probeIsrDisk(base, report, container);
  return failures;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--container");
  const container = at === -1 ? undefined : args.splice(at, 2)[1];
  const base = args[0] ?? "http://localhost:3000";
  runProbes(base, { container }).then(
    (failures) => {
      if (failures.length > 0) {
        console.error(`${failures.length} probe(s) failed against ${base}`);
        process.exit(1);
      }
      console.log(`every probe passed against ${base}`);
    },
    (err) => {
      console.error(err);
      process.exit(1);
    },
  );
}
