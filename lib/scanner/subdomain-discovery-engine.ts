/**
 * SUBDOMAIN DISCOVERY ENGINE
 *
 * The passive-source aggregation + DNS brute-force + reachability pipeline
 * that powers subdomain discovery. Extracted verbatim from the POST
 * /api/v3/scan/discover route so it can be driven from two callers with
 * identical behavior:
 *
 *   1. The manual route (app/api/v3/scan/discover/route.ts), which keeps all
 *      of its auth / rate-limit / SSRF / input validation and simply calls
 *      discoverSubdomainsForRoot() on a cache miss.
 *   2. The automatic in-scan capture (lib/scanner/subdomain-auto.ts), which
 *      runs the same engine best-effort during every scan so the subdomain
 *      panel is populated without the user pressing "Discover".
 *
 * Both share the same per-domain DB cache (subdomain_cache), so a domain
 * discovered once -- by either path -- is served instantly to the other.
 *
 * dns/promises is imported as the default export (not a namespace) to match
 * the discover route's original import style and its test's module mock.
 */

import dns from "dns/promises";
import { randomBytes } from "node:crypto";
import pool from "@/lib/database/db";
import { checkAccessRules } from "@/lib/scanner/access-rules";
import {
  pinToResolvedIp,
  safeFetch,
  validateScanTarget,
} from "@/lib/scanner/safe-fetch";
import { safeReadBody } from "@/lib/scanner/read-bounded-body";
import { getSetting } from "@/lib/config/runtime-config";
import { escapeRegExp } from "@/lib/utils/escape";
import { withDeadline } from "@/lib/scanner/_helpers";
import { setDiscoveryStage } from "@/lib/scanner/discovery-progress";
import { SCANNER_UA, SCANNER_UA_DISCOVERY } from "@/lib/scanner/user-agent";
import type {
  DiscoveredSubdomain,
  DiscoveryResult,
} from "@/lib/scanner/subdomain-types";

// Hard backstop on any single passive source. Each source also sets its own
// (smaller) AbortSignal.timeout; this is the belt-and-suspenders ceiling that
// guarantees one hung source can never stall the whole sweep, even if it
// ignores its abort. Kept just above the largest per-source timeout (crt.sh,
// 15s) so a healthy-but-slow source is never cut short by the backstop.
const PASSIVE_SOURCE_CEILING_MS = 16_000;

// ─── Cache (subdomain_cache table) ─────────────────────────
// TTL is admin-configurable (SUBDOMAIN_CACHE_TTL_HOURS); shared with the
// read-only lookup in lib/scanner/subdomain-cache.ts and the cleanup job's
// housekeeping delete in lib/database/cleanup.ts, which all read/write the
// same subdomain_cache table.

interface CacheResult {
  subdomains: DiscoveredSubdomain[];
  cachedAt: string;
  expiresAt: string;
}

export async function getCachedSubdomains(
  domain: string,
): Promise<CacheResult | null> {
  try {
    const cacheTtlHours = await getSetting("SUBDOMAIN_CACHE_TTL_HOURS");
    const result = await pool.query(
      `SELECT subdomains, cached_at,
              cached_at + ($2 * INTERVAL '1 hour') as expires_at
       FROM subdomain_cache
       WHERE domain = $1 AND cached_at > NOW() - ($2 * INTERVAL '1 hour')`,
      [domain, cacheTtlHours],
    );
    if (result.rows[0]?.subdomains) {
      return {
        subdomains: result.rows[0].subdomains as DiscoveredSubdomain[],
        cachedAt: result.rows[0].cached_at,
        expiresAt: result.rows[0].expires_at,
      };
    }
  } catch (err) {
    console.error("[Discover] getCachedSubdomains error:", err);
  }
  return null;
}

async function cacheSubdomains(
  domain: string,
  subdomains: DiscoveredSubdomain[],
) {
  try {
    await pool.query(
      `INSERT INTO subdomain_cache (domain, subdomains, cached_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (domain) DO UPDATE SET subdomains = $2::jsonb, cached_at = NOW()`,
      [domain, JSON.stringify(subdomains)],
    );
  } catch (err) {
    console.error("[Discover] cacheSubdomains error:", err);
  }
}

