/**
 * Shared same-origin page discovery for the two crawl pipelines.
 *
 * Both the background crawl job (lib/scanner/execute-crawl-scan.ts) and the
 * page-picker endpoint (app/api/v3/scan/crawl/discover/route.ts) call this, so
 * the picker surfaces exactly the pages a later scan would crawl. Two URL
 * sources feed one deduped set:
 *
 *   1. The site's sitemap: /sitemap.xml, any Sitemap: directive in
 *      /robots.txt, and (when the sitemap is an INDEX) its child sitemaps.
 *      These URLs are LISTED without being fetched, so a sitemap that names
 *      hundreds of pages costs only a handful of document fetches.
 *   2. A depth-bounded link crawl from the entry page, so a page discovered at
 *      depth 1 (say /docs) is itself crawled for its own children (/docs/x),
 *      not treated as a dead end.
 *
 * Every hop goes through safeFetch (SSRF-safe) pinned to the entry hostname,
 * so a redirect can never walk off-host and no subdomain or cross-host URL
 * ever enters the set. Sitemap handling is best-effort: any failure degrades
 * to link-crawling only and never throws.
 */
import { guardedCheck, wasCutOff } from "./check-guard";
import { isIP } from "node:net";
import { safeFetch } from "./safe-fetch";
import { safeReadBody } from "./read-bounded-body";
import type { ScanSessionBinding } from "./auth/types";
import { decodeEntities } from "./html/tokenizer";
import { canonicalPageUrl, isSamePageUrl } from "./page-url";
import { SCANNER_UA_PRODUCT } from "./user-agent";

/**
 * The User-Agent this crawler sends. It is also the token a site's robots.txt
 * names to fence VulnRadar out of specific paths (see parseRobots): a group
 * whose `User-agent:` is a substring of this string, e.g. `User-agent: VulnRadar`.
 */
const CRAWLER_UA = `${SCANNER_UA_PRODUCT} (Crawler)`;

/**
 * How deep the link crawl follows links from the entry page. Depth 0 is the
 * entry URL, depth 1 its direct links, and so on. A local constant, not a
 * runtime setting: it is a structural crawl invariant (a discovered page must
 * be crawled for ITS links too), and the page cap plus the fetch budget below
 * already govern volume.
 */
export const CRAWL_MAX_DEPTH = 3;

/**
 * Hard cap on how many pages the link crawl actually FETCHES to extract links,
 * independent of how many URLs end up listed. Sitemap-listed URLs do not count
 * against this: they are cheap because they are read from a sitemap, not
 * fetched. This keeps an interactive discovery request responsive even when
 * the return cap (maxPages) is large.
 */
const MAX_LINK_CRAWL_FETCHES = 30;

/**
 * How many of a single page's links get enqueued for their OWN link crawl.
 * Every same-origin link is still LISTED; this only bounds how much of the
 * fetch budget one hub page may consume, so the budget spreads across depth
 * instead of being spent entirely on the entry page's direct links.
 */
const MAX_ENQUEUE_PER_PAGE = 12;

/** At most this many sitemap documents (the index plus its children). */
const MAX_SITEMAP_DOCUMENTS = 10;
/** At most this many rules are kept, and this much of a rule or a path compared. */
const MAX_ROBOTS_RULES = 10_000;
const MAX_ROBOTS_RULE_CHARS = 2000;
/** RFC 9309 asks for at least 500 KiB of a robots.txt to be read. */
const ROBOTS_MAX_BYTES = 512 * 1024;
/** How much of a sitemap document is read before parsing stops. */
const SITEMAP_BODY_MAX_BYTES = 4 * 1024 * 1024;

const SKIP_EXTENSIONS =
  /\.(png|jpg|jpeg|gif|svg|webp|ico|css|js|mjs|cjs|woff2?|ttf|eot|otf|pdf|zip|tar|gz|mp4|mp3|wav|ogg|webm|avif|map|xml|rss|atom|json|wasm|txt)$/i;
// The sitemap and robots files are URL SOURCES, not scan targets, so a URL
// that points AT one is excluded from the listed page set here even though the
// crawler reads them for links.
const SKIP_PATH_SEGMENTS =
  /(\/_next\/|\/static\/|\/assets\/|\/api\/|\/favicon|\/robots\.txt|\/sitemap|\/manifest|\/sw\.js|\/workbox)/i;

