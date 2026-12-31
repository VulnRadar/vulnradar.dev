/**
 * Configuration detectors.
 *
 * Detectors that look for server-/infrastructure-level config exposure:
 * debug indicators, source map leaks, response-timing telemetry, ETags,
 * server identity headers, etc.
 */

import {
  getHeader,
  getSetCookies,
  hasHeader,
  parseCookieName,
  type EvidenceFn as DetectFn,
} from "../_helpers";
import { hasTagWith, tagElements } from "./_tag-scan";

const h = getHeader;

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * An address only "next dev" serves: the development folder, a hot update, the
 * Turbopack client, or a fixed file name with the time after it. A build puts
 * a hash in every name.
 */
const NEXT_DEV_ASSET =
  /\/_next\/static\/(?:development\/|webpack\/[\w./-]{0,200}\.hot-update\.|chunks\/(?:webpack|main-app|react-refresh|main)\.js\?(?:v|ts)=\d{10,}|chunks\/[\w./%[\]-]{0,200}(?:\[|%5B)turbopack(?:\]|%5D)_(?:browser_)?dev)/i;

/**
 * A URL whose response body is the same bytes for every visitor. One pattern
 * for every check that asks, so they cannot disagree about what a static asset
 * is: the Vary/Cookie pair used to read the same URL through separate copies
 * of it.
 */