// 150+ common subdomain prefixes, all resolved via parallel DNS (no sequential overhead)
const BRUTE_FORCE_PREFIXES = [
  // Core infrastructure
  "www",
  "www2",
  "www3",
  "mail",
  "mail2",
  "smtp",
  "imap",
  "pop",
  "pop3",
  "mx",
  "email",
  "webmail",
  "api",
  "api2",
  "api-v2",
  "app",
  "app2",
  "web",
  "web1",
  "web2",
  "ftp",
  "sftp",
  "ssh",
  // Environments
  "dev",
  "dev2",
  "staging",
  "stage",
  "test",
  "testing",
  "qa",
  "uat",
  "sandbox",
  "beta",
  "alpha",
  "demo",
  "preview",
  "canary",
  "preprod",
  "prod",
  "live",
  // Admin & management
  "admin",
  "admin2",
  "administrator",
  "panel",
  "cpanel",
  "whm",
  "webmin",
  "manage",
  "manager",
  "console",
  "portal",
  "dashboard",
  "backoffice",
  "cms",
  // CDN & assets
  "cdn",
  "cdn2",
  "assets",
  "static",
  "media",
  "images",
  "img",
  "files",
  "upload",
  "downloads",
  "dl",
  "s3",
  "storage",
  "cache",
  "edge",
  // Services
  "blog",
  "shop",
  "store",
  "forum",
  "community",
  "wiki",
  "docs",
  "documentation",
  "help",
  "support",
  "kb",
  "faq",
  "status",
  "health",
  "monitor",
  "monitoring",
  "metrics",
  "analytics",
  // Auth & security
  "auth",
  "login",
  "sso",
  "oauth",
  "id",
  "identity",
  "accounts",
  "account",
  "secure",
  "vpn",
  "gateway",
  "proxy",
  "waf",
  // Networking
  "ns1",
  "ns2",
  "ns3",
  "ns4",
  "dns",
  "dns1",
  "dns2",
  "m",
  "mobile",
  // Collaboration
  "chat",
  "slack",
  "meet",
  "conference",
  "video",
  "voip",
  "sip",
  "pbx",
  // DevOps & CI/CD
  "git",
  "gitlab",
  "github",
  "svn",
  "repo",
  "jenkins",
  "ci",
  "cd",
  "build",
  "deploy",
  "release",
  "docker",
  "k8s",
  "registry",
  // Monitoring & logging
  "grafana",
  "kibana",
  "elastic",
  "prometheus",
  "nagios",
  "zabbix",
  "sentry",
  "logs",
  "log",
  // Databases
  "db",
  "db2",
  "database",
  "mysql",
  "postgres",
  "mongo",
  "redis",
  "sql",
  // Messaging
  "rabbitmq",
  "kafka",
  "mq",
  "queue",
  // Regional
  "us",
  "eu",
  "ap",
  // Business
  "crm",
  "erp",
  "hr",
  "billing",
  "pay",
  "payment",
  "checkout",
  "search",
  "report",
  "reports",
  "internal",
  "intranet",
  "extranet",
  "corp",
  "news",
  "press",
  "events",
  "calendar",
  "jobs",
  "careers",
  "partners",
  "affiliate",
  "feedback",
  "forms",
  "contact",
  "remote",
  "office",
  "workspace",
  "backup",
  "bak",
  "dr",
  "old",
  "new",
  "legacy",
  "v1",
  "v2",
];

/**
 * Run the full discovery pipeline for an already-validated registrable
 * domain and return the response body. Assumes the caller has already done
 * auth / rate-limiting / SSRF validation of the originating URL -- this is
 * the shared core, not the request boundary.
 *
 * `requestId` (optional) drives the live progress side channel
 * (lib/scanner/discovery-progress.ts) for the manual flow's progress bar;
 * the auto path passes none.
 */