/**
 * Cloudflare's reserved path, answered at its edge on every site behind it
 * (/cdn-cgi/l/email-protection is linked by its own email rewriting). The
 * pages under it are not the site's, and its owner cannot change them.
 */
const CLOUDFLARE_PATH = /^\/cdn-cgi\//i;

export interface CrawlDiscoverySettings {
  /** Maximum URLs to return (the listed/scannable page cap). */
  maxPages: number;
  /** Per-page fetch abort timeout in ms. */
  fetchTimeoutMs: number;
  /** Bytes read from a page body before link extraction stops. */
  maxBodySize: number;
  /** Overrides CRAWL_MAX_DEPTH when set. */
  maxDepth?: number;
  /** Told when a sitemap or a page took too long to read for its links. */
  onCutOff?: () => void;
}

function isCleanUrl(href: string): boolean {
  // Skip anything with encoded brackets, regex-like patterns, or non-printable chars
  if (
    /[%[\]{}|\\^`<>]/.test(href) &&
    /%5[bBdD]|%5[eE]|%7[bBdD]|%3[eE]|%3[cC]/.test(href)
  )
    return false;
  if (href.startsWith("data:")) return false;
  if (!href || href === "#" || href.startsWith("#")) return false;
  if (
    href.startsWith("mailto:") ||
    href.startsWith("tel:") ||
    href.startsWith("javascript:") ||
    href.startsWith("vbscript:")
  )
    return false;
  return true;
}

/** A same-origin http(s) URL that is a real scan target (not an asset/api/sitemap). */
function isSameOriginPageUrl(resolved: URL, entryHostname: string): boolean {
  if (resolved.protocol !== "http:" && resolved.protocol !== "https:")
    return false;
  if (resolved.hostname !== entryHostname) return false;
  if (CLOUDFLARE_PATH.test(resolved.pathname)) return false;
  const fullPath = resolved.pathname + resolved.search;
  if (SKIP_PATH_SEGMENTS.test(fullPath)) return false;
  if (SKIP_EXTENSIONS.test(resolved.pathname)) return false;
  return true;
}

/** Query parameters that only say where to go after a login or a form. */
const RETURN_PARAMS =
  /^(redirect|redirect_?(to|uri|url)|return|return_?(to|uri|url|path)|next|continue|callback_?url|dest|destination|from)$/i;

/**
 * Drop the hash, a trailing slash and a return address; keep origin, path and
 * the rest of the query. /login?redirect=/history and /login?redirect=/docs are
 * one login page, and listing both charged the quota twice for it. Only a value
 * that is itself a path or an http(s) URL goes, so ?next=2 stays its own page.
 */
function normalizePageUrl(u: URL): string {
  const page = new URL(u);
  for (const [name, value] of u.searchParams) {
    if (RETURN_PARAMS.test(name) && /^(\/|https?:\/\/)/i.test(value)) {
      page.searchParams.delete(name);
    }
  }
  return canonicalPageUrl(page);
}

/**
 * A host in the one spelling two names for it compare equal in: lower case,
 * no trailing dot, no IPv6 brackets. URL parsing already lower-cases and
 * punycodes, but it keeps the root-label dot, so `example.com.` and
 * `example.com` are the same host that a plain `===` called different.
 */
export function normalizeHost(hostname: string): string {
  return hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
}

/**
 * Whether `url` is on `hostname`, compared by normalised host. The crawl pins
 * every fetch to the entry host, so a response that reports another one is
 * either a redirect it must not follow or a connection detail it must not
 * mistake for one. Unparseable input is not on any host.
 */
export function isSameHost(url: string, hostname: string): boolean {
  try {
    return normalizeHost(new URL(url).hostname) === normalizeHost(hostname);
  } catch {
    return false;
  }
}

/**
 * `url` with its host spelled the way the crawl spells the entry host. Called
 * only after isSameHost has said they are one host, so the result is the same
 * page under the spelling the same-origin checks compare against.
 */
function respellHost(url: string, hostname: string): string {
  const respelled = new URL(url);
  respelled.hostname = hostname;
  return respelled.href;
}

/**
 * The page a fetch ended up on, when that differs from the page the crawl
 * asked for, and `undefined` when there is nothing to tell the detectors.
 *
 * Two things look like a redirect here and are not. The same page spelled two
 * ways (`https://example.com` against `https://example.com/`) is compared by
 * canonical page identity, not by string. And for a plain-http target safeFetch
 * connects to the resolved IP and puts the real name in the Host header, so a
 * response can report a bare IP for a request that named a host. safeFetch
 * rejects every cross-host redirect, so an IP landing under a named request is
 * always that pin and never a real hop. Handing it on made every http page look
 * redirected to an IP, and the detectors then judged the page against the
 * wrong origin.
 */
export function landedPageUrl(
  requested: string,
  finalUrl: string | null | undefined,
): string | undefined {
  if (!finalUrl) return undefined;
  let from: URL;
  let to: URL;
  try {
    from = new URL(requested);
    to = new URL(finalUrl);
  } catch {
    return undefined;
  }
  const fromHost = normalizeHost(from.hostname);
  const toHost = normalizeHost(to.hostname);
  if (toHost !== fromHost && isIP(toHost) !== 0 && isIP(fromHost) === 0) {
    return undefined;
  }
  return isSamePageUrl(requested, finalUrl) ? undefined : finalUrl;
}

/**
 * safeFetch pinned to the entry hostname. The session is passed as the 4th
 * argument only when present, so an unauthenticated crawl calls safeFetch with
 * exactly three arguments (safeFetch scopes an authenticated session to
 * same-origin hops internally).
 */
async function pinnedFetch(
  url: string,
  entryHostname: string,
  fetchTimeoutMs: number,
  session?: ScanSessionBinding,
): Promise<Response> {
  const init: RequestInit = {
    method: "GET",
    headers: { "User-Agent": CRAWLER_UA },
    redirect: "follow",
    signal: AbortSignal.timeout(fetchTimeoutMs),
  };
  return session
    ? safeFetch(url, init, [entryHostname], session)
    : safeFetch(url, init, [entryHostname]);
}

function extractSitemapLocs(xml: string): string[] {
  const locs: string[] = [];
  const re = /<loc>([^<]*)<\/loc>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const loc = m[1].trim();
    if (loc) locs.push(decodeEntities(loc));
  }
  return locs;
}

function isSitemapIndex(xml: string): boolean {
  return /<sitemapindex[\s>]/i.test(xml);
}

export interface RobotsRules {
  /** Same-origin Sitemap: document URLs named in robots.txt. */
  sitemaps: string[];
  /** Disallow path rules from group(s) that name THIS crawler (never `*`). */
  disallows: string[];
}

/**
 * Parse robots.txt into its Sitemap: URLs and the Disallow rules that apply to
 * THIS crawler. A Disallow applies only when its group's `User-agent:` names us
 * specifically -- the value is a case-insensitive substring of our UA, e.g.
 * `User-agent: VulnRadar` -- never the blanket `*`. A security scanner should
 * not be fenced out of an authorized target by a site's generic bot policy; it
 * steps aside only when the owner names VulnRadar, which is the documented way
 * to keep pages (e.g. large SEO surfaces) out of a scan. Grouping follows the
 * standard: consecutive User-agent lines share a group until the first rule
 * line, after which the next User-agent line starts a new group.
 */
export function parseRobots(text: string, ua: string): RobotsRules {
  const uaLower = ua.toLowerCase();
  const sitemaps: string[] = [];
  const disallows: string[] = [];
  let groupApplies = false;
  let sawRule = false;

  for (const rawLine of text.split(/\r?\n/)) {
    const hash = rawLine.indexOf("#");
    const line = (hash === -1 ? rawLine : rawLine.slice(0, hash)).trim();
    if (!line) continue;
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (field === "sitemap") {
      if (value && sitemaps.length < MAX_ROBOTS_RULES) sitemaps.push(value);
      continue;
    }
    if (field === "user-agent") {
      // A User-agent line after a rule line starts a fresh group.
      if (sawRule) {
        groupApplies = false;
        sawRule = false;
      }
      if (value && value !== "*" && uaLower.includes(value.toLowerCase())) {
        groupApplies = true;
      }
      continue;
    }
    if (field === "disallow") {
      sawRule = true;
      if (
        groupApplies &&
        value &&
        value.length <= MAX_ROBOTS_RULE_CHARS &&
        disallows.length < MAX_ROBOTS_RULES
      ) {
        disallows.push(value);
      }
      continue;
    }
    if (field === "allow" || field === "crawl-delay") {
      sawRule = true;
    }
  }
  return { sitemaps, disallows };
}

/** robots.txt path match: prefix by default, `*` = any run, trailing `$` = end anchor. */
function matchesRobotsRule(pathname: string, rule: string): boolean {
  if (!rule.startsWith("/")) return false;
  const anchored = rule.endsWith("$");
  const core = anchored ? rule.slice(0, -1) : rule;
  if (!core.includes("*")) {
    return anchored ? pathname === core : pathname.startsWith(core);
  }
  // security: this used to compile each `*` to `.*` and hand the result to
  // RegExp. That is exponential on a crafted rule, because every `.*` can
  // backtrack against every other: measured 45ms at 5 wildcards, 1.5s at 7,
  // 9s at 8, and 35 MINUTES at 10 wildcards against a 61-character path.
  // The rule comes from the scanned site's own robots.txt, so any target
  // could freeze the scan worker's event loop, and isPathDisallowed runs the
  // whole rule set per discovered URL. (The same hazard is noted a few lines
  // below for the anchor regex, where it was already fixed.)
  //
  // Glob matching needs no backtracking: match the first segment as a
  // prefix, then take the leftmost occurrence of each middle segment, then
  // check the tail. Leftmost is optimal here because `*` matches anything
  // including nothing, so an earlier match never rules out a later one.
  const parts = core.split("*");

  if (!pathname.startsWith(parts[0])) return false;
  let pos = parts[0].length;

  for (let i = 1; i < parts.length - 1; i++) {
    const seg = parts[i];
    if (!seg) continue;
    const idx = pathname.indexOf(seg, pos);
    if (idx === -1) return false;
    pos = idx + seg.length;
  }

  const tail = parts[parts.length - 1];
  if (!tail) return true; // rule ends in `*`: anything left over matches
  return anchored
    ? pathname.endsWith(tail) && pathname.length - tail.length >= pos
    : pathname.indexOf(tail, pos) !== -1;
}

export function isPathDisallowed(
  pathname: string,
  disallows: string[],
): boolean {
  const path = pathname.slice(0, MAX_ROBOTS_RULE_CHARS);
  return disallows.some((rule) => matchesRobotsRule(path, rule));
}

/**
 * Fetch and parse /robots.txt for both its Sitemap: URLs and the Disallow rules
 * naming this crawler. Best-effort: any failure yields empty rules, so a
 * missing or unreadable robots.txt never blocks discovery.
 */
async function readRobots(
  origin: string,
  entryHostname: string,
  fetchTimeoutMs: number,
  session?: ScanSessionBinding,
): Promise<RobotsRules> {
  const empty: RobotsRules = { sitemaps: [], disallows: [] };
  try {
    const res = await pinnedFetch(
      origin + "/robots.txt",
      entryHostname,
      fetchTimeoutMs,
      session,
    );
    if (!isSameHost(res.url, entryHostname)) return empty;
    if (!res.ok) return empty;
    const text = await safeReadBody(res, ROBOTS_MAX_BYTES);
    return parseRobots(text, CRAWLER_UA);
  } catch {
    return empty;
  }
}

/**
 * Collect same-origin page URLs from the site's sitemap(s). Follows a sitemap
 * index to its children, honors a robots.txt Sitemap directive, and keeps only
 * same-origin http(s) page URLs (never the sitemap files themselves, never a
 * subdomain or other host). Best-effort and bounded; never throws.
 */
export async function collectSitemapUrls(
  startUrl: string,
  settings: CrawlDiscoverySettings,
  session?: ScanSessionBinding,
  robots?: RobotsRules,
): Promise<string[]> {
  let origin: string;
  let entryHostname: string;
  try {
    const u = new URL(startUrl);
    origin = u.origin;
    entryHostname = u.hostname;
  } catch {
    return [];
  }
  const { fetchTimeoutMs, maxPages } = settings;

  const rules =
    robots ??
    (await readRobots(origin, entryHostname, fetchTimeoutMs, session));

  const listed = new Set([origin + "/sitemap.xml"]);
  for (const s of rules.sitemaps) {
    if (listed.size >= MAX_SITEMAP_DOCUMENTS) break;
    try {
      const su = new URL(s, origin);
      if (
        (su.protocol === "http:" || su.protocol === "https:") &&
        su.hostname === entryHostname
      ) {
        listed.add(su.href);
      }
    } catch {
      /* skip a malformed Sitemap: line */
    }
  }

  const docQueue = [...listed];
  const pages: string[] = [];
  const seenPages = new Set<string>();
  const fetchedDocs = new Set<string>();
  let docsFetched = 0;

  const readSitemap = (text: string, finalUrl: string): void => {
    const index = isSitemapIndex(text);
    for (const loc of extractSitemapLocs(text)) {
      let resolved: URL;
      try {
        resolved = new URL(loc, finalUrl);
      } catch {
        continue;
      }
      if (resolved.protocol !== "http:" && resolved.protocol !== "https:")
        continue;
      if (resolved.hostname !== entryHostname) continue;

      if (index) {
        // A child sitemap document to follow.
        if (
          !fetchedDocs.has(resolved.href) &&
          !docQueue.includes(resolved.href) &&
          docQueue.length + docsFetched < MAX_SITEMAP_DOCUMENTS
        ) {
          docQueue.push(resolved.href);
        }
        continue;
      }

      if (!isSameOriginPageUrl(resolved, entryHostname)) continue;
      if (pages.length >= maxPages) break;
      const normalized = normalizePageUrl(resolved);
      if (seenPages.has(normalized)) continue;
      if (isPathDisallowed(resolved.pathname, rules.disallows)) continue;
      seenPages.add(normalized);
      pages.push(normalized);
    }
  };

  while (
    docQueue.length > 0 &&
    docsFetched < MAX_SITEMAP_DOCUMENTS &&
    pages.length < maxPages
  ) {
    const docUrl = docQueue.shift()!;
    if (fetchedDocs.has(docUrl)) continue;
    fetchedDocs.add(docUrl);

    let text: string;
    let finalUrl: string;
    try {
      const res = await pinnedFetch(
        docUrl,
        entryHostname,
        fetchTimeoutMs,
        session,
      );
      if (!isSameHost(res.url, entryHostname)) continue;
      if (!res.ok) continue;
      finalUrl = respellHost(res.url, entryHostname);
      text = await safeReadBody(res, SITEMAP_BODY_MAX_BYTES);
    } catch {
      continue;
    }
    docsFetched++;

    // It gets the time of one check. The pages found by then are kept.
    try {
      guardedCheck(() => readSitemap(text, finalUrl), Infinity);
    } catch (err) {
      if (!wasCutOff(err)) throw err;
      settings.onCutOff?.();
    }
  }

  return pages;
}

/**
 * Discover same-origin pages from `startUrl`: sitemap URLs first (listed
 * cheaply), then a depth-bounded, budget-bounded link crawl. Returns a deduped
 * list beginning with `startUrl`. Same-origin only, SSRF-safe, best-effort.
 */
export async function discoverPages(
  startUrl: string,
  settings: CrawlDiscoverySettings,
  session?: ScanSessionBinding,
): Promise<string[]> {
  const { fetchTimeoutMs, maxBodySize } = settings;
  const maxPages = settings.maxPages;
  const maxDepth = settings.maxDepth ?? CRAWL_MAX_DEPTH;

  let entryHostname: string;
  try {
    entryHostname = new URL(startUrl).hostname;
  } catch {
    return [startUrl];
  }

  // Seeded canonical, like every page found below: "/blog/" and the "/blog"
  // a link to it normalises to are one page, and the raw spelling used to list
  // it twice (scanned, charged and saved twice).
  const seedUrl = canonicalPageUrl(startUrl);
  const visited = new Set<string>([seedUrl]);
  const found: string[] = [seedUrl];
  const queue: Array<{ url: string; depth: number }> = [
    { url: startUrl, depth: 0 },
  ];

  // Read robots.txt once: its Sitemap: URLs feed discovery, and any Disallow
  // rule that names VulnRadar specifically fences our crawler out of that path
  // (a site's supported way to keep pages -- e.g. large SEO surfaces -- out of
  // a scan; see parseRobots). Best-effort; empty rules on any failure.
  let robots: RobotsRules = { sitemaps: [], disallows: [] };
  try {
    robots = await readRobots(
      new URL(startUrl).origin,
      entryHostname,
      fetchTimeoutMs,
      session,
    );
  } catch {
    /* best-effort */
  }

  // Seed from the sitemap: list every same-origin page it names (cheap, no
  // per-URL fetch), and queue a bounded number of them so their own links are
  // followed too.
  let sitemapUrls: string[] = [];
  try {
    sitemapUrls = await collectSitemapUrls(startUrl, settings, session, robots);
  } catch {
    /* best-effort */
  }
  let sitemapEnqueued = 0;
  for (const su of sitemapUrls) {
    if (found.length >= maxPages) break;
    if (visited.has(su)) continue;
    visited.add(su);
    found.push(su);
    if (sitemapEnqueued < MAX_ENQUEUE_PER_PAGE && maxDepth > 1) {
      queue.push({ url: su, depth: 1 });
      sitemapEnqueued++;
    }
  }

  let fetches = 0;
  while (
    queue.length > 0 &&
    found.length < maxPages &&
    fetches < MAX_LINK_CRAWL_FETCHES
  ) {
    const { url, depth } = queue.shift()!;
    if (depth >= maxDepth) continue; // deep enough: no point fetching for more links

    let res: Response;
    try {
      if (!url.startsWith("http://") && !url.startsWith("https://")) continue;
      let urlObj: URL;
      try {
        urlObj = new URL(url);
      } catch {
        continue;
      }
      if (urlObj.protocol !== "http:" && urlObj.protocol !== "https:") continue;
      if (urlObj.hostname !== entryHostname) continue;

      fetches++;
      res = await pinnedFetch(
        urlObj.href,
        entryHostname,
        fetchTimeoutMs,
        session,
      );
    } catch {
      continue; // timeout or network error: skip this page
    }

    try {
      // Only follow a redirect that stayed on the entry host, compared by
      // normalised host so a trailing-dot spelling is not a different site.
      if (!isSameHost(res.url, entryHostname)) continue;
      // Re-spelled with the entry host, so the page listed below and every
      // link resolved against it carry the host the rest of the crawl uses
      // rather than a trailing-dot variant of it.
      const actualUrl = respellHost(res.url, entryHostname);
      const redirectedUrl = new URL(actualUrl);

      // A same-host redirect to a new path is itself a discovered page, and
      // the address that only redirects there is not: a signed-out crawl listed
      // /dashboard, /history and /login, and scanned the login page three
      // times. The start page stays, it is the address the person gave.
      const redirectNormalized = normalizePageUrl(redirectedUrl);
      const listedAs = canonicalPageUrl(url);
      if (redirectNormalized !== listedAs && listedAs !== seedUrl) {
        const at = found.indexOf(listedAs);
        if (at !== -1) found.splice(at, 1);
      }
      if (CLOUDFLARE_PATH.test(redirectedUrl.pathname)) continue;
      if (!visited.has(redirectNormalized) && found.length < maxPages) {
        visited.add(redirectNormalized);
        found.push(redirectNormalized);
      }

      const contentType = res.headers.get("content-type") || "";
      if (!contentType.includes("text/html")) continue;

      const body = await safeReadBody(res, maxBodySize);

      let enqueuedFromThisPage = 0;
      // Gap before href= is bounded ({0,2000}, not *) so a body of many "<a "
      // tokens with no ">" and no href can't drive O(n^2) backtracking that
      // hangs the crawl worker's event loop (measured ~30s on 200KB with the
      // unbounded form). No real anchor carries 2000+ chars of attributes
      // before href, so this matches every legitimate link.
      // A "#" ends the match unless it opens a numeric entity: &#38; is an
      // ampersand in the address, not the start of a fragment.
      const anchorRegex =
        /<a\s[^>]{0,2000}href=["']((?:[^"'#]|&#(?=x?[\da-f]))+?)["']/gi;
      const readLinks = (): void => {
        let match: RegExpExecArray | null;
        while ((match = anchorRegex.exec(body)) !== null) {
          const href = decodeEntities(match[1]).trim();
          if (!isCleanUrl(href)) continue;
          if (SKIP_EXTENSIONS.test(href)) continue;

          let resolved: URL;
          try {
            resolved = new URL(href, actualUrl);
          } catch {
            continue;
          }
          if (!isSameOriginPageUrl(resolved, entryHostname)) continue;
          if (isPathDisallowed(resolved.pathname, robots.disallows)) continue;

          const normalized = normalizePageUrl(resolved);
          if (visited.has(normalized)) continue;
          if (found.length >= maxPages) break;

          // List it, and (bounded per page + by depth) queue it so its own
          // children are discovered too.
          visited.add(normalized);
          found.push(normalized);
          if (
            enqueuedFromThisPage < MAX_ENQUEUE_PER_PAGE &&
            depth + 1 < maxDepth
          ) {
            queue.push({ url: normalized, depth: depth + 1 });
            enqueuedFromThisPage++;
          }
        }
      };
      guardedCheck(readLinks, Infinity);
    } catch (err) {
      /* body read or parse hiccup, or a page that took too long: keep whatever was found */
      if (wasCutOff(err)) settings.onCutOff?.();
    }
  }

  return found;
}