export const STATIC_ASSET_URL_RE =
  /\.(?:js|mjs|cjs|css|map|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|otf|eot|mp4|webm|mp3|wav|ogg|pdf|zip|txt)(?:\?|#|$)/i;

/**
 * Cookies a CDN, WAF or load balancer attaches for itself. Most are added at
 * the edge after the cache has answered, so one on a cached page says nothing
 * about what the origin handed to the cache. Matched by name: the site's owner
 * neither sets these nor can do anything about them.
 */
const EDGE_MANAGED_COOKIE =
  /^(?:__cf_bm|_cfuvid|__cfruid|cf_clearance|__cflb|__cfwaitingroom|awsalb.*|awselb.*|incap_ses_.*|visid_incap_.*|nlbi_.*|ak_bmsc|bm_sz|bm_sv|_abck|datadome)$/i;

/**
 * The header that shows a shared cache may store or has stored this response,
 * or null. Having no Cache-Control proves nothing either way, so only an
 * explicit statement or an actual cache hit counts.
 */
function sharedCacheSignal(headers: Headers): string | null {
  const cacheControl = h(headers, "cache-control") ?? "";
  if (
    /\bpublic\b/i.test(cacheControl) ||
    /\bs-maxage\s*=\s*[1-9]/i.test(cacheControl)
  ) {
    return `Cache-Control: ${cacheControl}`;
  }
  const cfStatus = h(headers, "cf-cache-status") ?? "";
  if (/^(?:hit|revalidated|stale|updating)$/i.test(cfStatus)) {
    return `cf-cache-status: ${cfStatus}`;
  }
  const xCache = h(headers, "x-cache") ?? "";
  if (/hit/i.test(xCache)) return `X-Cache: ${xCache}`;
  const age = h(headers, "age");
  if (Number(age ?? 0) > 0) return `Age: ${age}`;
  return null;
}

/**
 * How a file of Apache rules begins once blank lines and comments are past. A
 * guide that shows the same rules begins with a sentence, and an XML file with
 * a <Files> element begins with its own root.
 */
const APACHE_DIRECTIVE =
  /^(?:<(?:If\w*|Files(?:Match)?|Directory(?:Match)?|Location(?:Match)?|VirtualHost|Limit(?:Except)?|Require\w+|Proxy)\b|(?:Rewrite|Auth|Add|Set|Unset|Expires|Redirect|Browser|Limit|Php|Sec|Directory|Error|Server|Remove|Force|Default|File|Fallback|Index|Check|Session|Load|Document|Mod|Pass|Cookie|Enable|Proxy|SSL|Virtual|Name|Script|Custom|Log)[A-Z]\w*\s|php_\w+\s|[Rr]ewrite[Ee]ngine\s|(?:Options|Require|Redirect|Header)\s+[\w+/-]+(?:\s|$)|(?:Listen|Define|User|Group|Satisfy|Include|Action)\s+\S+$|[Oo]rder\s+(?:allow|deny)|(?:[Aa]llow|[Dd]eny)\s+from\s)/;

function opensWithApacheDirective(body: string): boolean {
  for (const line of body.slice(0, 20_000).split("\n")) {
    const text = line.trim();
    if (text && !text.startsWith("#")) return APACHE_DIRECTIVE.test(text);
  }
  return false;
}

export const detectors: Record<string, DetectFn> = {
  "vary-header-missing": (_url, headers) => {
    // Scoped to the scenario the JSON metadata actually describes: a
    // compressed response missing Vary: Accept-Encoding. The previous
    // "any typed response missing any Vary header" branch fired on ordinary
    // uncompressed responses that never claimed to vary by encoding.
    const enc = h(headers, "content-encoding") || "";
    const vary = h(headers, "vary") || "";
    // Same reasoning already applied to vary-header-cookie below: the harm
    // is a SHARED cache handing a stored compressed body to a client that
    // did not ask for compression. A response no shared cache may store has
    // no such failure mode, so Vary: Accept-Encoding is genuinely not
    // needed on it. A private (browser) cache belongs to one client whose
    // Accept-Encoding does not change between requests.
    const cacheControl = (h(headers, "cache-control") || "").toLowerCase();
    if (/\b(?:no-store|no-cache|private)\b/.test(cacheControl)) return null;
    // Token match: `identity` is not compression, and a bare substring test
    // for "br" hits inside other tokens.
    const encodings = enc
      .toLowerCase()
      .split(",")
      .map((t) => t.trim());
    const compressed = encodings.some((t) =>
      ["gzip", "br", "deflate", "zstd", "compress", "x-gzip"].includes(t),
    );
    if (compressed && !/accept-encoding/i.test(vary)) {
      return `Compressed response (Content-Encoding: ${enc}) is missing Vary: Accept-Encoding. A shared cache may serve compressed content to a client that can't decompress it.`;
    }
    return null;
  },

  "vary-header-cookie": (url, headers) => {
    // Vary: Cookie is not the remedy and does not silence this. It is for a
    // body that depends on the request's Cookie. A stored response carrying
    // Set-Cookie is replayed to every visitor who sends no cookie, and that
    // absent header is exactly what Vary would key on.
    const own = getSetCookies(headers)
      .map(parseCookieName)
      .filter((name) => name && !EDGE_MANAGED_COOKIE.test(name));
    if (own.length === 0) return null;
    // Never report this on a static asset. The sibling check
    // vary-cookie-on-static-resource reports Vary: Cookie there as a defect,
    // and the response body is the same bytes for every user, so there is no
    // per-user content for a shared cache to mis-serve.
    if (STATIC_ASSET_URL_RE.test(url)) return null;
    // Cache-Control: no-store/no-cache/private rules a shared cache out
    // whatever else the response says, so nothing can be replayed.
    const cacheControl = (h(headers, "cache-control") || "").toLowerCase();
    if (/\b(?:no-store|no-cache|private)\b/.test(cacheControl)) return null;
    const signal = sharedCacheSignal(headers);
    if (!signal) return null;
    return `Set-Cookie (${own.join(", ")}) is sent on a response a shared cache may store (${signal}), so the cookie can be replayed to other visitors.`;
  },

  "vary-cookie-on-static-resource": (url, headers) => {
    const vary = h(headers, "vary");
    const isStatic = STATIC_ASSET_URL_RE.test(url);
    if (vary && /cookie/i.test(vary) && isStatic) {
      return "Vary: Cookie is set on a static asset. Every cache stores one copy per Cookie value, defeating caching.";
    }
    return null;
  },

  "vary-origin-missing-cors": (url, headers) => {
    // Only fires when the response actually uses dynamic CORS. Without
    // Access-Control-Allow-Origin (or with wildcard '*'), there is no
    // per-origin cache poisoning risk, so Vary: Origin is unnecessary.
    const acao = h(headers, "access-control-allow-origin");
    const vary = h(headers, "vary");
    if (!acao || acao === "*") return null;
    // The scanner sends no Origin header, so a value naming the page itself
    // cannot be a reflection. It is a constant, and a constant needs no Vary.
    if (acao.trim().toLowerCase() === originOf(url)) return null;
    if (!vary || !/origin/i.test(vary)) {
      return `Access-Control-Allow-Origin: ${acao} is sent without Vary: Origin. If the server picks that value per request, a shared cache can hand one origin's answer to another.`;
    }
    return null;
  },

  // ── Server-Timing / Timing-Allow-Origin ──────────────────────────────────

  "server-timing-allow-origin-public": (_url, headers) => {
    // Without Timing-Allow-Origin a cross-origin page reads no serverTiming
    // entries at all (Resource Timing), so an absent header is the safe
    // default. This used to fire on it, reporting every site that sends
    // Server-Timing and no TAO, which is nearly all of them, as exposing it.
    const st = h(headers, "server-timing");
    const tao = h(headers, "timing-allow-origin");
    if (!st || !tao) return null;
    if (!tao.split(",").some((origin) => origin.trim() === "*")) return null;
    return `Server-Timing (${st.slice(0, 120)}) is sent with Timing-Allow-Origin: *, so any site that loads this resource can read those metrics.`;
  },

  "server-timing-cache-timings": (_url, headers) => {
    const st = h(headers, "server-timing");
    if (st && /cache|edge|origin/i.test(st) && /dur=/i.test(st)) {
      return "Server-Timing exposes cache hit/miss timings (e.g. cache;dur=12). Strip cache-specific entries in production.";
    }
    return null;
  },

  // ── Content-Disposition / downloads ──────────────────────────────────────

  "content-disposition-inline": (_url, headers) => {
    const cd = h(headers, "content-disposition");
    const ct = h(headers, "content-type") ?? "";
    // Scoped to genuinely downloadable document/archive/executable types.
    // Images, audio, and video are *supposed* to render inline (that's the
    // entire point of <img>/<audio>/<video>) and never carry
    // Content-Disposition in normal operation — the previous regex also
    // matched image/audio/video, which meant "add attachment; filename=... to
    // force a download" fired on essentially every image on every site.
    // ref: AUDIT-008#scanner-11
    const isDownloadableDoc =
      /\bapplication\/(?:octet-stream|pdf|zip|x-tar|x-7z|x-rar|msword|vnd\.openxmlformats|x-executable)\b/i.test(
        ct,
      );
    if (cd && /^\s*inline/i.test(cd) && isDownloadableDoc) {
      return `Content-Disposition: inline on binary response (${ct.split(";")[0].trim()}). Browsers will render it in-page, enabling exfiltration via iframes.`;
    }
    if (!cd && isDownloadableDoc) {
      return `No Content-Disposition header on binary response (${ct.split(";")[0].trim()}). Add 'attachment; filename=...' to force a download.`;
    }
    return null;
  },

  // ── Cookie hygiene ───────────────────────────────────────────────────────

  "cookie-too-large": (_url, headers) => {
    const cookies = getSetCookies(headers);
    for (const c of cookies) {
      if (c.length > 4096) {
        return `Set-Cookie header is ${c.length} bytes (limit ~4096). Browsers will silently drop the cookie.`;
      }
    }
    return null;
  },

  "debug-via-cookie": (_url, headers) => {
    // Matching the raw Set-Cookie string let an unrelated multi-flag cookie
    // VALUE that happens to embed "debug=true" (e.g. a serialized
    // preferences cookie) fire this. Isolate the cookie's own name first.
    const cookies = getSetCookies(headers);
    for (const c of cookies) {
      const name = parseCookieName(c);
      if (/x-debug/i.test(name)) {
        return "Debug flag set via cookie: easy to forget when promoting from staging to production.";
      }
      if (/^debug$/i.test(name)) {
        const value = c.split(";")[0].slice(name.length + 1);
        if (/^\s*(?:1|true|yes)\s*$/i.test(value)) {
          return "Debug flag set via cookie: easy to forget when promoting from staging to production.";
        }
      }
    }
    return null;
  },

  // ── Legacy XSS header ────────────────────────────────────────────────────

  "x-xss-protection-block": (_url, headers) => {
    const xss = h(headers, "x-xss-protection");
    if (xss && /1\s*;\s*mode\s*=\s*block/i.test(xss)) {
      return "X-XSS-Protection: 1; mode=block is deprecated. Remove and rely on a strict Content-Security-Policy.";
    }
    // Previously also "fired" (returned a non-null finding) whenever an HTML
    // page correctly omitted the deprecated header — the evidence text even
    // said "that's correct" while still being reported as a finding. Omitting
    // a deprecated header is the recommended state, not something to flag.
    // ref: AUDIT-008#scanner-12
    return null;
  },

  // ── CDN cache / request ID headers ───────────────────────────────────────

  "x-amz-cf-id": (_url, headers) => {
    if (hasHeader(headers, "x-amz-cf-id"))
      return "X-Amz-Cf-Id exposes CloudFront request ID. Strip at the edge via Lambda@Edge if not needed.";
    return null;
  },

  "x-cache-status-cloudflare": (_url, headers) => {
    if (hasHeader(headers, "x-cache-status"))
      return "X-Cache-Status shows whether each answer came from the proxy's cache. Strip it at the proxy if visitors do not need it.";
    return null;
  },

  "x-vercel-cache": (_url, headers) => {
    if (hasHeader(headers, "x-vercel-cache"))
      return "X-Vercel-Cache reveals Vercel edge cache state (HIT/MISS/BYPASS). Drop at the edge or set Cache-Control: private.";
    return null;
  },

  "x-nextjs-cache": (_url, headers) => {
    if (hasHeader(headers, "x-nextjs-cache"))
      return "X-Nextjs-Cache reveals Next.js ISR cache state (HIT/MISS/STALE/BYPASS). Remove in next.config.js for production.";
    return null;
  },

  "x-netlify-cache": (_url, headers) => {
    if (hasHeader(headers, "x-netlify-cache"))
      return "X-Netlify-Cache exposes Netlify CDN cache state (HIT/MISS/PASS/REVALIDATE). Strip via _headers if not needed.";
    return null;
  },

  "x-cache-hits": (_url, headers) => {
    if (hasHeader(headers, "x-cache-hits"))
      return "X-Cache-Hits exposes how often an asset was served from cache. Strip if cache-usage patterns are sensitive.";
    return null;
  },

  // ── RateLimit (draft RFC) ────────────────────────────────────────────────

  "ratelimit-policy-missing": (url, headers) => {
    if (
      hasHeader(headers, "ratelimit-limit") &&
      !hasHeader(headers, "ratelimit-policy")
    ) {
      return "RateLimit-Limit is set without RateLimit-Policy. Clients cannot interpret the window or quota unit.";
    }
    // The description promises checking X-RateLimit-Limit and Retry-After
    // too, but the code only ever checked the newer IETF draft's unprefixed
    // RateLimit-Limit — missing the still-extremely-common legacy
    // X-RateLimit-* convention (GitHub, Twitter/X, and many other
    // well-run APIs use exactly this), which caused false positives against
    // APIs that do emit rate-limit headers, just under the older name.
    // ref: AUDIT-008#scanner-10
    if (
      /^https?:\/\/api\./i.test(url) &&
      !hasHeader(headers, "ratelimit") &&
      !hasHeader(headers, "ratelimit-limit") &&
      !hasHeader(headers, "ratelimit-policy") &&
      !hasHeader(headers, "x-ratelimit-limit") &&
      !hasHeader(headers, "x-rate-limit-limit") &&
      !hasHeader(headers, "retry-after")
    ) {
      return "API endpoint has no RateLimit-* family headers. Consider emitting RateLimit-Limit and RateLimit-Policy.";
    }
    return null;
  },

  // ── Framework dev-mode / debug-console exposure ─────────────────────────

  "nextjs-dev-mode-exposed": (_url, _headers, body) => {
    // What the page loads and the data it was built with. A guide says the same
    // in its text, and its flight payload repeats the text with escaped quotes.
    const dev =
      /^\s*\{[\s\S]*"buildId"\s*:\s*"development"/i.test(body) ||
      hasTagWith(body, "script", NEXT_DEV_ASSET) ||
      hasTagWith(body, "link", NEXT_DEV_ASSET) ||
      tagElements(body, "script").some(
        (script) =>
          /^<script[^>]{0,500}__NEXT_DATA__[^>]{0,500}>[\s\S]*"buildId"\s*:\s*"development"/i.test(
            script,
          ) ||
          /self\.__next_f\.push\(\[1,\s*"0:[\s\S]{0,2000}\\"b\\"\s*:\s*\\"development\\"/i.test(
            script,
          ),
      );
    if (dev) {
      return "Next.js development build artifacts detected in response. The app appears to be running 'next dev' (or an unoptimized dev build) in a publicly reachable environment.";
    }
    return null;
  },

  "dotenv-file-content-leaked": (_url, headers, body) => {
    const ct = h(headers, "content-type") || "";
    if (/text\/html/i.test(ct)) return null;
    // APP_ENV=/APP_DEBUG= alone are not credentials (a status endpoint or a
    // blank .env.example template can echo them harmlessly). Require an
    // actual non-empty secret value on the APP_KEY/DB_PASSWORD line.
    if (/^APP_KEY\s*=\S/m.test(body) || /^DB_PASSWORD\s*=\S/m.test(body)) {
      return "Response body looks like raw .env file content (APP_DEBUG/APP_KEY/DB_PASSWORD-style lines). A real .env file is being served instead of application output.";
    }
    return null;
  },

  "debug-toolbar-assets-exposed": (_url, _headers, body) => {
    // Exclude doc/tutorial context (fenced code blocks, <pre>/<code>) so an
    // install-guide blog post referencing these asset paths doesn't match
    // the same way the toolbar's actually-injected assets would, mirroring
    // the xml-external-entity check in code.ts.
    //
    // Every occurrence is judged at its own offset. Matching once and then
    // clearing the whole page when that single hit sat in a <pre> example
    // meant a documentation snippet near the top of a page masked the
    // toolbar's real, injected asset reference further down: a silent false
    // negative on a page that genuinely was exposing the debugger.
    const isDocContext = (index: number) => {
      const before = body.slice(Math.max(0, index - 200), index).toLowerCase();
      return /<code|<pre|```|example|documentation/i.test(before);
    };
    const hasRealReference = (pattern: RegExp) => {
      for (const m of body.matchAll(pattern)) {
        if (typeof m.index === "number" && !isDocContext(m.index)) return true;
      }
      return false;
    };
    if (hasRealReference(/\/static\/debug_toolbar\/|djDebug/gi)) {
      return "Django Debug Toolbar assets referenced in page output. The toolbar is active on a publicly reachable page.";
    }
    if (hasRealReference(/_debugbar\/assets|phpdebugbar/gi)) {
      return "Laravel Debugbar / PHP Debug Bar assets referenced in page output. The debugger is active on a publicly reachable page.";
    }
    return null;
  },

  "apache-htaccess-content-leaked": (_url, headers, body) => {
    const ct = h(headers, "content-type") || "";
    if (/text\/html/i.test(ct)) return null;
    if (
      // [ \t]*, not \s*: under the m flag \s* crosses lines, so every line
      // start rescanned all the blank lines after it (quadratic on a body of
      // blank lines). A directive's indentation never spans a line.
      /^[ \t]*(?:RewriteEngine\s+On|Options\s[^\n]{0,80}-Indexes|AuthUserFile\s+["'/]|<Files\s+(?![\w:-]+=))/im.test(
        body,
      ) &&
      opensWithApacheDirective(body) &&
      !/<html/i.test(body)
    ) {
      return "Response body looks like a raw Apache .htaccess file (RewriteEngine/Options/<Files> directives) being served as a document instead of being processed as server config.";
    }
    return null;
  },

  "spring-boot-h2-console-exposed": (_url, _headers, body) => {
    if (
      /<title>\s*H2 Console\s*<\/title>/i.test(body) &&
      // The start page moves on to login.jsp and that form posts to login.do.
      // A guide has the title without either, and so does the console's own
      // answer when it refuses visitors from other machines.
      /(?:\baction|\blocation\.href)\s*=\s*["'][^"'\s<>]{0,200}login\.(?:do|jsp)/i.test(
        body,
      )
    ) {
      return "Spring Boot H2 database web console is reachable. This provides direct SQL access to the application's database.";
    }
    return null;
  },

  "phpmyadmin-login-exposed": (_url, _headers, body) => {
    // The field itself, not a post that shows it, and a title that may open
    // with the server's own name.
    if (
      /<title[^>]{0,200}>[^<]{0,300}phpMyAdmin/i.test(body) &&
      hasTagWith(body, "input", /\sname=["']?pma_username\b/i)
    ) {
      return "phpMyAdmin login page is directly reachable. Restrict access via IP allowlist or VPN.";
    }
    return null;
  },
};