export async function discoverSubdomainsForRoot(
  rootDomain: string,
  opts: { requestId?: string | null } = {},
): Promise<DiscoveryResult> {
  const { requestId = null } = opts;

  // Run all passive data sources in parallel. Every source is best-effort and
  // self-bounded (runPassiveSource can neither throw nor exceed
  // PASSIVE_SOURCE_CEILING_MS), so a slow or broken source degrades to fewer
  // results and adding more sources only ever adds coverage, never latency or
  // a failure mode for the whole sweep. allSettled is the aggregation boundary
  // even though runPassiveSource never rejects.
  setDiscoveryStage(requestId, "querying_sources");
  const passiveSettled = await Promise.allSettled(
    PASSIVE_SOURCES.map(({ label, fetch: fn }) =>
      runPassiveSource(label, fn, rootDomain),
    ),
  );

  // Collect all passive subdomains with their sources
  const passiveMap = new Map<string, string[]>();

  function addPassive(subs: string[], source: string) {
    for (const s of subs) {
      const clean = s.toLowerCase().trim();
      if (!clean || !clean.endsWith(`.${rootDomain}`)) continue;
      if (clean.includes("*") || clean.includes(" ") || clean.includes("@"))
        continue;
      const existing = passiveMap.get(clean);
      if (existing) {
        if (!existing.includes(source)) existing.push(source);
      } else {
        passiveMap.set(clean, [source]);
      }
    }
  }

  // Per-source counts for the response `sources` roll-up, tagging each host
  // with the source that found it. Insertion order follows PASSIVE_SOURCES so
  // the UI badge row reads crt.sh, hackertarget, ... in a stable order.
  const sourceCounts: Record<string, number> = {};
  for (const settled of passiveSettled) {
    // runPassiveSource never rejects; the rejected branch is belt-and-suspenders.
    const { label, hosts } =
      settled.status === "fulfilled"
        ? settled.value
        : { label: "", hosts: [] as string[] };
    if (!label) continue;
    sourceCounts[label] = hosts.length;
    addPassive(hosts, label);
  }

  // Brute-force DNS: check common prefixes in parallel (fast, DNS-only)
  setDiscoveryStage(requestId, "brute_force");
  // A zone with a wildcard record answers every label, so each prefix would
  // "resolve" to the same server and the reachability pass would send it a
  // HEAD per prefix. Anyone can publish `*.their-zone A <someone else>`, so
  // that was a way to aim several hundred requests at a stranger's server.
  // A label nobody would pick tells the wildcard's addresses apart from real
  // names, and a prefix that only lands on them is not a finding.
  const wildcard = await wildcardAddresses(rootDomain);
  const isWildcardEcho = (addresses: string[] | undefined) =>
    wildcard.size > 0 &&
    !!addresses &&
    addresses.length > 0 &&
    addresses.every((a) => wildcard.has(a));
  const bruteResolved = await batchDnsResolve(
    BRUTE_FORCE_PREFIXES.map((p) => `${p}.${rootDomain}`),
  );
  const bruteResults = [...bruteResolved.keys()].filter(
    (sub) => !isWildcardEcho(bruteResolved.get(sub)),
  );
  for (const sub of bruteResults) {
    if (!passiveMap.has(sub)) {
      passiveMap.set(sub, ["brute-force"]);
    } else {
      const existing = passiveMap.get(sub)!;
      if (!existing.includes("brute-force")) existing.push("brute-force");
    }
  }

  // DNS resolution check: filter dead entries before HTTP checks (cap at 1000)
  setDiscoveryStage(requestId, "dns_resolution");
  const passiveEntries = Array.from(passiveMap.entries()).slice(0, 1000);
  const dnsResolved = await batchDnsResolve(passiveEntries.map(([sub]) => sub));

  // Only HTTP-check subdomains with DNS records
  setDiscoveryStage(requestId, "reachability");
  const passiveWithDns = passiveEntries.filter(([sub]) => dnsResolved.has(sub));
  // Names that only reach the wildcard's server share one probe of it: the
  // first is asked, and the rest take its answer.
  const toProbe: string[] = [];
  let wildcardProbe: string | undefined;
  for (const [sub] of passiveWithDns) {
    if (!isWildcardEcho(dnsResolved.get(sub))) toProbe.push(sub);
    else if (!wildcardProbe) toProbe.push((wildcardProbe = sub));
  }
  const httpConcurrency = await getSetting(
    "SUBDOMAIN_DISCOVERY_HTTP_CONCURRENCY",
  );
  const reachability = await batchHttpCheck(
    toProbe,
    httpConcurrency,
    dnsResolved,
  );
  const wildcardReachable = wildcardProbe
    ? !!reachability.get(wildcardProbe)?.reachable
    : false;
  for (const [sub] of passiveWithDns) {
    if (!reachability.has(sub) && isWildcardEcho(dnsResolved.get(sub))) {
      reachability.set(sub, { reachable: wildcardReachable });
    }
  }

  // Build results
  const results: DiscoveredSubdomain[] = passiveEntries.map(
    ([sub, sources]) => {
      const hasDns = dnsResolved.has(sub);
      const httpResult = reachability.get(sub);
      return {
        subdomain: sub,
        url: `https://${sub}`,
        reachable: hasDns && !!httpResult?.reachable,
        statusCode: httpResult?.statusCode,
        sources,
      };
    },
  );

  results.sort((a, b) => {
    if (a.reachable !== b.reachable) return a.reachable ? -1 : 1;
    return a.subdomain.localeCompare(b.subdomain);
  });

  // Cache results (fire and forget - don't block response)
  cacheSubdomains(rootDomain, results).catch(() => {});
  setDiscoveryStage(requestId, "done");

  return {
    domain: rootDomain,
    total: results.length,
    reachable: results.filter((r) => r.reachable).length,
    subdomains: results,
    cached: false,
    sources: {
      ...sourceCounts,
      "brute-force": bruteResults.length,
    },
  };
}

