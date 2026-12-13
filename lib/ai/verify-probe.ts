import { isIP } from "node:net";
import * as dns from "node:dns/promises";
import { safeFetch } from "@/lib/scanner/safe-fetch";
import { safeReadBody } from "@/lib/scanner/read-bounded-body";
import { getSetCookies } from "@/lib/scanner/_helpers";
import {
  classifyPageResponse,
  detectUnusablePage,
} from "@/lib/scanner/response-classifier";
import { platformOf, mailDomainFor } from "@/lib/scanner/platform-hosts";
import { SCANNER_UA } from "@/lib/scanner/user-agent";
import { maxInputTokens } from "@/lib/ai/token-ceiling";
import type { Vulnerability } from "@/lib/scanner/types";

/**
 * What the verification probe got back, in the words the scan itself uses for
 * its own page fetch (lib/scanner/response-classifier.ts). Anything but "ok" is
 * a response that is not the site's page, so it cannot confirm or refute a
 * finding about the page.
 */
export type ProbeStatus = "ok" | "challenge" | "blocked" | "error";

export interface ProbeData {
  status_code: number;
  final_url: string;
  // Almost every header is a single value, but Set-Cookie is not: a site
  // that sets several cookies in one response emits multiple Set-Cookie
  // headers, so that key alone can be an array here. See probeTarget below
  // for why this can't just be flattened back to a string.
  response_headers: Record<string, string | string[]>;
  body_snippet: string;
  error?: string;
  /** Absent means "ok": a probe built by hand (an eval case, a test) is a page. */
  probe_status?: ProbeStatus;
}

/** The response headers and status the scan itself graded, for the model to compare with the probe. */
export interface ScannerSaw {
  status_code?: number;
  response_headers: Record<string, string>;
}

export interface DnsNameContext {
  /** null: the lookup failed for a reason other than "no such record", so the answer is unknown. */
  txt: string[] | null;
  mx: { exchange: string; priority: number }[] | null;
  ns: string[] | null;
  cname: string[] | null;
}

export interface DnsContext {
  checked_name: string;
  /** The hosting platform whose zone the checked name sits in, when it does. */
  platform: string | null;
  names: Record<string, DnsNameContext>;
}

/** Everything one finding's verification call is given besides the finding. */
export interface FindingContext {
  probe: ProbeData;
  scannerSaw?: ScannerSaw;
  dnsContext?: DnsContext;
}

export function isUsableProbe(probe: ProbeData): boolean {
  return (probe.probe_status ?? "ok") === "ok";
}

/**
 * The longest prefix of `text` that is at most `maxBytes` UTF-8 bytes once
 * JSON-encoded, which is the form the prompt carries it in.
 *
 * The byte cap on the read bounds the body as it arrived, not as it is sent.
 * A control character is one byte on the wire and six once escaped, and a
 * byte that does not decode comes back as a three-byte replacement character,
 * so a page made of either sent several times the snippet the reservation
 * counted. Cutting the encoded form keeps a hostile page inside the
 * reservation instead of refusing its verification outright.
 */
function fitEscapedBytes(text: string, maxBytes: number): string {
  const escapedBytes = (s: string) => maxInputTokens(JSON.stringify(s)) - 2;
  if (escapedBytes(text) <= maxBytes) return text;
  let used = 0;
  let end = 0;
  for (const ch of text) {
    used += escapedBytes(ch);
    if (used > maxBytes) break;
    end += ch.length;
  }
  return text.slice(0, end);
}

function ensureUrl(targetUrl: string): string {
  return /^https?:\/\//i.test(targetUrl) ? targetUrl : `https://${targetUrl}`;
}

function failedProbe(
  url: string,
  status: ProbeStatus,
  error: string,
): ProbeData {
  return {
    status_code: 0,
    final_url: url,
    response_headers: {},
    body_snippet: "",
    error,
    probe_status: status,
  };
}

