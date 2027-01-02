/**
 * Runs the check packs' requests: path probes, referenced storage resources
 * and DNS checks (lib/scanner/packs/types.ts declares them).
 *
 * A pack check only says what to ask for and how to read the answer. Every
 * rule about how the target is treated lives here, once:
 *
 * - GET or HEAD only, never a request body, through safe-fetch (SSRF rules,
 *   the socket pinned to the address it approved, the scanner User-Agent) and
 *   a bounded read. A check that declares a byte range sends it as a Range
 *   header, so a magic-number check reads the start of a file and not all of
 *   it.
 * - A request budget per scan: a quick scan sends at most 25 pack path
 *   requests and a deep scan (a crawl) at most 150, three in flight. Quick
 *   probes go first, so a deep scan always covers what a quick one would, and
 *   the rest go most severe first, so the cut falls on info and low checks.
 * - The run stops at the first 429, the first bot challenge or the scan's
 *   cancel signal. A rate limiter's answer to request 12 makes requests 13 to
 *   150 worthless and impolite, and a challenge answers every path the same.
 * - It also stops at the deadline its caller gives, abandoning what is in
 *   flight and keeping what it found, so a slow site costs the checks the
 *   budget would have reached and not the results already in hand.
 * - An answer that matches the soft-404 baseline (soft-404.ts) is not
 *   evidence, whatever its status, and is never shown to a check.
 * - Referenced resources are fetched on the storage hosts a check names and
 *   nowhere else, at most five distinct URLs per scan.
 * - DNS checks read the records the DNS branch already resolved, the CNAME
 *   chain and the main response, and may resolve at most ten more names per
 *   pack, all of them names the scan already reached.
 *
 * The fetch and the resolver can be replaced, which is how the tests and the
 * false-positive corpus run a pack with no network.
 */

import { detectBotChallenge } from "./bot-challenge";
import { readBoundedBody } from "./read-bounded-body";
import { safeFetch } from "./safe-fetch";
import { CheckQueue, inputCharsOf, wasCutOff } from "./check-guard";
import { SCANNER_UA } from "./user-agent";
import { extractRootDomain } from "./root-domain";
import { withDeadline } from "./_helpers";
import { logError } from "@/lib/logging/log";
import { SEVERITY_PRIORITY } from "@/lib/config/client-constants";
import { currentScanId } from "@/lib/database/request-context";
import {
  resolve4Once,
  resolve6Once,
  resolveCaaOnce,
  resolveCnameOnce,
  resolveMxOnce,
  resolveNsOnce,
  resolveSoaOnce,
  resolveTxtOnce,
} from "./dns-memo";
import type { DnsRecords } from "./dns-records";
import type { PageContext } from "./page-context";
import type { Vulnerability } from "./types";
import type { CheckHit } from "./check-types";
import {
  baselineAnswerFor,
  matchesBaseline,
  type Soft404Baseline,
} from "./soft-404";
import {
  DNS_PACK_METHOD,
  PACKS,
  PROBE_PACK_METHOD,
  packFinding,
  packPathProbes,
  packReferenced,
} from "./packs";
import type {
  CheckPack,
  DnsAnswer,
  DnsLookupType,
  DnsPackCheck,
  DnsPackContext,
  DnsPackResolver,
  PackMainResponse,
  PathProbeCheck,
  ProbeResponse,
  ReferencedResourceCheck,
} from "./packs/types";

/** A single-URL scan is quick; a crawl is deep. */
export type ScanTier = "quick" | "deep";

/**
 * Owner decision C6: pack path requests per scan. The packs may plan more;
 * the budget then leaves out the least severe (packs/probe-budget.test.ts
 * holds every quick, critical and high path inside it).
 */
export const PROBE_BUDGET: Readonly<Record<ScanTier, number>> = {
  quick: 25,
  deep: 150,
};

/** Requests in flight to the scanned origin at once. */
export const PROBES_IN_FLIGHT = 3;