// ─── Data Sources ──────────────────────────────────────────

// ssrf: every source below is a free, unauthenticated, third-party endpoint
// VulnRadar does not control, called on behalf of a user-supplied domain.
// They used to go through the global `fetch` directly, which meant fetch's
// default redirect: "follow" and an uncapped res.json()/res.text(). If one of
// these services is hijacked, expires, or is DNS-poisoned, a
// `302 Location: http://169.254.169.254/latest/meta-data/` was followed with
// no guard at all and the answer parsed for hostnames, turning a third-party
// outage into a metadata read on VulnRadar's own host. fetchPassiveSource
// walks the redirects itself and runs the same DNS-resolving guard the rest
// of the scanner uses on every hop. ref: AUDIT-012#ssrf-08
const PASSIVE_SOURCE_MAX_BYTES = 8_000_000;
const PASSIVE_SOURCE_MAX_REDIRECT_HOPS = 3;

/**
 * Fetch one passive source with per-hop SSRF validation.
 *
 * Unlike safeFetch this deliberately DOES allow a cross-host redirect: the
 * Anubis source is published on jldc.me, which 301s to jonlu.ca, and other
 * free endpoints move hosts without notice. What it will not do is follow a
 * hop to something validateScanTarget refuses: a private, loopback,
 * link-local or cloud-metadata address, or (since AUDIT-012#ssrf-07) a
 * non-http(s) scheme, and each hop connects only to the address its check
 * approved. Returns null when the initial URL or a hop is refused;
 * callers treat that exactly like an unreachable source.
 */