export async function probeTarget(
  targetUrl: string,
  probeTimeoutMs: number,
  probeBodySnippetChars: number,
): Promise<ProbeData> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), probeTimeoutMs);

  const ensuredUrl = ensureUrl(targetUrl);

  try {
    // ensuredUrl is attacker-influenced: verify-batch/route.ts passes the raw
    // request-body `url` straight through with no upstream validation, and
    // even the scan_history-sourced `url` in verify/route.ts could have been
    // re-pointed at an internal host via DNS rebinding since the original
    // scan ran. safeFetch (lib/scanner/safe-fetch.ts) is the shared SSRF
    // guard: it rejects private/internal hosts, re-resolves DNS, and
    // re-validates every redirect hop rather than blindly following them.
    //
    // The User-Agent is the page fetch's own, so the probe sees the page the
    // scan graded (a firewall that lets the scanner in answers the probe the
    // same way) and one rule on the VulnRadar/1.0 token allows both.
    const res = await safeFetch(ensuredUrl, {
      signal: controller.signal,
      headers: {
        "User-Agent": SCANNER_UA,
        Accept: "text/html,application/xhtml+xml,application/json,*/*",
      },
    });

    // Headers.forEach() calls back once per raw Set-Cookie header (it does
    // NOT comma-join them the way Headers.get("set-cookie") does), but
    // collecting into a plain Record<string, string> keyed by lowercased
    // header name silently overwrote every earlier Set-Cookie entry with
    // the last one — a real scan's response_headers.set-cookie here would
    // only ever show the final cookie the target set, discarding the rest.
    // That's exactly what produced verification runs that only "saw" one
    // cookie on a response that set several: the AI wasn't wrong about what
    // was in response_headers, response_headers itself was already missing
    // the other cookies before the prompt was ever built. Capture Set-Cookie
    // separately via getSetCookie() (array, one entry per header) instead of
    // letting it fall through the same single-string path as every other
    // header.
    const responseHeaders: Record<string, string | string[]> = {};
    res.headers.forEach((v: string, k: string) => {
      const key = k.toLowerCase();
      if (key === "set-cookie") return;
      responseHeaders[key] = v;
    });
    const setCookies = getSetCookies(res.headers);
    if (setCookies.length > 0) responseHeaders["set-cookie"] = setCookies;

    let rawBody = "";
    try {
      // Raised from 8192: this is what the AI verifier is asked to
      // cross-check body-content findings (mixed-content, inline styles,
      // third-party scripts, autocomplete attributes, etc.) against. 8KB
      // rarely reaches past a real page's <head>, so the verifier was
      // routinely unable to see the very markup it was asked to confirm and
      // fell back on trusting the scanner's own claim (see verify-context.ts
      // for why that fallback is deliberate policy, not a bug on its own).
      // A larger, still-bounded snippet gives it a real shot at confirming
      // body-content findings directly instead of defaulting to "plausible."
      //
      // Read with the cap, not res.text() and a slice: the target chooses
      // the body, and on verify-batch the caller chooses the target, so an
      // endless or decompression-bomb response was buffered whole before a
      // character of it was dropped. The cap is in bytes, so the snippet is
      // never longer than the slice this replaced kept, and on a page written
      // in a multi-byte script it is shorter.
      rawBody = await safeReadBody(res, probeBodySnippetChars, probeTimeoutMs);
    } catch {
      /* ignore body read failures */
    }

    // The same test the scan applied to its own page. A refusal or a
    // challenge carries headers of its own (a WAF's X-Frame-Options, a load
    // balancer's missing HSTS), so handing it to the model as the site let
    // it refute a real finding with the gate's headers.
    const unusable = detectUnusablePage(res.status, res.headers, rawBody);
    if (unusable !== null) {
      const { kind } = classifyPageResponse(res.status, res.headers, rawBody);
      return failedProbe(
        res.url || ensuredUrl,
        kind === "challenge" || kind === "blocked" ? kind : "error",
        `The site answered the verification probe with ${unusable}, which is not its page, so it cannot be compared with the scan`,
      );
    }

    return {
      status_code: res.status,
      final_url: res.url,
      response_headers: responseHeaders,
      body_snippet: fitEscapedBytes(rawBody, probeBodySnippetChars),
      probe_status: "ok",
    };
  } catch (err) {
    return failedProbe(
      ensuredUrl,
      "error",
      err instanceof Error ? err.message : "probe failed",
    );
  } finally {
    clearTimeout(timer);
  }
}