/** Distinct storage URLs the referenced-resource checks may fetch per scan. */
export const REFERENCED_URL_BUDGET = 5;

/** Names a DNS pack may resolve beyond the records it was handed. */
export const DNS_EXTRA_LOOKUPS_PER_PACK = 16;

/** How much of a probe's body is read when it declares no range. */
export const PROBE_BODY_BYTES = 32_768;

/** The main response a DNS check may read. */
export const DNS_MAIN_RESPONSE_CHARS = 65_536;

const PROBE_TIMEOUT_MS = 5000;
const DNS_LOOKUP_TIMEOUT_MS = 4000;
/** Hops followed from the scanned host before the chain is cut. */
const MAX_CNAME_HOPS = 8;
const SAFE_METHODS = new Set(["GET", "HEAD"]);

/** One request a runner sent, in the order it was sent. */
export interface ProbeRequest {
  method: "GET" | "HEAD";
  url: string;
  /** The Range header, when one was sent. */
  range?: string;
  status?: number;
}

/** What a runner is asked to send. */
export interface ProbeRequestSpec {
  method: "GET" | "HEAD";
  url: string;
  range?: { start: number; end: number };
  /** Refuse any host but these, on every redirect hop. */
  allowedHostnames?: string[];
}

export type ProbeFetch = (
  spec: ProbeRequestSpec,
  signal: AbortSignal,
) => Promise<ProbeResponse>;

export type ProbeStop =
  "rate-limited" | "challenge" | "cancelled" | "budget" | "deadline";

export interface ProbeRunResult {
  findings: Vulnerability[];
  /** Every request sent. */
  requests: ProbeRequest[];
  /** Why the run ended before every planned request was sent. */
  stoppedBy?: ProbeStop;
  /** A check was stopped for taking too long, so what it looks for is not known. */
  cutOff?: boolean;
}

/**
 * Read a response into a ProbeResponse: the body through the one bounded
 * reader, and the same bytes undecoded for the checks that compare magic
 * numbers. A tap on the stream sees exactly what the reader consumed.
 */
export async function readProbeResponse(
  res: Response,
  url: string,
  maxBytes: number,
  timeoutMs = PROBE_TIMEOUT_MS,
): Promise<ProbeResponse> {
  const stream = res.body;
  const chunks: Uint8Array[] = [];
  let body = "";
  if (stream) {
    const tap = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        chunks.push(chunk);
        controller.enqueue(chunk);
      },
    });
    body = (
      await readBoundedBody(
        new Response(stream.pipeThrough(tap)),
        maxBytes,
        timeoutMs,
      )
    ).text;
  }
  const total = chunks.reduce((n, c) => n + c.byteLength, 0);
  const bytes = new Uint8Array(Math.min(total, maxBytes));
  let at = 0;
  for (const chunk of chunks) {
    if (at >= bytes.length) break;
    const part = chunk.subarray(0, bytes.length - at);
    bytes.set(part, at);
    at += part.byteLength;
  }
  return {
    url: res.url || url,
    status: res.status,
    headers: res.headers,
    bytes,
    body,
  };
}

function rangeHeader(range: { start: number; end: number }): string {
  return `bytes=${range.start}-${range.end}`;
}

/** The default fetch: safe-fetch, the scanner User-Agent, a bounded read. */
export const safeProbeFetch: ProbeFetch = async (spec, signal) => {
  const headers: Record<string, string> = {
    "User-Agent": SCANNER_UA,
    Accept: "*/*",
  };
  if (spec.range) headers.Range = rangeHeader(spec.range);
  const res = await safeFetch(
    spec.url,
    {
      method: spec.method,
      headers,
      signal: AbortSignal.any([AbortSignal.timeout(PROBE_TIMEOUT_MS), signal]),
    },
    spec.allowedHostnames,
  );
  if (spec.method === "HEAD") {
    void res.body?.cancel().catch(() => {});
    return {
      url: res.url || spec.url,
      status: res.status,
      headers: res.headers,
      bytes: new Uint8Array(),
      body: "",
    };
  }
  return readProbeResponse(
    res,
    spec.url,
    spec.range ? spec.range.end + 1 : PROBE_BODY_BYTES,
  );
};