async function fetchPassiveSource(
  url: string,
  timeoutMs: number,
  extraHeaders: Record<string, string> = {},
): Promise<Response | null> {
  const signal = AbortSignal.timeout(timeoutMs);
  const headers = { "User-Agent": SCANNER_UA_DISCOVERY, ...extraHeaders };
  let currentUrl = url;

  for (let hop = 0; hop <= PASSIVE_SOURCE_MAX_REDIRECT_HOPS; hop++) {
    const safety = await validateScanTarget(currentUrl);
    if (!safety.safe) return null;

    // Connect to the address that was just approved rather than letting
    // fetch resolve the name again, so a source whose DNS flips to an
    // internal address between the check and the connect cannot steer the
    // request there.
    const target = pinToResolvedIp(currentUrl, safety.resolvedIp, {
      signal,
      headers,
      redirect: "manual",
    });
    const res = await fetch(target.url, target.init);
    if (!(res.status >= 300 && res.status < 400)) return res;

    const location = res.headers.get("location");
    if (!location || hop === PASSIVE_SOURCE_MAX_REDIRECT_HOPS) return res;
    try {
      currentUrl = new URL(location, currentUrl).href;
    } catch {
      return res;
    }
  }
  return null;
}

/**
 * Read a passive source's body with a hard byte cap instead of buffering
 * whatever the endpoint decides to send. A 10-15 second window at any
 * reasonable bandwidth is hundreds of megabytes into a single string, and up
 * to nine sources run per discovery.
 *
 * A response that exposes no readable stream has nothing to bound (an empty
 * body), so it falls through to the built-in parser.
 */
async function readPassiveJson(res: Response): Promise<unknown> {
  if (!res.body) return res.json();
  return JSON.parse(await safeReadBody(res, PASSIVE_SOURCE_MAX_BYTES, 15_000));
}

async function readPassiveText(res: Response): Promise<string> {
  if (!res.body) return res.text();
  return safeReadBody(res, PASSIVE_SOURCE_MAX_BYTES, 15_000);
}

async function fetchCrtSh(domain: string): Promise<string[]> {
  try {
    const res = await fetchPassiveSource(
      `https://crt.sh/?q=%25.${encodeURIComponent(domain)}&output=json`,
      15000,
      { Accept: "application/json" },
    );
    if (!res?.ok) return [];

    const data = (await readPassiveJson(res)) as {
      common_name?: string;
      name_value?: string;
    }[];
    if (!Array.isArray(data)) return [];
    const names = new Set<string>();

    for (const entry of data) {
      const commonName = entry.common_name || "";
      const nameValue = entry.name_value || "";

      for (const name of [commonName, ...nameValue.split("\n")]) {
        const clean = name.trim().toLowerCase().replace(/^\*\./, "");
        if (clean.endsWith(`.${domain}`) || clean === domain) {
          names.add(clean);
        }
      }
    }

    return Array.from(names);
  } catch {
    return [];
  }
}

async function fetchHackerTarget(domain: string): Promise<string[]> {
  try {
    const res = await fetchPassiveSource(
      `https://api.hackertarget.com/hostsearch/?q=${encodeURIComponent(domain)}`,
      10000,
    );
    if (!res?.ok) return [];

    const text = await readPassiveText(res);
    if (text.startsWith("error") || text.includes("API count exceeded"))
      return [];

    const names: string[] = [];
    for (const line of text.split("\n")) {
      const host = line.split(",")[0]?.trim().toLowerCase();
      if (host && host.endsWith(`.${domain}`)) {
        names.push(host);
      }
    }
    return names;
  } catch {
    return [];
  }
}

async function fetchSubdomainCenter(domain: string): Promise<string[]> {
  try {
    const res = await fetchPassiveSource(
      `https://api.subdomain.center/?domain=${encodeURIComponent(domain)}`,
      10000,
    );
    if (!res?.ok) return [];

    const data = await readPassiveJson(res);
    if (!Array.isArray(data)) return [];

    return data
      .map((s: string) => s.trim().toLowerCase().replace(/^\*\./, ""))
      .filter((s: string) => s.endsWith(`.${domain}`));
  } catch {
    return [];
  }
}

async function fetchRapidDns(domain: string): Promise<string[]> {
  try {
    const res = await fetchPassiveSource(
      `https://rapiddns.io/subdomain/${encodeURIComponent(domain)}?full=1`,
      10000,
    );
    if (!res?.ok) return [];

    const html = await readPassiveText(res);
    const regex = new RegExp(`([a-z0-9._-]+\\.${escapeRegExp(domain)})`, "gi");
    const matches = html.match(regex) || [];
    const names = new Set<string>();
    for (const m of matches) {
      const clean = m.toLowerCase().trim();
      if (clean.endsWith(`.${domain}`)) {
        names.add(clean);
      }
    }
    return Array.from(names);
  } catch {
    return [];
  }
}