// What the scan's stored headers add to a prompt is capped here, because the
// scan row is the scanned site's own response and the reservation prices the
// prompt before it is read.
const SCANNER_HEADER_VALUE_CHARS = 1024;
const SCANNER_HEADERS_MAX_BYTES = 8 * 1024;

/**
 * What the scan itself received, read from its stored row (scan_history's
 * response_headers and result_meta.page). Undefined when the row has nothing
 * usable, which is every scan from before the status was recorded and every
 * batch verification, which has no row.
 */
export function scannerSawFromRow(row: {
  response_headers?: unknown;
  result_meta?: unknown;
}): ScannerSaw | undefined {
  const raw = row.response_headers;
  const headers: Record<string, string> = {};
  let bytes = 0;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [name, value] of Object.entries(raw)) {
      if (typeof value !== "string") continue;
      const entry = value.slice(0, SCANNER_HEADER_VALUE_CHARS);
      bytes += name.length + entry.length;
      if (bytes > SCANNER_HEADERS_MAX_BYTES) break;
      headers[name.toLowerCase()] = entry;
    }
  }
  const meta = row.result_meta;
  const page =
    meta && typeof meta === "object"
      ? (meta as { page?: { status?: unknown } }).page
      : undefined;
  const status =
    page && typeof page.status === "number" ? page.status : undefined;
  if (Object.keys(headers).length === 0 && status === undefined) {
    return undefined;
  }
  return {
    ...(status !== undefined ? { status_code: status } : {}),
    response_headers: headers,
  };
}

/** The most distinct pages one pass fetches. A crawl's findings beyond them are judged against the entry page. */
export const MAX_PROBED_PAGES = 5;

function sameHost(page: string, target: string): boolean {
  try {
    const a = new URL(ensureUrl(page));
    const b = new URL(ensureUrl(target));
    return a.hostname.toLowerCase() === b.hostname.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * The page a finding is about. A crawl reports a problem once and lists the
 * pages it was seen on (affectedPages), so the first of those is the page to
 * ask the site for; a finding without that list is about the entry URL.
 *
 * affectedPages comes from the findings array, which on verify-batch is the
 * request body, so a page on another host is ignored: the route checked the
 * access rules against the entry URL only.
 */
export function probeUrlFor(finding: Vulnerability, scanUrl: string): string {
  const pages: unknown = finding?.affectedPages;
  if (Array.isArray(pages)) {
    for (const page of pages) {
      if (typeof page === "string" && sameHost(page, scanUrl)) {
        return ensureUrl(page);
      }
    }
  }
  return ensureUrl(scanUrl);
}

const DNS_CONTEXT_PREFIXES = ["async-", "dns-", "email-"];

export function needsDnsContext(finding: Vulnerability): boolean {
  const id = typeof finding?.id === "string" ? finding.id : "";
  return DNS_CONTEXT_PREFIXES.some((prefix) => id.startsWith(prefix));
}

const DNS_ENTRIES_MAX = 6;
const DNS_STRING_MAX_CHARS = 255;

const clip = (s: string) => s.slice(0, DNS_STRING_MAX_CHARS);

// ENODATA and ENOTFOUND are answers ("this name has no such record"); every
// other code (a timeout, SERVFAIL, a refused query) means the record state is
// unknown, which the model has to be told apart from empty.
async function lookup<T>(
  run: () => Promise<T[]>,
  timeoutMs: number,
): Promise<T[] | null> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const answer = await Promise.race([
      run(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(Object.assign(new Error("timeout"), { code: "ETIMEOUT" })),
          timeoutMs,
        );
      }),
    ]);
    return answer.slice(0, DNS_ENTRIES_MAX);
  } catch (err) {
    const code = (err as { code?: string })?.code;
    return code === "ENODATA" || code === "ENOTFOUND" ? [] : null;
  } finally {
    clearTimeout(timer);
  }
}