/** Why an answer ends the run: the site is limiting or challenging the scanner. */
export function stopReasonOf(
  response: Pick<ProbeResponse, "status" | "headers" | "body">,
): "rate-limited" | "challenge" | null {
  if (response.status === 429) return "rate-limited";
  return detectBotChallenge(response.status, response.headers, response.body)
    ? "challenge"
    : null;
}

/** Whether an answer whose body nobody reads limits or challenges the scanner. */
export function siteStopsProbes(res: Response): boolean {
  return (
    stopReasonOf({ status: res.status, headers: res.headers, body: "" }) !==
    null
  );
}

function hitsOf(id: string, result: unknown): CheckHit[] {
  if (!result) return [];
  if (Array.isArray(result)) return result as CheckHit[];
  if (typeof result === "object") return [result as CheckHit];
  console.error(`[scanner] pack check ${id} returned an unusable result`);
  return [];
}

interface PlannedRequest<C> {
  spec: ProbeRequestSpec;
  checks: C[];
}

/**
 * Send planned requests, three at a time, until the plan, the budget, the
 * cancel signal, the deadline or a stopping answer ends it. `onAnswer` runs
 * for every answer that did not stop the run.
 */
async function sendPlanned<C>(
  planned: PlannedRequest<C>[],
  budget: number,
  fetchProbe: ProbeFetch,
  signal: AbortSignal | undefined,
  deadlineAt: number | undefined,
  onAnswer: (req: PlannedRequest<C>, response: ProbeResponse) => Promise<void>,
): Promise<{ requests: ProbeRequest[]; stoppedBy?: ProbeStop }> {
  const requests: ProbeRequest[] = [];
  // Aborts what is in flight too: a request sent just before the deadline
  // could otherwise hold the run for its whole timeout.
  const late = new AbortController();
  const timer =
    deadlineAt === undefined
      ? undefined
      : setTimeout(() => late.abort(), Math.max(0, deadlineAt - Date.now()));
  const fetchSignal = signal
    ? AbortSignal.any([signal, late.signal])
    : late.signal;
  let stoppedBy: ProbeStop | undefined;
  let next = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      if (stoppedBy) return;
      if (signal?.aborted) {
        stoppedBy = "cancelled";
        return;
      }
      if (late.signal.aborted) {
        stoppedBy = "deadline";
        return;
      }
      if (next >= planned.length) return;
      if (requests.length >= budget) {
        stoppedBy = "budget";
        return;
      }
      const req = planned[next++]!;
      // The one place a request leaves: a pack that declares anything but
      // GET or HEAD is skipped here, whatever its type said.
      if (!SAFE_METHODS.has(req.spec.method)) continue;
      const entry: ProbeRequest = {
        method: req.spec.method,
        url: req.spec.url,
        ...(req.spec.range ? { range: rangeHeader(req.spec.range) } : {}),
      };
      requests.push(entry);
      let response: ProbeResponse;
      try {
        response = await fetchProbe(req.spec, fetchSignal);
      } catch {
        // Refused, timed out or redirected off the host: not exposed here.
        continue;
      }
      entry.status = response.status;
      const stop = stopReasonOf(response);
      if (stop) {
        stoppedBy ??= stop;
        return;
      }
      await onAnswer(req, response);
    }
  };
  try {
    await Promise.all(Array.from({ length: PROBES_IN_FLIGHT }, worker));
  } finally {
    clearTimeout(timer);
  }
  return { requests, ...(stoppedBy ? { stoppedBy } : {}) };
}

/** The same log line the engine and the TLS hook write, so the admin error log sees it. */
function logCheckThrew(id: string, err: unknown, url: string): void {
  logError("scanner", `check "${id}" threw and did not run`, err, {
    scanId: currentScanId() ?? undefined,
    url,
  });
}