/**
 * AlienVault OTX passive DNS: every hostname OTX has ever observed resolving
 * under the domain. Response shape: { passive_dns: [{ hostname, address }] }.
 */
async function fetchAlienVault(domain: string): Promise<string[]> {
  try {
    const res = await fetchPassiveSource(
      `https://otx.alienvault.com/api/v1/indicators/domain/${encodeURIComponent(domain)}/passive_dns`,
      10000,
      { Accept: "application/json" },
    );
    if (!res?.ok) return [];

    const data = (await readPassiveJson(res)) as {
      passive_dns?: { hostname?: unknown }[];
    } | null;
    const records = data?.passive_dns;
    if (!Array.isArray(records)) return [];

    const names = new Set<string>();
    for (const rec of records) {
      const host =
        typeof rec?.hostname === "string"
          ? rec.hostname.trim().toLowerCase().replace(/^\*\./, "")
          : "";
      if (host.endsWith(`.${domain}`)) names.add(host);
    }
    return Array.from(names);
  } catch {
    return [];
  }
}

/**
 * Anubis (jldc.me) subdomain DB. Response shape: a flat JSON array of
 * hostname strings. The host 301-redirects (jldc.me -> jonlu.ca), which
 * fetchPassiveSource follows after re-validating the destination -- this is
 * the source that makes a blanket cross-host redirect refusal the wrong rule
 * for these endpoints.
 */
async function fetchAnubis(domain: string): Promise<string[]> {
  try {
    const res = await fetchPassiveSource(
      `https://jldc.me/anubis-db/subdomains/${encodeURIComponent(domain)}`,
      10000,
      { Accept: "application/json" },
    );
    if (!res?.ok) return [];

    const data = await readPassiveJson(res);
    if (!Array.isArray(data)) return [];

    const names = new Set<string>();
    for (const entry of data) {
      if (typeof entry !== "string") continue;
      const host = entry.trim().toLowerCase().replace(/^\*\./, "");
      if (host.endsWith(`.${domain}`)) names.add(host);
    }
    return Array.from(names);
  } catch {
    return [];
  }
}

/**
 * SSLMate Cert Spotter CT-log issuances. Response shape: an array of
 * issuance objects, each with a dns_names[] array (wildcards included, so
 * strip a leading "*."). Without an API token this is rate-limited and a
 * limit response is a { message } object rather than an array -- guarded by
 * the Array.isArray check, which degrades it to no results.
 */
async function fetchCertSpotter(domain: string): Promise<string[]> {
  try {
    const res = await fetchPassiveSource(
      `https://api.certspotter.com/v1/issuances?domain=${encodeURIComponent(domain)}&include_subdomains=true&expand=dns_names`,
      10000,
      { Accept: "application/json" },
    );
    if (!res?.ok) return [];

    const data = await readPassiveJson(res);
    if (!Array.isArray(data)) return [];

    const names = new Set<string>();
    for (const issuance of data as { dns_names?: unknown }[]) {
      const dnsNames = issuance?.dns_names;
      if (!Array.isArray(dnsNames)) continue;
      for (const n of dnsNames) {
        if (typeof n !== "string") continue;
        const host = n.trim().toLowerCase().replace(/^\*\./, "");
        if (host.endsWith(`.${domain}`)) names.add(host);
      }
    }
    return Array.from(names);
  } catch {
    return [];
  }
}

/**
 * urlscan.io public search. Response shape: { results: [{ page: { domain },
 * task: { domain } }] }. The query matches the domain in any field, so
 * off-target hosts come back too -- the endsWith filter drops them.
 */