async function nameContext(
  name: string,
  timeoutMs: number,
): Promise<DnsNameContext> {
  const [txt, mx, ns, cname] = await Promise.all([
    lookup(() => dns.resolveTxt(name), timeoutMs),
    lookup(() => dns.resolveMx(name), timeoutMs),
    lookup(() => dns.resolveNs(name), timeoutMs),
    lookup(() => dns.resolveCname(name), timeoutMs),
  ]);
  return {
    txt: txt && txt.map((chunks) => clip(chunks.join(""))),
    mx:
      mx &&
      mx.map((r) => ({ exchange: clip(r.exchange), priority: r.priority })),
    ns: ns && ns.map(clip),
    cname: cname && cname.map(clip),
  };
}

/**
 * The DNS answers a DNS or email finding is judged against: TXT, MX, NS and
 * CNAME for the checked name and for the domain its mail records live on,
 * each list and string bounded, plus the hosting platform the name sits under
 * (a tenant on one does not control the zone). The HTTP probe cannot show
 * any of this, which is how an `async-mx-record-missing` finding whose
 * evidence said SPF was configured got confirmed against an empty TXT set.
 *
 * Undefined for an address or a name with no dot: nothing to look up.
 */
export async function buildDnsContext(
  scanUrl: string,
  timeoutMs: number,
): Promise<DnsContext | undefined> {
  let host: string;
  try {
    host = new URL(ensureUrl(scanUrl)).hostname
      .toLowerCase()
      .replace(/\.$/, "");
  } catch {
    return undefined;
  }
  if (!host.includes(".") || isIP(host.replace(/^\[|\]$/g, "")) !== 0) {
    return undefined;
  }
  const mailDomain = mailDomainFor(host);
  const names = [...new Set([host, mailDomain])];
  const contexts = await Promise.all(
    names.map((name) => nameContext(name, timeoutMs)),
  );
  return {
    checked_name: host,
    platform: platformOf(host)?.name ?? null,
    names: Object.fromEntries(names.map((name, i) => [name, contexts[i]])),
  };
}

export interface PassContextOptions {
  probeTimeoutMs: number;
  probeBodySnippetChars: number;
  /** What the scan received on its entry page, when the scan row has it. */
  scannerSaw?: ScannerSaw;
}

/**
 * Probes what the pass needs, once each, and returns the lookup from a finding
 * to what its call is given: the page its crawl reported it on (each distinct
 * page fetched once, up to MAX_PROBED_PAGES), what the scanner saw on the
 * entry page, and DNS context for the findings that are about DNS.
 */
export async function buildPassContext(
  scanUrl: string,
  findings: Vulnerability[],
  options: PassContextOptions,
): Promise<(finding: Vulnerability) => FindingContext> {
  const entryUrl = ensureUrl(scanUrl);
  // The entry page is always fetched: it is where a finding without a page of
  // its own is judged, and where the findings past the cap fall back to.
  const wanted: string[] = [entryUrl];
  for (const finding of findings) {
    const url = probeUrlFor(finding, scanUrl);
    if (!wanted.includes(url) && wanted.length < MAX_PROBED_PAGES) {
      wanted.push(url);
    }
  }

  const probes = new Map<string, ProbeData>();
  const [probed, dnsContext] = await Promise.all([
    Promise.all(
      wanted.map((url) =>
        probeTarget(url, options.probeTimeoutMs, options.probeBodySnippetChars),
      ),
    ),
    findings.some(needsDnsContext)
      ? buildDnsContext(scanUrl, options.probeTimeoutMs)
      : undefined,
  ]);
  wanted.forEach((url, i) => probes.set(url, probed[i]));

  return (finding) => {
    const wantedUrl = probeUrlFor(finding, scanUrl);
    const url = probes.has(wantedUrl) ? wantedUrl : entryUrl;
    return {
      probe: probes.get(url)!,
      ...(url === entryUrl && options.scannerSaw
        ? { scannerSaw: options.scannerSaw }
        : {}),
      ...(dnsContext && needsDnsContext(finding) ? { dnsContext } : {}),
    };
  };
}