/** One run's checks: each under the guard, all of them under one time limit. */
function verifier(scannedUrl: string) {
  const queue = new CheckQueue();
  let cutOff = false;
  return {
    get cutOff() {
      return cutOff;
    },
    /** What the check returned, or null when it threw or was stopped. */
    async run<T>(
      id: string,
      inputChars: number,
      check: () => T,
    ): Promise<T | null> {
      try {
        return await queue.run(check, inputChars);
      } catch (err) {
        // One line is enough once checks are being stopped.
        if (!cutOff || !wasCutOff(err)) logCheckThrew(id, err, scannedUrl);
        cutOff ||= wasCutOff(err);
        return null;
      }
    },
  };
}

const charsOf = (r: ProbeResponse) => inputCharsOf(r.url, r.headers, r.body);

export interface PathProbeRunOptions {
  /** The scanned page: relative probe paths resolve against its directory. */
  scannedUrl: string;
  tier: ScanTier;
  /** What the origin answered for random paths, or null when it was not read. */
  baseline: Soft404Baseline<ProbeResponse> | null;
  checks?: readonly PathProbeCheck[];
  signal?: AbortSignal;
  fetch?: ProbeFetch;
  /** PROBE_BUDGET[tier] unless the false-positive corpus needs every probe sent. */
  budget?: number;
  /** Epoch ms: nothing is sent after it, and what is in flight is abandoned. */
  deadlineAt?: number;
}

/**
 * Run the packs' path probes against the scanned origin. Probes that resolve
 * to another origin are dropped; two checks asking for the same request share
 * one.
 */
export async function runPathProbes(
  options: PathProbeRunOptions,
): Promise<ProbeRunResult> {
  const {
    scannedUrl,
    tier,
    baseline,
    checks = packPathProbes,
    signal,
    fetch: fetchProbe = safeProbeFetch,
    budget = PROBE_BUDGET[tier],
    deadlineAt,
  } = options;
  let origin: string;
  let hostnames: string[];
  try {
    const page = new URL(scannedUrl);
    if (page.protocol !== "http:" && page.protocol !== "https:")
      return { findings: [], requests: [] };
    origin = page.origin;
    // The exposed-file table's redirect rule: the host and its www twin. An
    // answer from anywhere else says nothing about this origin's files.
    const host = page.hostname.toLowerCase();
    hostnames = [host, host.startsWith("www.") ? host.slice(4) : `www.${host}`];
  } catch {
    return { findings: [], requests: [] };
  }
  // The baseline answered with a limit or a challenge: every probe would too.
  const blocked = baseline?.sides
    .map((side) => stopReasonOf(side.answer))
    .find(Boolean);
  if (blocked) return { findings: [], requests: [], stoppedBy: blocked };

  // Quick first, then most severe first; a request two checks share takes
  // the place of the first one that asked for it.
  const ordered = checks
    .filter((c) => tier === "deep" || c.scanTier === "quick")
    .sort(
      (a, b) =>
        Number(a.scanTier !== "quick") - Number(b.scanTier !== "quick") ||
        SEVERITY_PRIORITY[b.severity] - SEVERITY_PRIORITY[a.severity],
    );
  const plan = new Map<string, PlannedRequest<PathProbeCheck>>();
  for (const check of ordered) {
    for (const path of check.paths) {
      let url: URL;
      try {
        url = new URL(path, scannedUrl);
      } catch {
        continue;
      }
      // "//other.example/x" is a path to new URL(); it is not this origin.
      if (url.origin !== origin) continue;
      const key = `${check.method} ${url.href} ${check.range ? rangeHeader(check.range) : ""}`;
      const entry = plan.get(key);
      if (entry) entry.checks.push(check);
      else
        plan.set(key, {
          spec: {
            method: check.method,
            url: url.href,
            ...(check.range ? { range: check.range } : {}),
            allowedHostnames: hostnames,
          },
          checks: [check],
        });
    }
  }

  const findings: Vulnerability[] = [];
  const checked = verifier(scannedUrl);
  const sent = await sendPlanned(
    [...plan.values()],
    budget,
    fetchProbe,
    signal,
    deadlineAt,
    async (req, response) => {
      if (matchesBaseline(response, baseline)) return;
      const notFound = baselineAnswerFor(baseline, req.spec.url);
      for (const check of req.checks) {
        const hit = await checked.run(check.id, charsOf(response), () =>
          check.verify(response, notFound),
        );
        if (hit)
          findings.push(
            packFinding(check, PROBE_PACK_METHOD, hit, req.spec.url, false),
          );
      }
    },
  );
  return { findings, ...sent, ...(checked.cutOff ? { cutOff: true } : {}) };
}