async function fetchUrlscan(domain: string): Promise<string[]> {
  try {
    const res = await fetchPassiveSource(
      `https://urlscan.io/api/v1/search/?q=domain:${encodeURIComponent(domain)}`,
      10000,
      { Accept: "application/json" },
    );
    if (!res?.ok) return [];

    const data = (await readPassiveJson(res)) as {
      results?: { page?: { domain?: unknown }; task?: { domain?: unknown } }[];
    } | null;
    const results = data?.results;
    if (!Array.isArray(results)) return [];

    const names = new Set<string>();
    for (const r of results) {
      for (const candidate of [r?.page?.domain, r?.task?.domain]) {
        if (typeof candidate !== "string") continue;
        const host = candidate.trim().toLowerCase().replace(/^\*\./, "");
        if (host.endsWith(`.${domain}`)) names.add(host);
      }
    }
    return Array.from(names);
  } catch {
    return [];
  }
}

/**
 * Wayback Machine CDX index: every archived URL under the domain, from which
 * we pull hostnames. Response shape: an array of rows, each [original]; the
 * first row is the ["original"] header (its "original" value is not a URL, so
 * URL parsing skips it).
 */
async function fetchWayback(domain: string): Promise<string[]> {
  try {
    const res = await fetchPassiveSource(
      `https://web.archive.org/cdx/search/cdx?url=*.${encodeURIComponent(domain)}/*&output=json&fl=original&collapse=urlkey&limit=10000`,
      12000,
      { Accept: "application/json" },
    );
    if (!res?.ok) return [];

    const data = await readPassiveJson(res);
    if (!Array.isArray(data)) return [];

    const names = new Set<string>();
    for (const row of data) {
      const original = Array.isArray(row) ? row[0] : row;
      if (typeof original !== "string") continue;
      let host: string;
      try {
        host = new URL(original).hostname.toLowerCase();
      } catch {
        continue;
      }
      if (host.endsWith(`.${domain}`)) names.add(host);
    }
    return Array.from(names);
  } catch {
    return [];
  }
}

// ─── Passive source registry ───────────────────────────────
// All free, no-API-key sources. Each is best-effort and self-bounded: a
// failure (down host, quota, bot-block, shape drift, timeout) returns [] and
// never rejects, so redundancy is the point -- one working source is enough to
// surface CT-log / passive-DNS hosts that the DNS brute-force alone misses.

interface PassiveSource {
  label: string;
  fetch: (domain: string) => Promise<string[]>;
}

const PASSIVE_SOURCES: PassiveSource[] = [
  { label: "crt.sh", fetch: fetchCrtSh },
  { label: "hackertarget", fetch: fetchHackerTarget },
  { label: "subdomain.center", fetch: fetchSubdomainCenter },
  { label: "rapiddns", fetch: fetchRapidDns },
  { label: "alienvault", fetch: fetchAlienVault },
  { label: "anubis", fetch: fetchAnubis },
  { label: "certspotter", fetch: fetchCertSpotter },
  { label: "urlscan", fetch: fetchUrlscan },
  { label: "wayback", fetch: fetchWayback },
];

/**
 * Run one passive source with a hard ceiling and total error containment.
 * Never throws and never rejects: any failure (or exceeding
 * PASSIVE_SOURCE_CEILING_MS) resolves to no hosts, so the aggregation above
 * can treat every source uniformly.
 */
async function runPassiveSource(
  label: string,
  fn: (domain: string) => Promise<string[]>,
  domain: string,
): Promise<{ label: string; hosts: string[] }> {
  try {
    // withDeadline clears its timer when the source answers; the race it
    // replaced left one pending timer per source for the full ceiling.
    const hosts = await withDeadline(fn(domain), PASSIVE_SOURCE_CEILING_MS);
    return { label, hosts: Array.isArray(hosts) ? hosts : [] };
  } catch {
    return { label, hosts: [] };
  }
}

// ─── DNS Resolution ────────────────────────────────────────

/**
 * The addresses labels nobody would choose resolve to under `rootDomain`:
 * empty for a zone without a wildcard record. Two labels, so a wildcard that
 * rotates through a pool of addresses is less likely to show only part of it.
 */