function hostIsNamed(hostname: string, hosts: readonly string[]): boolean {
  const host = hostname.toLowerCase();
  return hosts.some((raw) => {
    const named = raw.toLowerCase().replace(/^\.+/, "");
    // A bare TLD or an empty entry would name every host on the internet.
    if (!named.includes(".")) return false;
    return host === named || host.endsWith(`.${named}`);
  });
}

export interface ReferencedRunOptions {
  page: PageContext;
  checks?: readonly ReferencedResourceCheck[];
  signal?: AbortSignal;
  fetch?: ProbeFetch;
  /** As PathProbeRunOptions.deadlineAt. */
  deadlineAt?: number;
}

/**
 * Fetch the storage URLs the page references, on the hosts each check names
 * and confined to that host on every redirect, at most five per scan.
 */
export async function runReferencedChecks(
  options: ReferencedRunOptions,
): Promise<ProbeRunResult> {
  const {
    page,
    checks = packReferenced,
    signal,
    fetch: fetchProbe = safeProbeFetch,
    deadlineAt,
  } = options;
  const plan = new Map<string, PlannedRequest<ReferencedResourceCheck>>();
  const checked = verifier(page.url);
  for (const check of checks) {
    const candidates =
      (await checked.run(check.id, page.body.length, () =>
        check.extract(page),
      )) ?? [];
    for (const raw of candidates) {
      let url: URL;
      try {
        url = new URL(raw);
      } catch {
        continue;
      }
      if (url.protocol !== "https:" && url.protocol !== "http:") continue;
      if (!hostIsNamed(url.hostname, check.hosts)) continue;
      const key = `${check.method} ${url.href}`;
      const entry = plan.get(key);
      if (entry) {
        entry.checks.push(check);
        continue;
      }
      plan.set(key, {
        spec: {
          method: check.method,
          url: url.href,
          allowedHostnames: [url.hostname],
        },
        checks: [check],
      });
    }
  }

  const findings: Vulnerability[] = [];
  const planned = [...plan.values()].slice(0, REFERENCED_URL_BUDGET);
  const sent = await sendPlanned(
    planned,
    REFERENCED_URL_BUDGET,
    fetchProbe,
    signal,
    deadlineAt,
    async (req, response) => {
      for (const check of req.checks) {
        const hit = await checked.run(check.id, charsOf(response), () =>
          check.verify(response),
        );
        if (hit)
          findings.push(
            packFinding(check, PROBE_PACK_METHOD, hit, req.spec.url, false),
          );
      }
    },
  );
  return {
    findings,
    ...sent,
    ...(checked.cutOff ? { cutOff: true } : {}),
    ...(!sent.stoppedBy && plan.size > planned.length
      ? { stoppedBy: "budget" as const }
      : {}),
  };
}

// ── DNS packs ───────────────────────────────────────────────────────────────

/** One record lookup, answered in the shape DnsRecords holds. */
export type DnsLookup = <K extends DnsLookupType>(
  name: string,
  type: K,
) => Promise<DnsRecords[K]>;

function caaText(record: Record<string, unknown>): string {
  const flags = Number(record.critical ?? 0);
  for (const tag of [
    "issue",
    "issuewild",
    "iodef",
    "contactemail",
    "contactphone",
  ]) {
    if (record[tag] !== undefined) return `${flags} ${tag} "${record[tag]}"`;
  }
  return `${flags}`;
}

/** The per-scan memoised resolver, shaped like dns-records.ts's parsed sets. */
export const memoDnsLookup: DnsLookup = async (name, type) => {
  const run = async (): Promise<unknown> => {
    switch (type) {
      case "a":
        return resolve4Once(name);
      case "aaaa":
        return resolve6Once(name);
      case "cname":
        return resolveCnameOnce(name);
      case "ns":
        return resolveNsOnce(name);
      case "txt":
        return (await resolveTxtOnce(name)).map((chunks) => chunks.join(""));
      case "mx":
        return (await resolveMxOnce(name))
          .map((m) => ({ priority: m.priority ?? 0, exchange: m.exchange }))
          .sort((x, y) => x.priority - y.priority);
      case "caa":
        return (await resolveCaaOnce(name)).map((r) =>
          caaText(r as unknown as Record<string, unknown>),
        );
      case "soa": {
        const s = await resolveSoaOnce(name);
        return {
          nsname: s.nsname,
          hostmaster: s.hostmaster,
          serial: s.serial,
          refresh: s.refresh,
          retry: s.retry,
          expire: s.expire,
          minttl: s.minttl,
        };
      }
      default:
        throw new Error(`unsupported record type ${String(type)}`);
    }
  };
  return (await withDeadline(
    run(),
    DNS_LOOKUP_TIMEOUT_MS,
  )) as DnsRecords[typeof type];
};

function errorCodeOf(err: unknown): "ENOTFOUND" | "ENODATA" | "failed" {
  const code = (err as { code?: unknown } | null)?.code;
  return code === "ENOTFOUND" || code === "ENODATA" ? code : "failed";
}

function lower(name: string): string {
  return name.trim().toLowerCase().replace(/\.$/, "");
}

/**
 * The scanned host's CNAME chain, from the first target the records hold.
 * Stops at a name with no CNAME, a loop, a failed lookup or eight hops.
 */
export async function readCnameChain(
  records: DnsRecords,
  lookup: DnsLookup,
): Promise<string[]> {
  const chain: string[] = [];
  let next = records.cname[0] ? lower(records.cname[0]) : null;
  while (next && chain.length < MAX_CNAME_HOPS && !chain.includes(next)) {
    chain.push(next);
    try {
      const targets = await lookup(next, "cname");
      next = targets[0] ? lower(targets[0]) : null;
    } catch {
      next = null;
    }
  }
  return chain;
}

/**
 * The names a DNS pack may resolve: the scanned host's own zone, the CNAME
 * chain and the hosts its MX and NS records name, and the MX and NS hosts of
 * any name in the zone once the pack has resolved them (a scan of www reaches
 * the apex's nameservers that way). Anything else is a host the
 * scan never reached, and a takeover check that resolved one would be
 * looking at somebody else's infrastructure.
 */
function reachedName(
  name: string,
  zone: string,
  reached: ReadonlySet<string>,
): boolean {
  return name === zone || name.endsWith(`.${zone}`) || reached.has(name);
}