async function wildcardAddresses(rootDomain: string): Promise<Set<string>> {
  const labels = [0, 1].map(
    () => `vr-wildcard-${randomBytes(8).toString("hex")}.${rootDomain}`,
  );
  const resolved = await batchDnsResolve(labels);
  return new Set([...resolved.values()].flat());
}

/**
 * The names that exist, each with the addresses it resolved to. A name with
 * only a CNAME (a dangling one) exists with no addresses.
 */
async function batchDnsResolve(
  subdomains: string[],
): Promise<Map<string, string[]>> {
  const resolved = new Map<string, string[]>();
  const BATCH_SIZE = 50;

  for (let i = 0; i < subdomains.length; i += BATCH_SIZE) {
    const batch = subdomains.slice(i, i + BATCH_SIZE);
    const results = await Promise.allSettled(
      batch.map(async (sub) => {
        try {
          const addresses = await dns.resolve4(sub);
          if (addresses.length > 0) return { sub, addresses };
        } catch {
          try {
            const addresses = await dns.resolve6(sub);
            if (addresses.length > 0) return { sub, addresses };
          } catch {
            // Neither A nor AAAA resolved. The name can still be real,
            // provisioned infrastructure with a dangling CNAME -- one that
            // points at a target with no A/AAAA record of its own (yet, or
            // anymore). A live CNAME is still evidence the subdomain
            // exists, so count it rather than silently dropping it.
            try {
              const cnames = await dns.resolveCname(sub);
              if (cnames.length > 0) return { sub, addresses: [] };
            } catch {
              /* no DNS at all */
            }
          }
        }
        return null;
      }),
    );

    for (const r of results) {
      if (r.status === "fulfilled" && r.value) {
        resolved.set(r.value.sub, r.value.addresses);
      }
    }
  }

  return resolved;
}

// ─── HTTP Reachability ─────────────────────────────────────

async function batchHttpCheck(
  subdomains: string[],
  concurrency: number,
  addressesOf: Map<string, string[]>,
): Promise<Map<string, { reachable: boolean; statusCode?: number }>> {
  const results = new Map<
    string,
    { reachable: boolean; statusCode?: number }
  >();

  for (let i = 0; i < subdomains.length; i += concurrency) {
    const batch = subdomains.slice(i, i + concurrency);
    const settled = await Promise.allSettled(
      batch.map(async (sub) => {
        // SSRF guard: every candidate hostname must clear
        // validateScanTarget before we connect. The old plain `fetch`
        // happily followed redirects to private IPs (127.0.0.1,
        // 169.254.169.254, etc.) and resolved DNS to whatever the
        // attacker-controlled NS said.
        const url = `https://${sub}`;
        // The blocklist is per name, like a scan of it would be: a subdomain
        // its owner or staff blocked is not probed because someone
        // discovered its parent.
        const addresses = addressesOf.get(sub) ?? [];
        const access = await checkAccessRules(
          url,
          addresses.length > 0 ? { resolvedAddresses: addresses } : {},
        );
        if (!access.allowed) {
          return { sub, reachable: false };
        }
        const safety = await validateScanTarget(url);
        if (!safety.safe) {
          return { sub, reachable: false };
        }
        try {
          const r = await safeFetch(
            url,
            {
              method: "HEAD",
              headers: { "User-Agent": SCANNER_UA },
              signal: AbortSignal.timeout(4000),
            },
            [sub],
          );
          return { sub, reachable: true, statusCode: r.status };
        } catch {
          try {
            const r = await safeFetch(
              `http://${sub}`,
              {
                method: "HEAD",
                headers: { "User-Agent": SCANNER_UA },
                signal: AbortSignal.timeout(3000),
              },
              [sub],
            );
            return { sub, reachable: true, statusCode: r.status };
          } catch {
            return { sub, reachable: false };
          }
        }
      }),
    );

    for (const r of settled) {
      if (r.status === "fulfilled") {
        results.set(r.value.sub, {
          reachable: r.value.reachable,
          statusCode: r.value.statusCode,
        });
      }
    }
  }

  return results;
}