/** A memoised resolver with its own budget of extra lookups, for one pack. */
export function packResolver(
  records: DnsRecords,
  cnameChain: readonly string[],
  lookup: DnsLookup,
  budget = DNS_EXTRA_LOOKUPS_PER_PACK,
): DnsPackResolver {
  const host = lower(records.hostname);
  const zone = extractRootDomain(host);
  const reached = new Set<string>([
    host,
    ...cnameChain,
    ...records.mx.map((m) => lower(m.exchange)),
    ...records.ns.map(lower),
  ]);
  const asked = new Map<string, Promise<unknown>>();
  const resolve = async <K extends DnsLookupType>(
    rawName: string,
    type: K,
  ): Promise<DnsAnswer<K>> => {
    const name = lower(rawName);
    if (name === host) return { records: records[type] };
    // Out of scope proves nothing about the name, like a spent budget.
    if (!reachedName(name, zone, reached)) return { error: "failed" };
    const key = `${type} ${name}`;
    let pending = asked.get(key) as Promise<DnsRecords[K]> | undefined;
    if (!pending) {
      if (asked.size >= budget) return { error: "budget" };
      pending = lookup(name, type);
      pending.catch(() => {});
      asked.set(key, pending);
    }
    try {
      const answer = await pending;
      // Only the zone's own records extend the scope, never a CNAME target's.
      const inZone = name === zone || name.endsWith(`.${zone}`);
      if (inZone && type === "ns") {
        for (const n of answer as string[]) reached.add(lower(n));
      }
      if (inZone && type === "mx") {
        for (const m of answer as DnsRecords["mx"])
          reached.add(lower(m.exchange));
      }
      return { records: answer };
    } catch (err) {
      return { error: errorCodeOf(err) };
    }
  };
  return resolve as DnsPackResolver;
}

export interface DnsPackRunOptions {
  /** The scanned host's records, as the DNS branch resolved them. */
  records: DnsRecords;
  /** The scanned URL, which the findings are reported against. */
  url: string;
  /** Read only when some pack has a DNS check. */
  mainResponse: () => Promise<PackMainResponse | null>;
  packs?: readonly CheckPack[];
  lookup?: DnsLookup;
  /** Called when a check was stopped for taking too long. */
  onCutOff?: () => void;
}

/** Run every pack's DNS checks, each pack with its own lookup budget. */
export async function runDnsPacks(
  options: DnsPackRunOptions,
): Promise<Vulnerability[]> {
  const { records, url, mainResponse, onCutOff, packs = PACKS } = options;
  const lookup = options.lookup ?? memoDnsLookup;
  const withChecks = packs.filter((p) => p.dnsChecks.length > 0);
  if (withChecks.length === 0) return [];

  const [cnameChain, main] = await Promise.all([
    readCnameChain(records, lookup),
    mainResponse().catch(() => null),
  ]);
  // A limit or a challenge page is the edge's answer, not the site's.
  const response =
    main && !stopReasonOf(main)
      ? { ...main, body: main.body.slice(0, DNS_MAIN_RESPONSE_CHARS) }
      : null;

  const queue = new CheckQueue();
  const findings: Vulnerability[] = [];
  await Promise.all(
    withChecks.map(async (pack) => {
      const ctx: DnsPackContext = {
        hostname: lower(records.hostname),
        path: new URL(url).pathname,
        records,
        cnameChain,
        resolve: packResolver(records, cnameChain, lookup),
        mainResponse: response,
      };
      for (const check of pack.dnsChecks) {
        const { hits, distinguish } = await runDnsCheck(
          check,
          ctx,
          url,
          queue,
          onCutOff,
        );
        for (const hit of hits)
          findings.push(
            packFinding(check, DNS_PACK_METHOD, hit, url, distinguish),
          );
      }
    }),
  );
  return findings;
}

/**
 * `distinguish` is whether the check returned an array: engine.ts and the TLS
 * hook fold a hit into its id on that, not on how many came back, so one hit's
 * id does not change when a second appears.
 */
async function runDnsCheck(
  check: DnsPackCheck,
  ctx: DnsPackContext,
  url: string,
  queue: CheckQueue,
  onCutOff?: () => void,
): Promise<{ hits: CheckHit[]; distinguish: boolean }> {
  try {
    // Covers the check up to its first lookup, which is where it reads text.
    // In an object, so the next check does not wait for this one's lookups.
    const { answer } = await queue.run(
      () => ({ answer: check.run(ctx) }),
      DNS_MAIN_RESPONSE_CHARS,
    );
    const result = await answer;
    return {
      hits: hitsOf(check.id, result),
      distinguish: Array.isArray(result),
    };
  } catch (err) {
    if (wasCutOff(err)) onCutOff?.();
    logCheckThrew(check.id, err, url);
    return { hits: [], distinguish: false };
  }
}
